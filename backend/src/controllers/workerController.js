import mongoose from 'mongoose';
import WorkerProfile from '../models/WorkerProfile.js';
import VerificationDocument from '../models/VerificationDocument.js';
import User from '../models/User.js';
import Job from '../models/Job.js';
import JobApplication from '../models/JobApplication.js';
import WorkerAssignment from '../models/WorkerAssignment.js';
import Booking from '../models/Booking.js';
import BookingLocation from '../models/BookingLocation.js';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';
import { getWorkerServiceCategoryIds } from '../utils/workerServiceCategories.js';
import Notification from '../models/Notification.js';
import AuditLog from '../models/AuditLog.js';
import { getIO } from '../socketServer.js';
import AvailabilityService from '../services/availabilityService.js';
import { workerOnboardingSchema } from '../utils/validation.js';
import { encryptText, maskDocumentNumber } from '../utils/crypto.js';
import { getTrackingBookingQuery } from '../utils/bookingLifecycle.js';
import { submitVerification } from './verificationController.js';
import { fullyVerifiedWorkerMongoFilter, isWorkerFullyVerified } from '../utils/workerVerificationStages.js';

export const submitOnboarding = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'WORKER' && user.role !== 'COMPANY')) {
        res.status(403).json({
            statusCode: 403,
            errorCode: 'FORBIDDEN',
            message: 'Only users registered as workers can access onboarding.',
        });
        return;
    }
    try {
        const validatedData = workerOnboardingSchema.parse(req.body);
        const {
            serviceCategoryIds,
            serviceSubcategoryIds,
            skills,
            experienceYears,
            bio,
            languages,
            hourlyRate,
            dailyRate,
            minimumBookingDuration,
            serviceRadiusKm,
            latitude,
            longitude,
            dob,
            documents,
        } = validatedData;
        const categoryIds = [...new Set(serviceCategoryIds)];
        const activeCategoryCount = await ServiceCategory.countDocuments({
            _id: { $in: categoryIds },
            status: 'ACTIVE',
            isActive: { $ne: false },
            deletedAt: null,
        });
        if (activeCategoryCount !== categoryIds.length) {
            return res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'SERVICE_NOT_ALLOWED',
                message: 'Select only existing active service categories.',
            });
        }
        const subcategoryIds = [...new Set((serviceSubcategoryIds || []).map(String))];
        if (subcategoryIds.length > 0) {
            const activeSubcategoryCount = await ServiceSubcategory.countDocuments({
                _id: { $in: subcategoryIds },
                categoryId: { $in: categoryIds },
                status: 'ACTIVE',
                isActive: true,
                deletedAt: null,
            });
            if (activeSubcategoryCount !== subcategoryIds.length) {
                return res.status(400).json({
                    success: false,
                    errorCode: 'SERVICE_SUBCATEGORY_NOT_ALLOWED',
                    message: 'Select only active subcategories under your selected service categories.',
                });
            }
        }

        let profile = await WorkerProfile.findOne({ userId: user.userId });
        if (!profile) {
            profile = new WorkerProfile({
                userId: user.userId,
                verificationStatus: 'DRAFT',
                superAdminVerificationStatus: 'PENDING',
            });
        }
        if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED', 'APPROVED', 'SUSPENDED'].includes(profile.verificationStatus)) {
            return res.status(409).json({
                success: false,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Your verification is already under review or complete.',
            });
        }
        profile.serviceCategoryIds = categoryIds;
        if (serviceSubcategoryIds !== undefined) {
            profile.serviceSubcategoryIds = subcategoryIds;
        } else if (profile.serviceSubcategoryIds?.length) {
            const retainedSubcategories = await ServiceSubcategory.find({
                _id: { $in: profile.serviceSubcategoryIds },
                categoryId: { $in: categoryIds },
                status: 'ACTIVE',
                isActive: true,
                deletedAt: null,
            }).select('_id');
            profile.serviceSubcategoryIds = retainedSubcategories.map(item => item._id);
        }
        if (!profile.primaryServiceCategoryId || !categoryIds.some(id => String(id) === String(profile.primaryServiceCategoryId))) {
            profile.primaryServiceCategoryId = categoryIds[0];
        }
        profile.skills = skills;
        profile.dateOfBirth = dob;
        profile.experienceYears = experienceYears;
        profile.bio = bio;
        profile.languages = languages;
        profile.hourlyRate = hourlyRate;
        profile.dailyRate = dailyRate;
        profile.minimumBookingDuration = minimumBookingDuration;
        profile.serviceRadiusKm = serviceRadiusKm;
        profile.location = {
            type: 'Point',
            coordinates: [longitude, latitude],
        };
        await profile.save();

        await VerificationDocument.updateMany(
            { workerId: user.userId, isCurrent: true },
            { $set: { isCurrent: false } },
        );
        for (const doc of documents) {
            const encryptedNum = encryptText(doc.documentNumber);
            const maskedNum = maskDocumentNumber(doc.documentType, doc.documentNumber);
            const verificationDoc = new VerificationDocument({
                workerId: user.userId,
                documentType: doc.documentType,
                documentNumberEncrypted: encryptedNum,
                documentNumberMasked: maskedNum,
                frontFile: doc.frontFile,
                backFile: doc.backFile,
                fileMimeType: 'image/jpeg',
                fileSize: 1024 * 500,
                storageProvider: 'LOCAL',
                verificationStatus: 'PENDING',
            });
            await verificationDoc.save();
        }
        req.body = { declarationAccepted: true, consentAccepted: true };
        return submitVerification(req, res, next);
    } catch (error) {
        next(error);
    }
};

export const updateLocation = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'WORKER' && user.role !== 'COMPANY')) {
        res.status(403).json({ success: false, message: 'Forbidden' });
        return;
    }
    const { latitude, longitude, city, state, address } = req.body;
    if (latitude === undefined || longitude === undefined) {
        res.status(400).json({ success: false, message: 'Latitude and longitude are required.' });
        return;
    }
    try {
        const latNum = Number(latitude);
        const lngNum = Number(longitude);
        if (!Number.isFinite(latNum) || !Number.isFinite(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
            res.status(400).json({ success: false, message: 'Invalid latitude or longitude coordinates.' });
            return;
        }

        let profile = await WorkerProfile.findOne({ userId: user.userId });
        if (!profile) {
            profile = new WorkerProfile({
                userId: user.userId,
                verificationStatus: 'NOT_SUBMITTED',
            });
        }
        profile.location = {
            type: 'Point',
            coordinates: [lngNum, latNum],
        };
        if (city) profile.city = city;
        if (state) profile.state = state;
        if (address) profile.address = address;
        await profile.save();

        console.log(`[WORKER_LOCATION_UPDATED] workerId=${user.userId} lat=${latNum} lng=${lngNum} city=${city || profile.city}`);

        // Automatically sync latest location to active bookings
        try {
            const activeBookings = await Booking.find({
                $and: [
                    { workerId: user.userId },
                    getTrackingBookingQuery(),
                ],
            });

            if (activeBookings.length > 0) {
                const io = getIO();
                for (const b of activeBookings) {
                    const ping = await BookingLocation.create({
                        bookingId: b._id,
                        workerId: user.userId,
                        latitude: latNum,
                        longitude: lngNum,
                        heading: 0,
                        speed: 0,
                        accuracy: 5,
                        timestamp: new Date(),
                    });

                    if (io) {
                        const payload = {
                            bookingId: b._id.toString(),
                            workerId: user.userId.toString(),
                            latitude: latNum,
                            longitude: lngNum,
                            heading: 0,
                            speed: 0,
                            accuracy: 5,
                            timestamp: ping.timestamp,
                        };
                        io.to(`tracking:${b._id.toString()}`).emit('location:updated', payload);
                        io.to(`conversation:${b._id.toString()}`).emit('location:updated', payload);
                    }
                }
            }
        } catch (activeBookingErr) {
            console.warn('[WORKER_ACTIVE_BOOKING_LOCATION_SYNC_FAIL]', activeBookingErr?.message);
        }

        res.status(200).json({
            success: true,
            message: 'Location updated successfully.',
            location: {
                latitude: latNum,
                longitude: lngNum,
                city: profile.city || null,
                state: profile.state || null
            }
        });
    } catch (error) {
        next(error);
    }
};

export const searchWorkers = async (req, res, next) => {
    try {
        const {
            categoryId,
            skill,
            latitude,
            longitude,
            maxDistanceKm,
            maxPrice,
            minRating,
            page = 1,
            limit = 10,
        } = req.query;

        const skipCount = (Number(page) - 1) * Number(limit);
        const instantBooking = String(req.query.bookingType || '').toUpperCase() === 'INSTANT';
        let instantCategory = null;

        const query = {
            verificationStatus: 'APPROVED',
            isPubliclyVisible: true,
            $and: [fullyVerifiedWorkerMongoFilter()],
        };

        if (categoryId) {
            if (instantBooking) {
                query.$and.push({
                    $or: [
                        { serviceCategoryIds: categoryId },
                        { serviceIds: categoryId },
                        { primaryServiceCategoryId: categoryId },
                    ],
                });
            } else {
                query.serviceCategoryIds = categoryId;
            }
        }

        if (instantBooking) {
            if (!categoryId || !mongoose.Types.ObjectId.isValid(String(categoryId))) {
                res.status(200).json({
                    success: true,
                    data: [],
                    message: 'Choose a service category to find an available worker.',
                    pagination: { total: 0, page: Number(page), limit: Number(limit), totalPages: 0 },
                });
                return;
            }

            instantCategory = await ServiceCategory.findOne({
                _id: categoryId,
                status: 'ACTIVE',
                isActive: { $ne: false },
            });
            if (!instantCategory) {
                res.status(200).json({
                    success: true,
                    data: [],
                    message: 'This service is currently unavailable.',
                    pagination: { total: 0, page: Number(page), limit: Number(limit), totalPages: 0 },
                });
                return;
            }
        }

        const searchTerm = req.query.query || req.query.skill || req.query.search;
        if (searchTerm && String(searchTerm).trim()) {
            const regex = new RegExp(String(searchTerm).trim(), 'i');
            const matchingUsers = await User.find({
                name: regex,
                ...(instantBooking ? { status: 'ACTIVE', role: { $in: ['WORKER', 'COMPANY'] } } : {}),
            }).select('_id');
            const matchingUserIds = matchingUsers.map((u) => u._id);

            const searchConditions = [
                { skills: { $in: [regex] } },
                { bio: regex },
            ];
            if (matchingUserIds.length > 0) {
                searchConditions.push({ userId: { $in: matchingUserIds } });
            }

            if (instantBooking) {
                query.$and.push({ $or: searchConditions });
            } else if (query.$and) {
                query.$and.push({ $or: searchConditions });
            } else {
                query.$or = searchConditions;
            }
        }

        if (instantBooking) {
            query.isOnline = true;
            query.isTemporarilyUnavailable = { $ne: true };
        }

        if (maxPrice) {
            query.hourlyRate = { $lte: Number(maxPrice) };
        }

        if (minRating) {
            query.averageRating = { $gte: Number(minRating) };
        }

        const queryLat = latitude !== undefined ? latitude : req.query.lat;
        const queryLng = longitude !== undefined ? longitude : req.query.lng;
        const hasLatitude = queryLat !== undefined && queryLat !== '';
        const hasLongitude = queryLng !== undefined && queryLng !== '';
        const parsedLatitude = hasLatitude ? Number(queryLat) : undefined;
        const parsedLongitude = hasLongitude ? Number(queryLng) : undefined;

        if (instantBooking && ((hasLatitude || hasLongitude) && (
            !Number.isFinite(parsedLatitude) ||
            !Number.isFinite(parsedLongitude) ||
            parsedLatitude < -90 ||
            parsedLatitude > 90 ||
            parsedLongitude < -180 ||
            parsedLongitude > 180
        ))) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_SERVICE_LOCATION',
                message: 'Provide valid latitude and longitude coordinates for the service location.',
            });
            return;
        }

        const serviceLocation = {
            latitude: parsedLatitude,
            longitude: parsedLongitude,
            city: req.query.city ? String(req.query.city) : undefined,
            state: req.query.state ? String(req.query.state) : undefined,
            postalCode: req.query.postalCode ? String(req.query.postalCode) : undefined,
        };

        // If strict maxDistanceKm is provided, apply radius constraint; otherwise show all approved workers
        if (!instantBooking && maxDistanceKm && queryLat !== undefined && queryLng !== undefined && !isNaN(Number(queryLat)) && !isNaN(Number(queryLng))) {
            const radiusKm = Number(maxDistanceKm);
            const radiusRadians = radiusKm / 6378.1;
            query.$or = [
                {
                    location: {
                        $geoWithin: {
                            $centerSphere: [[Number(queryLng), Number(queryLat)], radiusRadians],
                        },
                    },
                },
                { location: { $exists: false } },
                { location: null },
                { 'location.coordinates': { $size: 0 } },
            ];
        }

        const profileQuery = WorkerProfile.find(query)
            .populate({
                path: 'userId',
                select: 'name profileImage emailVerified phoneVerified role status',
            });
        if (!instantBooking) {
            profileQuery.skip(skipCount).limit(Number(limit));
        }
        let profiles = await profileQuery;

        let totalCount = await WorkerProfile.countDocuments(query);

        // Fallback: If strict geo-filtering yielded 0 results, retrieve all available verified workers
        if (!instantBooking && profiles.length === 0 && query.$or) {
            const fallbackQuery = { ...query };
            delete fallbackQuery.$or;
            profiles = await WorkerProfile.find(fallbackQuery)
                .populate({
                    path: 'userId',
                    select: 'name profileImage emailVerified phoneVerified role status',
                })
                .skip(skipCount)
                .limit(Number(limit));
            totalCount = await WorkerProfile.countDocuments(fallbackQuery);
        }

        if (instantBooking) {
            const hasServiceLocation =
                (Number.isFinite(serviceLocation.latitude) && Number.isFinite(serviceLocation.longitude)) ||
                Boolean(serviceLocation.city || serviceLocation.postalCode);
            if (!hasServiceLocation) {
                res.status(200).json({
                    success: true,
                    data: [],
                    message: 'Share your service location to find an available worker.',
                    pagination: { total: 0, page: Number(page), limit: Number(limit), totalPages: 0 },
                });
                return;
            }

            const now = new Date();
            const minimumDuration = Number(instantCategory.minimumBookingDuration) || 1;
            const estimatedDuration = Math.max(
                minimumDuration,
                Math.ceil(Number(instantCategory.durationHours) || 2)
            );
            const schedule = AvailabilityService.resolveSchedule({
                bookingType: 'INSTANT',
                scheduledStart: now,
                scheduledEnd: new Date(now.getTime() + estimatedDuration * 60 * 60 * 1000),
                now,
            });
            const availableProfiles = [];
            const busyProfileIds = new Set();
            for (const profile of profiles) {
                if (
                    !profile.userId ||
                    profile.userId.status !== 'ACTIVE' ||
                    !['WORKER', 'COMPANY'].includes(profile.userId.role)
                ) {
                    continue;
                }
                try {
                    await AvailabilityService.validateAvailability({
                        workerId: profile.userId._id,
                        serviceCategoryId: categoryId,
                        scheduledStart: schedule.scheduledStart,
                        scheduledEnd: schedule.scheduledEnd,
                        bookingType: 'INSTANT',
                        serviceLocation,
                        allowInstantPastWindowMs: 2 * 60 * 1000,
                    });
                    availableProfiles.push(profile);
                } catch (availabilityError) {
                    if (!availabilityError.statusCode) throw availabilityError;
                    if (['WORKER_BUSY', 'BOOKING_CONFLICT', 'SLOT_UNAVAILABLE'].includes(availabilityError.errorCode)) {
                        busyProfileIds.add(String(profile.userId._id));
                        availableProfiles.push(profile);
                    }
                }
            }
            totalCount = availableProfiles.length;
            profiles = availableProfiles.slice(skipCount, skipCount + Number(limit));
        }

        const busyLookupSet = await AvailabilityService.getWorkerInstantBusyStatusMap(
            profiles.flatMap((p) => [p.userId?._id || p.userId, p._id])
        );

        const dtos = profiles.map((p) => {
            const canonicalId = String(p.userId?._id || p.userId || p._id);
            const isBusy = busyLookupSet.has(canonicalId) || busyLookupSet.has(String(p._id));
            return {
                id: p.userId?._id || p.userId || p._id,
                _id: p._id,
                workerId: p.userId?._id || p.userId,
                name: p.userId?.name,
                profileImage: p.userId?.profileImage || p.profilePhotoId,
                serviceCategoryIds: p.serviceCategoryIds,
                skills: p.skills,
                experienceYears: p.yearsOfExperience,
                bio: p.bio,
                languages: p.languages,
                hourlyRate: p.hourlyRate,
                hourlyRatePaise: p.hourlyRate,
                dailyRate: p.dailyRate,
                dailyRatePaise: p.dailyRate,
                averageRating: p.averageRating,
                ratingCount: p.ratingCount,
                verificationBadge: p.verificationBadge,
                isOnline: p.isOnline,
                isBusy,
                availabilityStatus: isBusy ? 'BUSY' : 'AVAILABLE',
                busyMessage: isBusy ? 'This professional is currently busy with another booking.' : null,
                location: p.location,
            };
        });

        res.status(200).json({
            success: true,
            data: dtos,
            ...(instantBooking && totalCount === 0
                ? { message: 'No worker is currently available. Please try again shortly.' }
                : {}),
            pagination: {
                total: totalCount,
                page: Number(page),
                limit: Number(limit),
                totalPages: Math.ceil(totalCount / Number(limit)),
            },
        });
    } catch (error) {
        console.error('searchWorkers Error:', error);
        next(error);
    }
};

export const getWorkerProfile = async (req, res, next) => {
    const { id } = req.params;
    try {
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            res.status(400).json({ success: false, message: 'Invalid worker ID parameter.' });
            return;
        }

        const objectId = new mongoose.Types.ObjectId(id);

        let profile = await WorkerProfile.findOne({
            $or: [{ userId: objectId }, { _id: objectId }]
        }).populate({
            path: 'userId',
            select: 'name profileImage emailVerified phoneVerified',
        });

        if (!profile) {
            const targetUser = await User.findById(objectId);
            if (targetUser && (targetUser.role === 'WORKER' || targetUser.role === 'COMPANY')) {
                profile = new WorkerProfile({
                    userId: targetUser._id,
                    verificationStatus: 'NOT_SUBMITTED',
                    isPubliclyVisible: false,
                    verificationBadge: false,
                });
                await profile.save();
                profile = await WorkerProfile.findById(profile._id).populate({
                    path: 'userId',
                    select: 'name profileImage emailVerified phoneVerified',
                });
            } else {
                res.status(404).json({ success: false, message: 'Worker profile not found.' });
                return;
            }
        }
        const busyLookupSet = await AvailabilityService.getWorkerInstantBusyStatusMap([
            profile.userId?._id || profile.userId,
            profile._id,
        ]);
        const isBusy =
            busyLookupSet.has(String(profile.userId?._id || profile.userId || '')) ||
            busyLookupSet.has(String(profile._id));

        const safeProfile = {
            id: profile.userId?._id || profile.userId || profile._id,
            _id: profile._id,
            workerId: profile.userId?._id || profile.userId,
            name: profile.userId?.name || 'Worker',
            profileImage: profile.userId?.profileImage || profile.profilePhotoId,
            serviceCategoryIds: profile.serviceCategoryIds,
            skills: profile.skills,
            experienceYears: profile.yearsOfExperience,
            bio: profile.bio,
            languages: profile.languages,
            hourlyRate: profile.hourlyRate,
            hourlyRatePaise: profile.hourlyRate,
            dailyRate: profile.dailyRate,
            dailyRatePaise: profile.dailyRate,
            averageRating: profile.averageRating,
            ratingCount: profile.ratingCount,
            verificationBadge: profile.verificationBadge || false,
            verificationStatus: profile.verificationStatus,
            kycStatus: profile.verificationStatus,
            isKycVerified: profile.verificationStatus === 'APPROVED',
            isOnline: profile.isOnline,
            isBusy,
            availabilityStatus: isBusy ? 'BUSY' : 'AVAILABLE',
            busyMessage: isBusy ? 'This professional is currently busy with another booking.' : null,
            timezone: profile.timezone || 'Asia/Kolkata',
            availability: profile.availability,
            location: profile.location,
        };

        res.status(200).json({ success: true, data: safeProfile });
    } catch (error) {
        next(error);
    }
};

export const getWorkerServiceCategories = async (req, res, next) => {
    try {
        const { workerId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(workerId)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_WORKER_ID',
                message: 'A valid worker ID is required.',
            });
        }

        const workerObjectId = new mongoose.Types.ObjectId(workerId);
        const profile = await WorkerProfile.findOne({
            $or: [{ userId: workerObjectId }, { _id: workerObjectId }],
        }).select('serviceCategoryIds serviceIds primaryServiceCategoryId serviceSubcategoryIds');
        if (!profile) {
            return res.status(404).json({
                success: false,
                errorCode: 'WORKER_PROFILE_NOT_FOUND',
                message: 'Worker profile was not found.',
            });
        }

        const categoryIds = getWorkerServiceCategoryIds(profile);
        const categories = categoryIds.length === 0
            ? []
            : await ServiceCategory.find({
                _id: { $in: categoryIds },
                status: 'ACTIVE',
                isActive: { $ne: false },
                deletedAt: null,
            }).select('_id name description icon image slug price durationHours minimumBookingDuration sortOrder')
                .sort({ sortOrder: 1, name: 1 });

        const activeSubcategories = !profile.serviceSubcategoryIds?.length
            ? []
            : await ServiceSubcategory.find({
                _id: { $in: profile.serviceSubcategoryIds },
                categoryId: { $in: categoryIds },
                status: 'ACTIVE',
                isActive: true,
                deletedAt: null,
            }).select('_id categoryId name description slug').sort({ name: 1 });

        return res.status(200).json({
            success: true,
            workerId,
            categories,
            subcategoryIds: activeSubcategories.map(item => String(item._id)),
        });
    } catch (error) {
        return next(error);
    }
};

export const getWorkerAvailableJobs = async (req, res, next) => {
    try {
        const { search, category } = req.query;
        let query = { status: 'ACTIVE' };

        if (category) {
            query.category = new RegExp(category, 'i');
        }

        if (search) {
            query.title = new RegExp(search, 'i');
        }

        const jobs = await Job.find(query)
            .populate('companyId', 'name profileImage')
            .sort({ createdAt: -1 });

        return res.status(200).json({ success: true, jobs });
    } catch (error) {
        next(error);
    }
};

export const applyForJob = async (req, res, next) => {
    try {
        const { id } = req.params; // jobId
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, errorCode: 'INVALID_ID', message: 'Invalid job ID.' });
        }

        // Verify active worker status
        const currentUser = await User.findById(req.user.userId);
        if (!currentUser || currentUser.role !== 'WORKER' || currentUser.status !== 'ACTIVE') {
            return res.status(403).json({
                success: false,
                errorCode: 'WORKER_NOT_ACTIVE',
                message: 'Only active workers with approved profiles can apply for jobs.'
            });
        }
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId })
            .select('verificationStatus driverType agencyVerificationStatus superAdminVerificationStatus');
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                success: false,
                errorCode: 'WORKER_VERIFICATION_REQUIRED',
                message: 'Complete all required verification stages before applying for jobs.',
            });
        }

        const job = await Job.findById(id);
        if (!job || job.status !== 'ACTIVE') {
            return res.status(404).json({ success: false, message: 'Job is not open for applications.' });
        }

        // Prevent duplicate application
        const existingApp = await JobApplication.findOne({ jobId: id, workerId: req.user.userId });
        if (existingApp) {
            return res.status(409).json({
                success: false,
                errorCode: 'DUPLICATE_APPLICATION',
                message: 'You have already applied for this job.'
            });
        }

        const application = await JobApplication.create({
            jobId: id,
            workerId: req.user.userId,
            status: 'PENDING'
        });

        await new AuditLog({
            actor: req.user.userId,
            action: 'WORKER_JOB_APPLICATION_SUBMITTED',
            resourceType: 'JobApplication',
            resourceId: application._id.toString()
        }).save();

        await new Notification({
            recipientId: job.companyId,
            title: 'New Job Application Received',
            message: `${currentUser.name} applied for "${job.title}".`,
            type: 'INFO'
        }).save();

        return res.status(201).json({
            success: true,
            message: 'Application submitted successfully.',
            application
        });
    } catch (error) {
        next(error);
    }
};

export const getWorkerApplications = async (req, res, next) => {
    try {
        const applications = await JobApplication.find({ workerId: req.user.userId })
            .populate({
                path: 'jobId',
                populate: { path: 'companyId', select: 'name profileImage' }
            })
            .sort({ createdAt: -1 });

        return res.status(200).json({ success: true, applications });
    } catch (error) {
        next(error);
    }
};

export const getWorkerAssignments = async (req, res, next) => {
    try {
        const assignments = await WorkerAssignment.find({ workerId: req.user.userId })
            .populate({
                path: 'jobId',
                populate: { path: 'companyId', select: 'name profileImage' }
            })
            .sort({ createdAt: -1 });

        return res.status(200).json({ success: true, assignments });
    } catch (error) {
        next(error);
    }
};

export const updateWorkerOnlineStatus = async (req, res, next) => {
    try {
        const { isOnline } = req.body || {};
        if (typeof isOnline !== 'boolean') {
            return res.status(400).json({ success: false, errorCode: 'INVALID_ONLINE_STATUS', message: 'isOnline must be a boolean.' });
        }
        const updated = await WorkerProfile.findOneAndUpdate(
            { userId: req.user.userId },
            { $set: { isOnline } },
            { new: true }
        );
        if (!updated) {
            return res.status(404).json({ success: false, errorCode: 'WORKER_PROFILE_NOT_FOUND', message: 'Worker profile not found.' });
        }
        return res.status(200).json({ success: true, isOnline: Boolean(updated.isOnline) });
    } catch (error) {
        next(error);
    }
};
