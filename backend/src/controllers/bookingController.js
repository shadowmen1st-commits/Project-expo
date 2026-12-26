import crypto from 'crypto';
import Booking from '../models/Booking.js';
import PaymentOrder from '../models/PaymentOrder.js';
import PaymentTransaction from '../models/PaymentTransaction.js';
import PriceQuote from '../models/PriceQuote.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import BookingLocation from '../models/BookingLocation.js';
import AuditLog from '../models/AuditLog.js';
import { getIO, emitToUser, emitToRoom } from '../socketServer.js';
import {
    availabilityCheckSchema,
    bookingCreateSchema,
    bookingPaymentMethodSchema,
    bookingCancelSchema,
    bookingRejectSchema,
    bookingDisputeSchema,
    bookingOverrideSchema,
    customWorkCreateSchema,
} from '../utils/validation.js';
import PricingService from '../services/PricingService.js';
import AvailabilityService from '../services/availabilityService.js';
import BookingStatusTransitionService from '../services/BookingStatusTransitionService.js';
import BookingNotificationService from '../services/notifications/BookingNotificationService.js';
import WorkerProfile from '../models/WorkerProfile.js';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';
import { getWorkerServiceCategoryIds } from '../utils/workerServiceCategories.js';
import { checkPlatformServiceArea, PLATFORM_SERVICE_AREA } from '../config/serviceArea.js';
import { toSafeBookingDTO } from '../utils/dto.js';
import { fullyVerifiedWorkerMongoFilter, isWorkerFullyVerified } from '../utils/workerVerificationStages.js';
import {
    getSettledIncrementalChargePaise,
    isInitialPaymentSettled,
} from '../utils/bookingSettlement.js';
import {
    getBookingStatusFilter,
    getCanonicalBookingStatus,
    getTrackingBookingQuery,
    isBookingTrackingEligible,
} from '../utils/bookingLifecycle.js';
import {
    generateOtpForBooking,
    getActiveOtpForCustomer,
    verifyOtpForBooking,
    getActiveDurationSeconds,
    calculateWorkBill,
    computeFinalCustomerSettlement,
    createFinalBillingSnapshot,
    getFinalBillingSnapshot,
} from '../services/WorkTimerService.js';

/**
 * Check Worker Availability & Calculate Price Preview
 * POST /api/v1/bookings/availability/check
 */
export const checkAvailability = async (req, res, next) => {
    try {
        const validated = availabilityCheckSchema.parse(req.body);
        const { workerId, serviceCategoryId, scheduledStart, scheduledEnd, pricingType, bookingType, serviceLocation } = validated;
        const schedule = AvailabilityService.resolveSchedule({
            bookingType,
            scheduledStart,
            scheduledEnd,
        });

        const availabilityResult = await AvailabilityService.validateAvailability({
            workerId,
            serviceCategoryId,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            pricingType,
            bookingType,
            serviceLocation,
        });

        let pricePreview = null;
        if (serviceCategoryId) {
            pricePreview = await PricingService.calculatePrice({
                workerId,
                serviceCategoryId,
                subcategoryId: req.body?.subcategoryId || null,
                scheduledStart: schedule.scheduledStart,
                scheduledEnd: schedule.scheduledEnd,
                pricingType: pricingType || 'HOURLY',
            });
        }

        res.status(200).json({
            success: true,
            available: true,
            bookingType,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            timezone: availabilityResult.workerProfile.timezone || 'Asia/Kolkata',
            bufferMinutes: availabilityResult.bufferMinutes,
            durationMinutes: availabilityResult.durationMinutes,
            pricePreview,
        });
    } catch (error) {
        if (error.name === 'ZodError') {
            res.status(400).json({
                success: false,
                available: false,
                statusCode: 400,
                errorCode: 'INVALID_AVAILABILITY_REQUEST',
                message: error.issues?.[0]?.message || 'Provide valid availability details and service location.',
            });
            return;
        }
        if (error.statusCode) {
            console.warn('[INSTANT_AVAILABILITY_REJECTION]', {
                workerId: String(req.body?.workerId || ''),
                bookingType: 'INSTANT',
                errorCode: error.errorCode || 'AVAILABILITY_ERROR',
                reason: error.message,
            });
            res.status(error.statusCode).json({
                success: false,
                available: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode || 'AVAILABILITY_ERROR',
                reason: error.errorCode || 'WORKER_UNAVAILABLE',
                message: error.message,
            });
            return;
        }
        next(error);
    }
};

/**
 * Get Generated 3-Hour Booking Slots for a Worker & Date
 * GET /api/v1/bookings/availability/slots?workerId=...&date=YYYY-MM-DD&serviceCategoryId=...
 */
export const getAvailabilitySlots = async (req, res, next) => {
    try {
        const workerId = String(req.query.workerId || '').trim();
        const date = String(req.query.date || '').trim();
        const serviceCategoryId = req.query.serviceCategoryId ? String(req.query.serviceCategoryId).trim() : undefined;
        const bookingType = String(req.query.bookingType || 'SCHEDULED').trim().toUpperCase();
        const rawSlotHours = req.query.slotDurationHours !== undefined ? Number(req.query.slotDurationHours) : 1;
        const rawLotHours = req.query.lotDurationHours !== undefined ? Number(req.query.lotDurationHours) : rawSlotHours;
        const slotDurationHours = Number.isFinite(rawSlotHours) && rawSlotHours > 0 ? rawSlotHours : 1;
        const lotDurationHours = Number.isFinite(rawLotHours) && rawLotHours >= 1 ? rawLotHours : 1;
        const hasLatitude = req.query.latitude !== undefined && String(req.query.latitude).trim() !== '';
        const hasLongitude = req.query.longitude !== undefined && String(req.query.longitude).trim() !== '';
        const latitude = hasLatitude ? Number(req.query.latitude) : undefined;
        const longitude = hasLongitude ? Number(req.query.longitude) : undefined;
        const serviceLocation = {
            ...(hasLatitude && hasLongitude ? { latitude, longitude } : {}),
            ...(req.query.city ? { city: String(req.query.city).trim() } : {}),
            ...(req.query.state ? { state: String(req.query.state).trim() } : {}),
            ...(req.query.postalCode ? { postalCode: String(req.query.postalCode).trim() } : {}),
        };

        if (!workerId || !date) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_AVAILABILITY_REQUEST',
                message: 'workerId and date (YYYY-MM-DD) are required.',
            });
            return;
        }
        if (!['INSTANT', 'SCHEDULED'].includes(bookingType)) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_AVAILABILITY_REQUEST',
                message: 'bookingType must be INSTANT or SCHEDULED.',
            });
            return;
        }
        if (
            hasLatitude !== hasLongitude ||
            (hasLatitude && (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                latitude < -90 ||
                latitude > 90 ||
                longitude < -180 ||
                longitude > 180
            ))
        ) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_SERVICE_LOCATION',
                message: 'Provide both valid service-location coordinates.',
            });
            return;
        }

        const result = await AvailabilityService.getDailyBookingSlots({
            workerId,
            date,
            serviceCategoryId,
            slotDurationHours,
            lotDurationHours,
            bookingType,
            serviceLocation: Object.values(serviceLocation).some((value) => value !== undefined)
                ? serviceLocation
                : undefined,
        });

        res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        if (error.statusCode) {
            console.warn('[SCHEDULE_AVAILABILITY_REJECTION]', {
                workerId: String(req.query?.workerId || ''),
                bookingType: String(req.query?.bookingType || 'SCHEDULED').trim().toUpperCase(),
                date: String(req.query?.date || ''),
                errorCode: error.errorCode || 'AVAILABILITY_ERROR',
                reason: error.message,
            });
            res.status(error.statusCode).json({
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode || 'AVAILABILITY_ERROR',
                message: error.message,
            });
            return;
        }
        next(error);
    }
};

/**
 * Create New Secure Booking with Atomic Server PriceQuote Consumption
 * POST /api/v1/bookings
 */
export const createBooking = async (req, res, next) => {
    const user = req.user;
    let recoveryIdempotencyKey = null;
    let recoveryFingerprint = null;
    let bookingAvailabilityLock = null;
    if (!user || user.role !== 'CUSTOMER') {
        res.status(403).json({
            statusCode: 403,
            errorCode: 'FORBIDDEN',
            message: 'Only customers can book services.',
        });
        return;
    }

    try {
        const validatedData = bookingCreateSchema.parse(req.body);
        const effectiveCategoryId = validatedData.serviceCategoryId || validatedData.serviceId;
        const effectiveServiceAddress = validatedData.serviceAddress || validatedData.address;
        const {
            quoteId,
            workerId,
            addressSnapshot: inputAddressSnapshot,
            scheduledStart,
            scheduledEnd,
            bookingDate: inputBookingDate,
            bookingTime: inputBookingTime,
            pricingType,
            bookingType,
            paymentMethod,
            customerNotes,
            couponCode,
        } = validatedData;
        const paymentMethodSelected = Object.prototype.hasOwnProperty.call(req.body, 'paymentMethod');

        const serviceCategoryId = effectiveCategoryId;
        const serviceAddress = effectiveServiceAddress;
        const requestKey = req.get('Idempotency-Key') || (quoteId ? `booking-${quoteId}` : null);
        if (requestKey && (requestKey.length < 8 || requestKey.length > 128 || !/^[a-zA-Z0-9\-_:.]+$/.test(requestKey))) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'IDEMPOTENCY_KEY_INVALID',
                message: 'A valid Idempotency-Key header is required.',
            });
            return;
        }
        const idempotencyKey = requestKey
            ? crypto.createHash('sha256').update(`${user.userId}:${requestKey}`).digest('hex')
            : null;
        const requestFingerprint = crypto.createHash('sha256').update(JSON.stringify(validatedData)).digest('hex');
        recoveryIdempotencyKey = idempotencyKey;
        recoveryFingerprint = requestFingerprint;
        const findIdempotentBooking = async () => idempotencyKey
            ? Booking.findOne({ customerId: user.userId, idempotencyKey }).select('+requestFingerprint')
            : null;
        const sendIdempotentBooking = (existing) => {
            if (existing.requestFingerprint && existing.requestFingerprint !== requestFingerprint) {
                res.status(409).json({
                    success: false,
                    statusCode: 409,
                    errorCode: 'IDEMPOTENCY_KEY_REUSED',
                    message: 'This booking request key was already used with different details.',
                });
                return;
            }
            res.status(200).json({
                success: true,
                idempotent: true,
                message: 'This booking request was already processed.',
                booking: toSafeBookingDTO(existing),
            });
        };
        const existingBooking = await findIdempotentBooking();
        if (existingBooking) {
            sendIdempotentBooking(existingBooking);
            return;
        }

        let activeQuote = null;
        if (quoteId) {
            activeQuote = await PriceQuote.findById(quoteId);
            if (!activeQuote) {
                res.status(404).json({
                    statusCode: 404,
                    errorCode: 'PRICE_QUOTE_NOT_FOUND',
                    message: 'Server price quote not found.',
                });
                return;
            }
            if (activeQuote.customerId.toString() !== user.userId) {
                res.status(403).json({
                    statusCode: 403,
                    errorCode: 'PRICE_QUOTE_OWNERSHIP_ERROR',
                    message: 'Price quote belongs to another customer.',
                });
                return;
            }
            if (activeQuote.status === 'CONSUMED') {
                if (activeQuote.bookingId) {
                    const quoteBooking = await Booking.findOne({
                        _id: activeQuote.bookingId,
                        customerId: user.userId,
                    }).select('+requestFingerprint');
                    if (quoteBooking) {
                        sendIdempotentBooking(quoteBooking);
                        return;
                    }
                }
                if (activeQuote.expiresAt < new Date()) {
                    res.status(409).json({
                        success: false,
                        statusCode: 409,
                        errorCode: 'PRICE_QUOTE_EXPIRED',
                        message: 'Price quote has expired. Please recalculate price.',
                    });
                    return;
                }
                if (!idempotencyKey || activeQuote.consumedByIdempotencyKey !== idempotencyKey) {
                    res.status(409).json({
                        statusCode: 409,
                        errorCode: 'PRICE_QUOTE_ALREADY_USED',
                        message: 'This price quote has already been used. Please request a new quote.',
                    });
                    return;
                }
            } else if (activeQuote.status !== 'ACTIVE' || activeQuote.expiresAt < new Date()) {
                activeQuote.status = 'EXPIRED';
                await activeQuote.save();
                res.status(409).json({
                    statusCode: 409,
                    errorCode: 'PRICE_QUOTE_EXPIRED',
                    message: 'Price quote has expired. Please recalculate price.',
                });
                return;
            }
        }

        const quoteSchedule = activeQuote
            ? { scheduledStart: activeQuote.scheduledStart, scheduledEnd: activeQuote.scheduledEnd }
            : AvailabilityService.resolveSchedule({ bookingType, scheduledStart, scheduledEnd });

        if (activeQuote && (
            activeQuote.workerId.toString() !== workerId ||
            activeQuote.serviceCategoryId.toString() !== serviceCategoryId ||
            activeQuote.pricingType !== pricingType ||
            (activeQuote.bookingType || 'SCHEDULED') !== bookingType ||
            Math.abs(new Date(scheduledStart).getTime() - new Date(activeQuote.scheduledStart).getTime()) > 1000 ||
            Math.abs(new Date(scheduledEnd).getTime() - new Date(activeQuote.scheduledEnd).getTime()) > 1000
        )) {
            res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'PRICE_QUOTE_DETAILS_MISMATCH',
                message: 'Booking details no longer match the quoted schedule. Please check availability and request a new quote.',
            });
            return;
        }

        const schedule = quoteSchedule;

        // 0. Validate Service Status (Admin Controlled)
        const serviceCat = await ServiceCategory.findById(serviceCategoryId);
        if (!serviceCat || serviceCat.status !== 'ACTIVE' || serviceCat.isActive === false || serviceCat.deletedAt) {
            res.status(400).json({
                statusCode: 400,
                errorCode: 'SERVICE_NOT_AVAILABLE',
                message: 'This service is currently unavailable or inactive.',
            });
            return;
        }
        let selectedSubcategory = null;
        if (validatedData.subcategoryId) {
            selectedSubcategory = await ServiceSubcategory.findOne({
                _id: validatedData.subcategoryId,
                categoryId: serviceCat._id,
                status: 'ACTIVE',
                isActive: true,
                deletedAt: null,
            });
            if (!selectedSubcategory) {
                res.status(400).json({
                    success: false,
                    statusCode: 400,
                    errorCode: 'SUBCATEGORY_NOT_AVAILABLE',
                    message: 'The selected subcategory is inactive or does not belong to this category.',
                });
                return;
            }
        }

        // Address & Pincode Validation
        let finalServiceAddress = serviceAddress;
        let finalAddressSnapshot = inputAddressSnapshot || {};

        if (inputAddressSnapshot) {
            const {
                houseNumber,
                street,
                locality,
                landmark,
                city,
                state,
                pincode,
                addressType,
                instructions,
                latitude,
                longitude,
                source,
            } = inputAddressSnapshot;
            if (!pincode || !/^\d{6}$/.test(pincode)) {
                res.status(400).json({
                    statusCode: 400,
                    errorCode: 'INVALID_PINCODE',
                    message: 'PIN code must be exactly 6 digits.',
                });
                return;
            }
            finalServiceAddress = `${houseNumber}, ${street}${locality ? ', ' + locality : ''}, ${city}, ${state} - ${pincode}`;
            finalAddressSnapshot = {
                houseNumber,
                street,
                locality,
                landmark,
                city,
                state,
                pincode,
                addressType: addressType || 'HOME',
                instructions,
                addressLine: finalServiceAddress,
                latitude,
                longitude,
                source: source || 'MANUAL',
            };
        } else if (serviceAddress) {
            const pincodeMatch = serviceAddress.match(/\b\d{6}\b/);
            finalAddressSnapshot = {
                addressLine: serviceAddress,
                city: serviceAddress.split(',')[1]?.trim() || 'Local City',
                state: 'State',
                pincode: pincodeMatch ? pincodeMatch[0] : '100000',
            };
        } else {
            res.status(400).json({
                statusCode: 400,
                errorCode: 'ADDRESS_REQUIRED',
                message: 'Service address is required.',
            });
            return;
        }

        if (bookingType === 'INSTANT' && !inputAddressSnapshot) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'SERVICE_LOCATION_REQUIRED',
                message: 'A validated service address and location are required for instant booking.',
            });
            return;
        }

        // 1. Prevent Self-Booking
        if (workerId === user.userId) {
            res.status(400).json({
                statusCode: 400,
                errorCode: 'SELF_BOOKING_PREVENTED',
                message: 'You cannot book yourself as a worker.',
            });
            return;
        }

        // 2. Validate Target Worker
        const workerUser = await User.findById(workerId);
        if (!workerUser || (workerUser.role !== 'WORKER' && workerUser.role !== 'COMPANY') || workerUser.status !== 'ACTIVE') {
            res.status(400).json({
                statusCode: 400,
                errorCode: 'WORKER_NOT_AVAILABLE',
                message: 'Target worker account is not active.',
            });
            return;
        }

        // Validate Worker Verification status & visibility
        const workerProfile = await WorkerProfile.findOne({ userId: workerId });
        if (!isWorkerFullyVerified(workerProfile) || workerProfile.isPubliclyVisible === false) {
            res.status(400).json({
                statusCode: 400,
                errorCode: 'WORKER_NOT_AVAILABLE',
                message: 'Target worker is not verified or approved to accept bookings.',
            });
            return;
        }
        const configuredCategoryIds = getWorkerServiceCategoryIds(workerProfile);
        if (!configuredCategoryIds.some((offeredId) => String(offeredId) === String(serviceCat._id))) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'WORKER_SERVICE_MISMATCH',
                message: 'This worker does not offer the selected service category.',
            });
            return;
        }
        if (selectedSubcategory && !(workerProfile.serviceSubcategoryIds || [])
            .some((offeredId) => String(offeredId) === String(selectedSubcategory._id))) {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'WORKER_SUBCATEGORY_MISMATCH',
                message: 'This worker does not offer the selected service.',
            });
            return;
        }

        bookingAvailabilityLock = await AvailabilityService.acquireBookingLock(workerProfile._id);
        if (!bookingAvailabilityLock) {
            console.warn('[BOOKING_AVAILABILITY_LOCK_CONFLICT]', {
                workerId: String(workerId),
                phase: 'acquire',
            });
            const error = new Error(
                bookingType === 'INSTANT'
                    ? 'This time slot is being confirmed by another customer. Refresh availability and choose another slot.'
                    : 'Another booking is being confirmed for this worker. Refresh the available workers and try again.'
            );
            error.statusCode = 409;
            error.errorCode = bookingType === 'INSTANT' ? 'SLOT_UNAVAILABLE' : 'BOOKING_CONFLICT';
            throw error;
        }

        // 2b. Validate Platform Service Area (40 km radius around Rajouri Garden, New Delhi)
        if (finalAddressSnapshot?.latitude != null && finalAddressSnapshot?.longitude != null) {
            const areaCheck = checkPlatformServiceArea(
                finalAddressSnapshot.latitude,
                finalAddressSnapshot.longitude
            );
            if (!areaCheck.serviceable) {
                res.status(409).json({
                    success: false,
                    statusCode: 409,
                    errorCode: 'SERVICE_AREA_UNAVAILABLE',
                    message: `Service is currently available only within ${PLATFORM_SERVICE_AREA.radiusKm} km of ${PLATFORM_SERVICE_AREA.name}, ${PLATFORM_SERVICE_AREA.state}.`,
                    serviceArea: areaCheck,
                });
                return;
            }
        }

        // 3. Validate Backend Availability & Double-Booking Overlap
        try {
            await AvailabilityService.validateAvailability({
                workerId,
                serviceCategoryId,
                scheduledStart: schedule.scheduledStart,
                scheduledEnd: schedule.scheduledEnd,
                pricingType,
                bookingType,
                serviceLocation: inputAddressSnapshot ? {
                    latitude: finalAddressSnapshot.latitude,
                    longitude: finalAddressSnapshot.longitude,
                    city: finalAddressSnapshot.city,
                    state: finalAddressSnapshot.state,
                    postalCode: finalAddressSnapshot.pincode,
                } : undefined,
            });
        } catch (availabilityError) {
            const concurrentBooking = await findIdempotentBooking();
            if (concurrentBooking) {
                sendIdempotentBooking(concurrentBooking);
                return;
            }
            throw availabilityError;
        }

        // 4. Resolve Authoritative Pricing Snapshot (via server-side quoteId or live PricingService)
        let priceDetails;
        if (activeQuote) {
            priceDetails = {
                baseAmount: activeQuote.pricingSnapshot.baseAmountPaise,
                platformFee: activeQuote.pricingSnapshot.platformFeeAmountPaise,
                taxAmount: activeQuote.pricingSnapshot.taxAmountPaise,
                discountAmount: activeQuote.pricingSnapshot.discountAmountPaise,
                totalAmount: activeQuote.pricingSnapshot.customerTotalPaise,
                commissionPercentage: (activeQuote.pricingSnapshot.commissionPercentageBps || 1000) / 100,
                commissionAmount: activeQuote.pricingSnapshot.commissionAmountPaise,
                workerEarning: activeQuote.pricingSnapshot.workerEarningPaise,
                pricingSnapshot: activeQuote.pricingSnapshot,
            };
        } else {
            // Direct Authoritative Calculation Fallback
            priceDetails = await PricingService.calculatePrice({
                workerId,
                serviceCategoryId,
                subcategoryId: selectedSubcategory?._id || validatedData.subcategoryId || null,
                scheduledStart: schedule.scheduledStart,
                scheduledEnd: schedule.scheduledEnd,
                pricingType,
                couponCode,
                customerId: user.userId,
            });
        }

        // 5. Generate Unique Booking Number
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
        const bookingNumber = `HLM-${dateStr}-${rand}`;

        const startDate = new Date(schedule.scheduledStart);
        const endDate = new Date(schedule.scheduledEnd);
        const durationMinutes = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60));
        const bookingTimezone = activeQuote?.timezone || workerProfile.timezone || 'Asia/Kolkata';
        if (durationMinutes < 60) {
            const error = new Error('Minimum booking duration is 1 hour.');
            error.statusCode = 400;
            error.errorCode = 'MINIMUM_BOOKING_DURATION_NOT_MET';
            throw error;
        }

        let finalBookingDate = bookingType === 'INSTANT' ? undefined : inputBookingDate;
        let finalBookingTime = bookingType === 'INSTANT' ? undefined : inputBookingTime;
        if (!finalBookingDate) {
            try {
                finalBookingDate = new Intl.DateTimeFormat('en-CA', { timeZone: bookingTimezone }).format(startDate);
            } catch {
                finalBookingDate = startDate.toISOString().split('T')[0];
            }
        }
        if (!finalBookingTime) {
            try {
                finalBookingTime = new Intl.DateTimeFormat('en-US', {
                    timeZone: bookingTimezone,
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                }).format(startDate);
            } catch {
                finalBookingTime = '10:00 AM';
            }
        }

        // 6. Create booking in an unpaid state appropriate to the chosen payment method.
        const booking = new Booking({
            bookingNumber,
            quoteId: activeQuote ? activeQuote._id : null,
            idempotencyKey,
            requestFingerprint: idempotencyKey ? requestFingerprint : undefined,
            customerId: user.userId,
            workerId,
            serviceCategoryId,
            subcategoryId: selectedSubcategory?._id,
            subcategoryName: selectedSubcategory?.name,
            workDescription: validatedData.workDescription,
            serviceAddress: finalServiceAddress,
            addressSnapshot: finalAddressSnapshot,
            scheduledStart: startDate,
            scheduledEnd: endDate,
            bookingDate: finalBookingDate,
            bookingTime: finalBookingTime,
            timezone: bookingTimezone,
            durationMinutes,
            pricingType,
            bookingType: bookingType || 'SCHEDULED',
            paymentMethod,
            paymentMethodSelected,
            baseAmount: priceDetails.baseAmount,
            platformFee: priceDetails.platformFee,
            taxAmount: priceDetails.taxAmount,
            discountAmount: priceDetails.discountAmount,
            totalAmount: priceDetails.totalAmount,
            commissionPercentage: priceDetails.commissionPercentage,
            commissionAmount: priceDetails.commissionAmount,
            workerEarning: priceDetails.workerEarning,
            pricingSnapshot: priceDetails.pricingSnapshot,
            currency: 'INR',
            bookingStatus: paymentMethod === 'CASH' ? 'REQUESTED' : 'PAYMENT_PENDING',
            paymentStatus: 'PENDING',
            escrowStatus: 'NOT_FUNDED',
            customerNotes,
        });

        const lockRenewed = await AvailabilityService.renewBookingLock(bookingAvailabilityLock);
        if (!lockRenewed) {
            console.warn('[BOOKING_AVAILABILITY_LOCK_CONFLICT]', {
                workerId: String(workerId),
                phase: 'renew',
            });
            const error = new Error('Worker availability changed while confirming. Refresh the worker list and try again.');
            error.statusCode = 409;
            error.errorCode = 'BOOKING_CONFLICT';
            throw error;
        }
        await AvailabilityService.validateAvailability({
            workerId,
            serviceCategoryId,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            pricingType,
            bookingType,
            serviceLocation: inputAddressSnapshot ? {
                latitude: finalAddressSnapshot.latitude,
                longitude: finalAddressSnapshot.longitude,
                city: finalAddressSnapshot.city,
                state: finalAddressSnapshot.state,
                postalCode: finalAddressSnapshot.pincode,
            } : undefined,
        });

        if (activeQuote && activeQuote.status === 'ACTIVE') {
            const claimedQuote = await PriceQuote.findOneAndUpdate(
                {
                    _id: activeQuote._id,
                    customerId: user.userId,
                    status: 'ACTIVE',
                    expiresAt: { $gt: new Date() },
                },
                {
                    $set: {
                        status: 'CONSUMED',
                        consumedAt: new Date(),
                        consumedByIdempotencyKey: idempotencyKey || null,
                    },
                },
                { new: true }
            );
            if (!claimedQuote) {
                const latestQuote = await PriceQuote.findById(activeQuote._id);
                const racedBooking = latestQuote?.bookingId
                    ? await Booking.findOne({ _id: latestQuote.bookingId, customerId: user.userId }).select('+requestFingerprint')
                    : await findIdempotentBooking();
                if (racedBooking) {
                    sendIdempotentBooking(racedBooking);
                    return;
                }
                if (
                    !latestQuote ||
                    latestQuote.status !== 'CONSUMED' ||
                    !idempotencyKey ||
                    latestQuote.consumedByIdempotencyKey !== idempotencyKey
                ) {
                    res.status(409).json({
                        success: false,
                        statusCode: 409,
                        errorCode: latestQuote?.expiresAt < new Date() ? 'PRICE_QUOTE_EXPIRED' : 'PRICE_QUOTE_ALREADY_USED',
                        message: latestQuote?.expiresAt < new Date()
                            ? 'Price quote has expired. Please recalculate price.'
                            : 'This price quote has already been used. Please request a new quote.',
                    });
                    return;
                }
            }
        }

        await booking.save();

        console.log(`[BOOKING_ASSIGNED] bookingId=${booking._id} workerId=${booking.workerId}`);

        // 7. Link the atomically claimed quote to the booking.
        if (activeQuote) {
            await PriceQuote.updateOne(
                { _id: activeQuote._id, status: 'CONSUMED', consumedByIdempotencyKey: idempotencyKey || null },
                { $set: { bookingId: booking._id } }
            );
        }

        // 8. Create Customer Notification & Send FCM Push (Customer + Assigned Worker)
        const serviceLabel = booking.pricingSnapshot?.subcategoryName || booking.pricingSnapshot?.serviceName || 'Service';
        try {
            await BookingNotificationService.notifyUser({
                recipientId: user.userId,
                recipientRole: 'CUSTOMER',
                eventType: 'BOOKING_CREATED',
                title: 'Booking Confirmed',
                message: paymentMethod === 'CASH'
                    ? `${serviceLabel} (${bookingNumber}) booked. Pay after service by Cash or Online / UPI.`
                    : `${serviceLabel} (${bookingNumber}) created. Complete payment to confirm.`,
                bookingId: booking._id,
                bookingNumber,
                serviceName: serviceLabel,
                dedupeKey: `booking-created-customer-${booking._id}`,
                priority: 'HIGH',
            });
            if (booking.workerId) {
                await BookingNotificationService.notifyUser({
                    recipientId: booking.workerId,
                    recipientRole: 'WORKER',
                    eventType: 'BOOKING_NEW_REQUEST',
                    title: 'New Booking Request',
                    message: `New ${serviceLabel} booking (${bookingNumber}) assigned to you.`,
                    bookingId: booking._id,
                    bookingNumber,
                    serviceName: serviceLabel,
                    dedupeKey: `booking-created-worker-${booking._id}`,
                    priority: 'HIGH',
                });
            }
        } catch (notifErr) {
            console.warn('[BOOKING_NOTIFICATION_ERROR]', notifErr?.message || notifErr);
        }

        // 9. Emit Real-Time Socket.IO Booking Creation to Worker
        try {
            if (booking.workerId) {
                emitToUser(booking.workerId.toString(), 'booking:created', toSafeBookingDTO(booking));
            }
        } catch (socketErr) {
            console.warn('[SOCKET:EMIT_ERROR]', socketErr?.message || socketErr);
        }

        res.status(201).json({
            success: true,
            message: paymentMethod === 'CASH'
                ? 'Booking created successfully. Payment can be made after service by Cash or Online / UPI.'
                : 'Booking created successfully. Secure payment setup is pending.',
            booking: toSafeBookingDTO(booking),
        });
    } catch (error) {
        if (error.code === 11000 && recoveryIdempotencyKey) {
            const existing = await Booking.findOne({
                customerId: user.userId,
                idempotencyKey: recoveryIdempotencyKey,
            }).select('+requestFingerprint');
            if (existing) {
                if (existing.requestFingerprint && existing.requestFingerprint !== recoveryFingerprint) {
                    res.status(409).json({
                        success: false,
                        statusCode: 409,
                        errorCode: 'IDEMPOTENCY_KEY_REUSED',
                        message: 'This booking request key was already used with different details.',
                    });
                } else {
                    res.status(200).json({
                        success: true,
                        idempotent: true,
                        message: 'This booking request was already processed.',
                        booking: toSafeBookingDTO(existing),
                    });
                }
                return;
            }
        }
        if (error.statusCode) {
            res.status(error.statusCode).json({
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode || 'BOOKING_CREATION_FAILED',
                message: error.message,
            });
            return;
        }
        next(error);
    } finally {
        if (bookingAvailabilityLock) {
            try {
                const released = await AvailabilityService.releaseBookingLock(bookingAvailabilityLock);
                if (!released) {
                    console.error('[BOOKING_AVAILABILITY_LOCK_RELEASE_MISSED]', bookingAvailabilityLock.workerProfileId.toString());
                }
            } catch (releaseError) {
                console.error('[BOOKING_AVAILABILITY_LOCK_RELEASE_FAILED]', releaseError?.message || releaseError);
            }
        }
    }
};

export const updateBookingPaymentMethod = async (req, res, next) => {
    try {
        const user = req.user;
        const bookingId = req.params.bookingId;
        if (!user || user.role !== 'CUSTOMER') {
            return res.status(403).json({
                success: false,
                statusCode: 403,
                errorCode: 'FORBIDDEN',
                message: 'Only customers can change the payment method.',
            });
        }
        if (!/^[0-9a-fA-F]{24}$/.test(bookingId || '')) {
            return res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_BOOKING_ID',
                message: 'A valid booking ID is required.',
            });
        }

        const { paymentMethod } = bookingPaymentMethodSchema.parse(req.body);
        const booking = await Booking.findById(bookingId);
        if (!booking) {
            return res.status(404).json({
                success: false,
                statusCode: 404,
                errorCode: 'BOOKING_NOT_FOUND',
                message: 'Booking not found.',
            });
        }
        if (booking.customerId.toString() !== user.userId) {
            return res.status(403).json({
                success: false,
                statusCode: 403,
                errorCode: 'BOOKING_OWNERSHIP_ERROR',
                message: 'You do not own this booking.',
            });
        }
        const desiredStatus = booking.bookingStatus === 'COMPLETION_REQUESTED'
            ? 'COMPLETION_REQUESTED'
            : (paymentMethod === 'CASH' ? 'REQUESTED' : 'PAYMENT_PENDING');
        if (booking.bookingStatus !== 'COMPLETION_REQUESTED' && (booking.paymentMethodSelected || booking.paymentMethod === 'CASH')) {
            if (
                booking.paymentMethod === paymentMethod &&
                booking.bookingStatus === desiredStatus &&
                booking.paymentStatus === 'PENDING' &&
                booking.escrowStatus === 'NOT_FUNDED'
            ) {
                return res.status(200).json({ success: true, booking: toSafeBookingDTO(booking) });
            }
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'PAYMENT_METHOD_ALREADY_SELECTED',
                message: 'A payment method has already been selected for this booking.',
            });
        }
        if (
            !['PAYMENT_PENDING', 'REQUESTED', 'COMPLETION_REQUESTED'].includes(booking.bookingStatus) ||
            booking.paymentStatus !== 'PENDING' ||
            booking.escrowStatus !== 'NOT_FUNDED'
        ) {
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'BOOKING_PAYMENT_METHOD_LOCKED',
                message: 'Payment method cannot be changed after payment or booking processing has started.',
            });
        }

        const outstandingOrder = await PaymentOrder.exists({
            bookingId: booking._id,
            status: { $nin: ['FAILED', 'EXPIRED', 'CANCELLED'] },
        });
        if (outstandingOrder) {
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'PAYMENT_ORDER_ALREADY_STARTED',
                message: 'Payment method cannot be changed after online checkout has started.',
            });
        }

        const updatedBooking = await Booking.findOneAndUpdate(
            {
                _id: booking._id,
                customerId: user.userId,
                bookingStatus: booking.bookingStatus,
                $and: [
                    { $or: [{ paymentStatus: 'PENDING' }, { paymentStatus: { $exists: false } }] },
                    { $or: [{ escrowStatus: 'NOT_FUNDED' }, { escrowStatus: { $exists: false } }] },
                ],
            },
            { $set: { paymentMethod, paymentMethodSelected: true, bookingStatus: desiredStatus } },
            { new: true, runValidators: true }
        );
        if (!updatedBooking) {
            const latestBooking = await Booking.findById(booking._id);
            if (
                latestBooking?.paymentMethodSelected &&
                latestBooking.paymentMethod === paymentMethod &&
                latestBooking.bookingStatus === desiredStatus &&
                latestBooking.paymentStatus === 'PENDING' &&
                latestBooking.escrowStatus === 'NOT_FUNDED'
            ) {
                return res.status(200).json({ success: true, booking: toSafeBookingDTO(latestBooking) });
            }
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: latestBooking?.paymentMethodSelected
                    ? 'PAYMENT_METHOD_ALREADY_SELECTED'
                    : 'BOOKING_PAYMENT_METHOD_LOCKED',
                message: latestBooking?.paymentMethodSelected
                    ? 'A payment method has already been selected for this booking.'
                    : 'Booking state changed. Refresh the booking before choosing a payment method.',
            });
        }

        await new AuditLog({
            actor: user.userId,
            action: 'BOOKING_PAYMENT_METHOD_CHANGED',
            resourceType: 'Booking',
            resourceId: updatedBooking._id.toString(),
            beforeSnapshot: {
                paymentMethod: booking.paymentMethod,
                paymentMethodSelected: Boolean(booking.paymentMethodSelected),
                bookingStatus: booking.bookingStatus,
            },
            afterSnapshot: {
                paymentMethod: updatedBooking.paymentMethod,
                paymentMethodSelected: Boolean(updatedBooking.paymentMethodSelected),
                bookingStatus: updatedBooking.bookingStatus,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId,
        }).save();

        const dto = toSafeBookingDTO(updatedBooking);
        if (updatedBooking.workerId) {
            emitToUser(updatedBooking.workerId.toString(), 'booking:updated', dto);
        }
        emitToUser(updatedBooking.customerId.toString(), 'booking:updated', dto);
        return res.status(200).json({ success: true, booking: dto });
    } catch (error) {
        if (error.name === 'ZodError') {
            return res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_PAYMENT_METHOD',
                message: 'Choose Online Payment or Cash Payment.',
            });
        }
        next(error);
    }
};

/**
 * Post Customer Custom Work Request (Any Active Category)
 * POST /api/v1/bookings/custom-work
 */
export const createCustomWork = async (req, res, next) => {
    const user = req.user;
    if (!user || user.role !== 'CUSTOMER') {
        return res.status(403).json({
            statusCode: 403,
            errorCode: 'FORBIDDEN',
            message: 'Only customers can post custom work requests.',
        });
    }

    try {
        const data = customWorkCreateSchema.parse(req.body);
        const serviceCat = await ServiceCategory.findById(data.serviceCategoryId);
        if (!serviceCat || serviceCat.status !== 'ACTIVE' || serviceCat.isActive === false) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'SERVICE_NOT_AVAILABLE',
                message: 'Selected service category is unavailable or inactive.',
            });
        }

        let startDate = data.scheduledStart ? new Date(data.scheduledStart) : null;
        if (!startDate || Number.isNaN(startDate.getTime())) {
            if (data.preferredDate) {
                const timePart = data.preferredTime && /^\d{2}:\d{2}/.test(data.preferredTime) ? data.preferredTime.slice(0, 5) : '10:00';
                const parsed = new Date(`${data.preferredDate}T${timePart}:00`);
                startDate = Number.isNaN(parsed.getTime()) ? new Date(Date.now() + 2 * 3600 * 1000) : parsed;
            } else {
                startDate = new Date(Date.now() + 2 * 3600 * 1000);
            }
        }
        const durationHours = Math.max(1, Number(serviceCat.durationHours || 2));
        let endDate = data.scheduledEnd ? new Date(data.scheduledEnd) : new Date(startDate.getTime() + durationHours * 3600 * 1000);
        if (Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            endDate = new Date(startDate.getTime() + durationHours * 3600 * 1000);
        }

        const budgetPaise = data.budget !== undefined ? Math.round(data.budget * 100) : undefined;
        const baseAmount = budgetPaise && budgetPaise > 0
            ? budgetPaise
            : Math.round((Number(serviceCat.price || 350)) * 100);
        const commissionPercentage = Number(serviceCat.defaultCommission ?? 10);
        const commissionAmount = Math.round((baseAmount * commissionPercentage) / 100);
        const workerEarning = Math.max(0, baseAmount - commissionAmount);

        const bookingNumber = `CW-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const created = await Booking.create({
            bookingNumber,
            customerId: user.userId,
            workerId: null,
            serviceCategoryId: serviceCat._id,
            serviceAddress: data.serviceAddress,
            addressSnapshot: {
                addressLine: data.serviceAddress,
                city: data.serviceAddress.split(',')[1]?.trim() || 'Local City',
                state: 'India',
                pincode: (data.serviceAddress.match(/\b\d{6}\b/) || ['100000'])[0],
            },
            scheduledStart: startDate,
            scheduledEnd: endDate,
            bookingDate: data.preferredDate || startDate.toISOString().slice(0, 10),
            bookingTime: data.preferredTime || startDate.toISOString().slice(11, 16),
            durationMinutes: Math.round((endDate.getTime() - startDate.getTime()) / 60000),
            pricingType: 'HOURLY',
            bookingType: 'SCHEDULED',
            isCustomWork: true,
            customWorkTitle: data.customWorkTitle,
            customWorkDescription: data.customWorkDescription,
            subcategoryName: data.subcategoryName || undefined,
            customerBudgetPaise: budgetPaise,
            customWorkAttachments: data.attachments || [],
            customerNotes: data.customWorkDescription,
            baseAmount,
            platformFee: 0,
            taxAmount: 0,
            discountAmount: 0,
            totalAmount: baseAmount,
            commissionPercentage,
            commissionAmount,
            workerEarning,
            pricingSnapshot: {
                pricingVersion: 1,
                currency: 'INR',
                pricingType: 'HOURLY',
                rateSource: budgetPaise ? 'CUSTOMER_CUSTOM_BUDGET' : 'CATEGORY_DEFAULT',
                baseAmountPaise: baseAmount,
                customerTotalPaise: baseAmount,
                commissionPercentageBps: commissionPercentage * 100,
                commissionAmountPaise: commissionAmount,
                workerEarningPaise: workerEarning,
                calculatedAt: new Date(),
            },
            bookingStatus: 'REQUESTED',
            paymentStatus: 'PENDING',
            escrowStatus: 'NOT_FUNDED',
        });

        const populated = await Booking.findById(created._id)
            .populate('customerId', 'name profileImage')
            .populate('serviceCategoryId', 'name icon description');

        try {
            await BookingNotificationService.notifyUser({
                recipientId: user.userId,
                recipientRole: 'CUSTOMER',
                eventType: 'BOOKING_CREATED',
                title: 'Custom Work Request Posted',
                message: `${serviceCat.name} (${bookingNumber}) posted. Nearby professionals have been notified.`,
                bookingId: created._id,
                bookingNumber,
                serviceName: serviceCat.name,
                dedupeKey: `custom-work-created-customer-${created._id}`,
                priority: 'HIGH',
            });
            const matchingWorkers = await WorkerProfile.find({
                verificationStatus: 'APPROVED',
                isPubliclyVisible: true,
                $and: [fullyVerifiedWorkerMongoFilter()],
                $or: [
                    { serviceCategoryIds: serviceCat._id },
                    { serviceCategoryIds: { $size: 0 } },
                ],
            }).select('userId').limit(25).lean();

            for (const w of matchingWorkers) {
                if (String(w.userId) === String(user.userId)) continue;
                emitToUser(String(w.userId), 'booking:custom_work_new', {
                    booking: toSafeBookingDTO(populated),
                });
                await BookingNotificationService.notifyUser({
                    recipientId: w.userId,
                    recipientRole: 'WORKER',
                    eventType: 'BOOKING_NEW_REQUEST',
                    title: 'New Custom Work Request',
                    message: `New ${serviceCat.name} request (${bookingNumber}) is available.`,
                    bookingId: created._id,
                    bookingNumber,
                    serviceName: serviceCat.name,
                    dedupeKey: `custom-work-worker-${created._id}-${w.userId}`,
                    priority: 'HIGH',
                });
            }
        } catch {}

        return res.status(201).json({
            success: true,
            message: 'Custom work request posted successfully.',
            booking: toSafeBookingDTO(populated),
        });
    } catch (error) {
        if (error?.name === 'ZodError') {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VALIDATION_ERROR',
                message: error.errors?.[0]?.message || 'Invalid custom work details.',
                errors: error.errors,
            });
        }
        return next(error);
    }
};

/**
 * Get Customer Bookings
 * GET /api/v1/bookings/customer
 */
export const getCustomerBookings = async (req, res, next) => {
    const user = req.user;
    if (!user) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    try {
        const { status, page = 1, limit = 50 } = req.query;
        const query = (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN')
            ? {}
            : { customerId: user.userId };

        const statusFilter = getBookingStatusFilter(status);
        const customerFilter = Object.keys(statusFilter).length
            ? { $and: [query, statusFilter] }
            : query;

        const skip = (Number(page) - 1) * Number(limit);
        const bookings = await Booking.find(customerFilter)
            .populate('customerId', 'name phone email profileImage')
            .populate('workerId', 'name phone email profileImage')
            .populate('serviceCategoryId', 'name icon description')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit));

        const total = await Booking.countDocuments(customerFilter);
        res.status(200).json({
            success: true,
            bookings: bookings.map(toSafeBookingDTO),
            pagination: {
                total,
                page: Number(page),
                limit: Number(limit),
                totalPages: Math.ceil(total / Number(limit)),
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Get Worker Assigned Bookings
 * GET /api/v1/bookings/worker
 */
export const getWorkerBookings = async (req, res, next) => {
    const user = req.user;
    if (!user) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    try {
        const { status, page = 1, limit = 50 } = req.query;
        let query;
        if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') {
            query = {};
        } else {
            const wp = await WorkerProfile.findOne({ userId: user.userId })
                .select('verificationStatus serviceCategoryIds driverType agencyVerificationStatus superAdminVerificationStatus')
                .lean();
            const isApproved = isWorkerFullyVerified(wp);
            const catIds = Array.isArray(wp?.serviceCategoryIds) ? wp.serviceCategoryIds : [];

            if (isApproved) {
                const openCustomFilter = {
                    isCustomWork: true,
                    workerId: null,
                    bookingStatus: 'REQUESTED',
                    customerId: { $ne: user.userId },
                    ...(catIds.length > 0 ? { serviceCategoryId: { $in: catIds } } : {}),
                };
                query = { $or: [{ workerId: user.userId }, openCustomFilter] };
            } else {
                query = { workerId: user.userId };
            }
        }

        const statusFilter = getBookingStatusFilter(status);
        if (Object.keys(statusFilter).length) query = { $and: [query, statusFilter] };

        const skip = (Number(page) - 1) * Number(limit);
        const bookings = await Booking.find(query)
            .populate('customerId', 'name phone email profileImage')
            .populate('workerId', 'name phone email profileImage')
            .populate('serviceCategoryId', 'name icon description')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit));

        const total = await Booking.countDocuments(query);

        console.log(`[WORKER_BOOKINGS] workerId=${user.userId} count=${total}`);

        res.status(200).json({
            success: true,
            bookings: bookings.map(toSafeBookingDTO),
            pagination: {
                total,
                page: Number(page),
                limit: Number(limit),
                totalPages: Math.ceil(total / Number(limit)),
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Get General Booking List
 * GET /api/v1/bookings
 */
export const getBookings = async (req, res, next) => {
    const user = req.user;
    if (!user) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    try {
        const filter = user.role === 'CUSTOMER'
            ? { customerId: user.userId }
            : (user.role === 'WORKER' || user.role === 'COMPANY')
            ? { workerId: user.userId }
            : {};

        const bookings = await Booking.find(filter)
            .populate('customerId', 'name profileImage email phone')
            .populate('workerId', 'name profileImage email phone')
            .populate('serviceCategoryId', 'name icon description')
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, bookings: bookings.map(toSafeBookingDTO) });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin: Get All Bookings across platform with filters, search, and pagination
 * GET /api/v1/bookings/admin
 */
export const getAdminBookings = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        return res.status(403).json({
            success: false,
            statusCode: 403,
            message: 'Forbidden: Admin access required.',
        });
    }

    try {
        const {
            status,
            search,
            page = 1,
            limit = 50,
            sortBy = 'createdAt',
            sortOrder = 'desc',
        } = req.query;

        const query = {};

        // Status Filter
        if (status && status !== 'ALL') {
            query.bookingStatus = status;
        }

        // Search filter (booking number, booking ID, customer name/email, worker name)
        if (search && search.trim()) {
            const term = search.trim();
            const searchRegex = new RegExp(term, 'i');

            // Find matching users (customers or workers)
            const matchedUsers = await User.find({
                $or: [
                    { name: searchRegex },
                    { email: searchRegex },
                    { phone: searchRegex },
                ],
            }).select('_id');
            const matchedUserIds = matchedUsers.map((u) => u._id);

            const searchConditions = [
                { bookingNumber: searchRegex },
                { customerId: { $in: matchedUserIds } },
                { workerId: { $in: matchedUserIds } },
            ];

            // If valid MongoDB ObjectId
            if (term.match(/^[0-9a-fA-F]{24}$/)) {
                searchConditions.push({ _id: term });
            }

            query.$or = searchConditions;
        }

        const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);
        const take = Math.min(100, Math.max(1, parseInt(limit, 10)));

        const [bookings, total] = await Promise.all([
            Booking.find(query)
                .populate('customerId', 'name email phone profileImage')
                .populate('workerId', 'name email phone profileImage')
                .populate('serviceCategoryId', 'name icon description')
                .sort({ [sortBy]: sortOrder === 'asc' ? 1 : -1 })
                .skip(skip)
                .limit(take),
            Booking.countDocuments(query),
        ]);

        // Attach latest location status
        const bookingIds = bookings.map((b) => b._id);
        const latestPings = await BookingLocation.aggregate([
            { $match: { bookingId: { $in: bookingIds } } },
            { $sort: { createdAt: -1 } },
            {
                $group: {
                    _id: '$bookingId',
                    latestLocation: { $first: '$$ROOT' },
                },
            },
        ]);

        const pingMap = new Map();
        latestPings.forEach((p) => {
            pingMap.set(p._id.toString(), p.latestLocation);
        });

        const enrichedBookings = bookings.map((b) => {
            const safeDTO = toSafeBookingDTO(b);
            const ping = pingMap.get(b._id.toString());
            return {
                ...safeDTO,
                latestLocation: ping
                    ? {
                          latitude: ping.latitude,
                          longitude: ping.longitude,
                          heading: ping.heading,
                          speed: ping.speed,
                          accuracy: ping.accuracy,
                          timestamp: ping.timestamp || ping.createdAt,
                      }
                    : null,
                isTrackingActive: ['CONFIRMED', 'PAID', 'WORKER_EN_ROUTE', 'IN_PROGRESS', 'ARRIVED', 'STARTED'].includes(b.bookingStatus),
            };
        });

        res.status(200).json({
            success: true,
            bookings: enrichedBookings,
            pagination: {
                total,
                page: parseInt(page, 10),
                limit: take,
                totalPages: Math.ceil(total / take) || 1,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin: Get All Active Bookings with Live GPS Tracking
 * GET /api/v1/bookings/admin/live-tracking
 */
export const getAdminLiveTracking = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        return res.status(403).json({
            success: false,
            statusCode: 403,
            message: 'Forbidden: Admin access required.',
        });
    }

    try {
        const activeBookings = await Booking.find(getTrackingBookingQuery())
            .populate('customerId', 'name email phone profileImage')
            .populate('workerId', 'name email phone profileImage')
            .populate('serviceCategoryId', 'name icon description')
            .sort({ updatedAt: -1 })
            .limit(100);

        const bookingIds = activeBookings.map((b) => b._id);
        const latestPings = await BookingLocation.aggregate([
            { $match: { bookingId: { $in: bookingIds } } },
            { $sort: { createdAt: -1 } },
            {
                $group: {
                    _id: '$bookingId',
                    latestLocation: { $first: '$$ROOT' },
                },
            },
        ]);

        const pingMap = new Map();
        latestPings.forEach((p) => {
            pingMap.set(p._id.toString(), p.latestLocation);
        });

        const trackingList = activeBookings.map((b) => {
            const ping = pingMap.get(b._id.toString());
            const workerLoc = ping
                ? {
                      latitude: ping.latitude,
                      longitude: ping.longitude,
                      heading: ping.heading || 0,
                      speed: ping.speed || 0,
                      accuracy: ping.accuracy || 0,
                      timestamp: ping.timestamp || ping.createdAt,
                  }
                : null;
            const customerLoc = b.addressSnapshot
                ? {
                      latitude: b.addressSnapshot.latitude,
                      longitude: b.addressSnapshot.longitude,
                      addressLine: b.serviceAddress,
                  }
                : null;

            return {
                bookingId: b._id.toString(),
                bookingNumber: b.bookingNumber || b._id.toString().substring(0, 8),
                bookingStatus: b.bookingStatus,
                paymentStatus: b.paymentStatus,
                customer: b.customerId,
                worker: b.workerId,
                category: b.serviceCategoryId,
                serviceAddress: b.serviceAddress,
                addressSnapshot: b.addressSnapshot,
                totalAmountPaise: b.totalAmountPaise,
                totalAmount: b.totalAmountPaise ? b.totalAmountPaise / 100 : b.totalAmount,
                createdAt: b.createdAt,
                updatedAt: b.updatedAt,
                latestLocation: workerLoc,
                workerLocation: workerLoc,
                customerLocation: customerLoc,
                latitude: ping?.latitude ?? null,
                longitude: ping?.longitude ?? null,
                heading: ping?.heading ?? 0,
                speed: ping?.speed ?? 0,
                accuracy: ping?.accuracy ?? 0,
                timestamp: ping?.timestamp || ping?.createdAt || null,
            };
        });

        res.status(200).json({
            success: true,
            count: trackingList.length,
            activeBookings: trackingList,
        });
    } catch (error) {
        next(error);
    }
};

export const getAdminBookingDetails = async (req, res, next) => {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(req.user?.role)) {
        return res.status(403).json({
            success: false,
            statusCode: 403,
            message: 'Forbidden: Admin access required.',
        });
    }

    try {
        const booking = await Booking.findById(req.params.id)
            .populate('customerId', 'name email phone profileImage role status')
            .populate('workerId', 'name email phone profileImage role status')
            .populate('serviceCategoryId', 'name icon description');

        if (!booking) {
            return res.status(404).json({ success: false, message: 'Booking not found.' });
        }

        const bookingId = String(booking._id);
        const [paymentOrders, paymentTransactions, latestLocation, statusHistory] = await Promise.all([
            PaymentOrder.find({ bookingId: booking._id })
                .select('orderNumber provider providerOrderId amountPaise currency status attemptNumber expiresAt paidAt failedAt cancelledAt createdAt updatedAt')
                .sort({ createdAt: -1 })
                .lean(),
            PaymentTransaction.find({ bookingId: booking._id })
                .select('transactionNumber paymentOrderId provider providerOrderId providerPaymentId amountPaise currency method status providerCreatedAt verifiedAt failedAt failureCode failureDescriptionSafe createdAt updatedAt')
                .sort({ createdAt: -1 })
                .lean(),
            BookingLocation.findOne({ bookingId: booking._id })
                .select('latitude longitude heading speed accuracy timestamp createdAt')
                .sort({ timestamp: -1, createdAt: -1 })
                .lean(),
            AuditLog.find({
                resourceType: 'Booking',
                resourceId: bookingId,
                action: /^BOOKING_TRANSITION_/,
            })
                .select('action beforeSnapshot afterSnapshot createdAt')
                .sort({ createdAt: 1 })
                .lean(),
        ]);

        res.status(200).json({
            success: true,
            booking: toSafeBookingDTO(booking),
            paymentOrders,
            paymentTransactions,
            latestLocation,
            statusHistory: statusHistory.map((entry) => ({
                fromStatus: entry.beforeSnapshot?.bookingStatus || null,
                toStatus: entry.afterSnapshot?.bookingStatus || entry.action.replace('BOOKING_TRANSITION_', ''),
                reason: entry.afterSnapshot?.reason || null,
                createdAt: entry.createdAt,
            })),
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Get Booking Details by ID
 * GET /api/v1/bookings/:bookingId
 */
export const getBookingDetails = async (req, res, next) => {
    const { id } = req.params;
    const user = req.user;
    try {
        let booking = await Booking.findById(id)
            .populate('customerId', 'name profileImage')
            .populate('workerId', 'name profileImage')
            .populate('serviceCategoryId', 'name icon description');

        if (!booking) {
            res.status(404).json({ success: false, message: 'Booking not found.' });
            return;
        }

        const isCustomer = user?.userId === booking.customerId?._id?.toString();
        const isWorker = Boolean(booking.workerId) && user?.userId === booking.workerId?._id?.toString();
        const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
        let isMatchingOpenWorker = false;
        if (!isCustomer && !isWorker && !isAdmin && booking.isCustomWork && !booking.workerId && booking.bookingStatus === 'REQUESTED' && user?.role === 'WORKER') {
            const wp = await WorkerProfile.findOne({ userId: user.userId })
                .select('verificationStatus serviceCategoryIds driverType agencyVerificationStatus superAdminVerificationStatus')
                .lean();
            if (isWorkerFullyVerified(wp)) {
                const catIds = (wp.serviceCategoryIds || []).map(String);
                const targetCatId = String(booking.serviceCategoryId?._id || booking.serviceCategoryId);
                isMatchingOpenWorker = catIds.length === 0 || catIds.includes(targetCatId);
            }
        }

        if (!isCustomer && !isWorker && !isAdmin && !isMatchingOpenWorker) {
            res.status(403).json({ success: false, message: 'Unauthorized access to booking.' });
            return;
        }

        if (
            getSettledIncrementalChargePaise(booking) === 0
            && (
                Number(booking.outstandingBalancePaise || 0) !== 0
                || booking.outstandingPaymentStatus !== 'NOT_REQUIRED'
            )
        ) {
            const reconciliation = await Booking.updateOne(
                {
                    _id: booking._id,
                    paymentStatus: { $in: ['PAID', 'CAPTURED'] },
                    finalBillPaise: { $type: 'number' },
                    totalAmount: { $type: 'number' },
                    $expr: { $lte: ['$finalBillPaise', '$totalAmount'] },
                },
                {
                    $set: {
                        outstandingBalancePaise: 0,
                        outstandingPaymentStatus: 'NOT_REQUIRED',
                    },
                }
            );
            if (reconciliation.matchedCount > 0) {
                booking.outstandingBalancePaise = 0;
                booking.outstandingPaymentStatus = 'NOT_REQUIRED';
            } else {
                booking = await Booking.findById(id)
                    .populate('customerId', 'name profileImage')
                    .populate('workerId', 'name profileImage')
                    .populate('serviceCategoryId', 'name icon description');
                if (!booking) {
                    res.status(404).json({ success: false, message: 'Booking not found.' });
                    return;
                }
            }
        }

        res.status(200).json({ success: true, booking: toSafeBookingDTO(booking) });
    } catch (error) {
        next(error);
    }
};

export const getStartOtp = async (req, res, next) => {
    try {
        const result = await getActiveOtpForCustomer(req.params.id, req.user.userId);
        return res.status(200).json({
            success: true,
            otp: result.otp,
            expiresAt: result.expiresAt,
            alreadyActive: true,
        });
    } catch (error) {
        if (error.statusCode) {
            return res.status(error.statusCode).json({
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode,
                message: error.message,
            });
        }
        next(error);
    }
};

export const generateStartOtp = async (req, res, next) => {
    try {
        const booking = await Booking.findById(req.params.id)
            .select('+startOtpHash +startOtpExpiresAt +startOtpVerifiedAt +startOtpUsedAt');
        if (!booking) {
            return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        if (String(booking.customerId) !== String(req.user.userId)) {
            return res.status(403).json({ success: false, errorCode: 'FORBIDDEN', message: 'Only the customer can view the start OTP.' });
        }
        const result = await generateOtpForBooking(booking);
        await new Notification({
            recipientId: booking.customerId,
            title: 'Work Start OTP Generated',
            message: `A start verification OTP was generated for booking ${booking.bookingNumber}.`,
            type: 'INFO',
            bookingId: booking._id,
        }).save();
        emitToUser(String(booking.customerId), 'booking:otp-generated', { bookingId: String(booking._id), expiresAt: result.expiresAt });
        res.status(201).json({
            success: true,
            otp: result.otp,
            expiresAt: result.expiresAt,
            validitySeconds: result.validitySeconds,
        });
    } catch (error) {
        if (error.statusCode) {
            const payload = {
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode,
                message: error.message,
            };
            if (error.errorCode === 'OTP_ALREADY_ACTIVE' && req.params?.id) {
                payload.alreadyActive = true;
                const existing = await Booking.findById(req.params.id).select('+startOtpExpiresAt').lean();
                if (existing?.startOtpExpiresAt) {
                    payload.expiresAt = existing.startOtpExpiresAt;
                }
            }
            return res.status(error.statusCode).json(payload);
        }
        next(error);
    }
};

export const verifyStartOtp = async (req, res, next) => {
    try {
        const booking = await Booking.findById(req.params.id).select('customerId workerId');
        if (!booking) {
            return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        const verified = await verifyOtpForBooking(
            req.params.id,
            req.user.userId,
            booking.customerId,
            req.body?.otp
        );
        await new Notification({
            recipientId: booking.workerId,
            title: 'OTP Verification Succeeded',
            message: `Customer OTP verified for booking ${verified.bookingNumber}. Start Work is now unlocked.`,
            type: 'SUCCESS',
            bookingId: verified._id,
        }).save();
        await new Notification({
            recipientId: booking.customerId,
            title: 'Worker Verified Start OTP',
            message: `The assigned worker verified the OTP for booking ${verified.bookingNumber}.`,
            type: 'SUCCESS',
            bookingId: verified._id,
        }).save();
        res.status(200).json({ success: true, verified: true, startUnlocked: true, verifiedAt: verified.startOtpVerifiedAt });
    } catch (error) {
        if (error.statusCode) {
            const payload = {
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode,
                message: error.message,
            };
            if (error.errorCode === 'OTP_ALREADY_ACTIVE' && req.params?.id) {
                payload.alreadyActive = true;
                const existing = await Booking.findById(req.params.id).select('+startOtpExpiresAt').lean();
                if (existing?.startOtpExpiresAt) {
                    payload.expiresAt = existing.startOtpExpiresAt;
                }
            }
            return res.status(error.statusCode).json(payload);
        }
        next(error);
    }
};

export const startWork = async (req, res, next) => {
    try {
        const now = new Date();
        const booking = await Booking.findOneAndUpdate(
            {
                _id: req.params.id,
                workerId: req.user.userId,
                bookingStatus: 'WORKER_EN_ROUTE',
                actualWorkStartedAt: null,
                startOtpVerifiedAt: { $ne: null },
                startOtpUsedAt: null,
            },
            {
                $set: {
                    bookingStatus: 'IN_PROGRESS',
                    status: 'IN_PROGRESS',
                    serviceStatus: 'IN_PROGRESS',
                    startedAt: now,
                    actualWorkStartedAt: now,
                    startOtpUsedAt: now,
                    activeWorkDurationSeconds: 0,
                },
            },
            { new: true }
        );
        if (!booking) {
            const current = await Booking.findById(req.params.id);
            if (!current) throw Object.assign(new Error('Booking not found.'), { statusCode: 404, errorCode: 'BOOKING_NOT_FOUND' });
            if (current.bookingStatus === 'CANCELLED' || current.bookingStatus === 'REJECTED') throw Object.assign(new Error('Cancelled bookings cannot be started.'), { statusCode: 409, errorCode: 'BOOKING_CANCELLED' });
            if (String(current.workerId) !== String(req.user.userId)) throw Object.assign(new Error('Only the assigned worker can start this booking.'), { statusCode: 403, errorCode: 'BOOKING_WORKER_MISMATCH' });
            if (current.bookingStatus !== 'WORKER_EN_ROUTE') throw Object.assign(new Error('Worker must start en-route before starting work.'), { statusCode: 409, errorCode: 'EN_ROUTE_REQUIRED' });
            if (!current.startOtpVerifiedAt) throw Object.assign(new Error('Customer OTP verification is required before start.'), { statusCode: 409, errorCode: 'OTP_NOT_VERIFIED' });
            if (current.actualWorkStartedAt) throw Object.assign(new Error('Work has already started.'), { statusCode: 409, errorCode: 'WORK_ALREADY_STARTED' });
            throw Object.assign(new Error('Booking is not eligible for work start.'), { statusCode: 409, errorCode: 'INVALID_WORK_START_STATE' });
        }
        await new AuditLog({
            actor: req.user.userId,
            action: 'WORK_START',
            resourceType: 'Booking',
            resourceId: booking._id.toString(),
            beforeSnapshot: { bookingStatus: 'CONFIRMED' },
            afterSnapshot: { bookingStatus: 'IN_PROGRESS', actualWorkStartedAt: now, startOtpVerifiedAt: booking.startOtpVerifiedAt },
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        }).save();
        try {
            await BookingNotificationService.notifyUser({
                recipientId: booking.customerId,
                recipientRole: 'CUSTOMER',
                eventType: 'BOOKING_STARTED',
                title: 'Work Started',
                message: `The worker started work for booking ${booking.bookingNumber}.`,
                bookingId: booking._id,
                bookingNumber: booking.bookingNumber,
                serviceName: booking.pricingSnapshot?.subcategoryName || booking.pricingSnapshot?.serviceName || 'Service',
                dedupeKey: `booking-work-started-${booking._id}`,
                priority: 'HIGH',
                notificationType: 'SUCCESS',
            });
        } catch (notifErr) {
            console.warn('[WORK_START_NOTIFICATION_ERROR]', notifErr?.message || notifErr);
        }
        res.status(200).json({ success: true, serverTime: now, actualWorkStartedAt: now, booking: toSafeBookingDTO(booking) });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode, message: error.message });
        next(error);
    }
};

export const getWorkStatus = async (req, res, next) => {
    try {
        if (!req.params.id || !req.params.id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_BOOKING_ID',
                message: 'Provide a valid 24-character booking ID.',
            });
        }
        const booking = await Booking.findById(req.params.id);
        if (!booking) return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        const isCustomer = String(booking.customerId) === String(req.user.userId);
        const isWorker = Boolean(booking.workerId) && String(booking.workerId) === String(req.user.userId);
        if (!isCustomer && !isWorker && !['ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) {
            return res.status(403).json({ success: false, errorCode: 'FORBIDDEN', message: 'Unauthorized access to work timer.' });
        }
        const now = new Date();
        const finalBillingSnapshot = getFinalBillingSnapshot(booking);
        const isCancelled = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(booking.bookingStatus);
        let estimate = null;
        if (finalBillingSnapshot) {
            const reservedLotDurationMinutes = Number(finalBillingSnapshot.reservedLotDurationMinutes || booking.durationMinutes || 60);
            estimate = {
                reservedLotDurationMinutes,
                bookedDurationMinutes: reservedLotDurationMinutes,
                minimumMinutes: 60,
                graceMinutes: finalBillingSnapshot.gracePeriodMinutes ?? 0,
                activeDurationSeconds: finalBillingSnapshot.actualDurationSeconds,
                activeWorkingMinutes: finalBillingSnapshot.activeWorkingMinutes,
                billableMinutes: finalBillingSnapshot.billableDurationMinutes,
                overtimeMinutes: Math.max(0, Number(finalBillingSnapshot.activeWorkingMinutes || 0) - 65),
                lotOvertimeMinutes: Math.max(0, Number(finalBillingSnapshot.activeWorkingMinutes || 0) - reservedLotDurationMinutes),
                overtimeChargePaise: finalBillingSnapshot.additionalChargePaise,
                baseChargePaise: finalBillingSnapshot.baseChargePaise,
                finalChargePaise: finalBillingSnapshot.finalServiceChargePaise
                    ?? Number(finalBillingSnapshot.baseChargePaise || 0) + Number(finalBillingSnapshot.additionalChargePaise || 0),
                hourlyRatePaise: finalBillingSnapshot.hourlyRatePaise,
                calculatedAt: finalBillingSnapshot.calculatedAt,
            };
        } else if (!isCancelled) {
            let billBooking = booking;
            if (booking.pricingType === 'HOURLY' && !booking.pricingSnapshot?.hourlyRatePaise) {
                const profile = await WorkerProfile.findOne({ userId: booking.workerId }).select('hourlyRate');
                if (profile?.hourlyRate) {
                    billBooking = {
                        ...booking.toObject(),
                        pricingSnapshot: {
                            ...(booking.pricingSnapshot?.toObject ? booking.pricingSnapshot.toObject() : booking.pricingSnapshot),
                            hourlyRatePaise: Number(profile.hourlyRate),
                        },
                    };
                }
            }
            estimate = calculateWorkBill(billBooking, now);
        }
        const activeDurationSeconds = finalBillingSnapshot
            ? Number(finalBillingSnapshot.actualDurationSeconds || 0)
            : getActiveDurationSeconds(booking, now);
        res.status(200).json({
            success: true,
            serverTime: now,
            bookingStatus: booking.bookingStatus,
            otpVerificationStatus: {
                verified: Boolean(booking.startOtpVerifiedAt),
                used: Boolean(booking.startOtpUsedAt),
            },
            actualWorkStartedAt: booking.actualWorkStartedAt,
            actualWorkCompletedAt: booking.actualWorkCompletedAt,
            workPausedAt: booking.workPausedAt,
            activeDurationSeconds,
            bookedDurationMinutes: Number(booking.durationMinutes || 60),
            estimate,
            finalBillPaise: finalBillingSnapshot?.finalTotalPaise ?? booking.finalBillPaise,
            finalBillingSnapshot,
            isFinalized: Boolean(finalBillingSnapshot),
            finalBillStatus: booking.finalBillStatus,
        });
    } catch (error) {
        next(error);
    }
};

export const pauseWork = async (req, res, next) => {
    try {
        const now = new Date();
        const booking = await Booking.findOneAndUpdate(
            { _id: req.params.id, workerId: req.user.userId, bookingStatus: 'IN_PROGRESS', workPausedAt: null, actualWorkStartedAt: { $ne: null } },
            { $set: { workPausedAt: now } },
            { new: true }
        );
        if (!booking) return res.status(409).json({ success: false, errorCode: 'WORK_NOT_PAUSABLE', message: 'Work is not running or is already paused.' });
        res.status(200).json({ success: true, serverTime: now, workPausedAt: now, activeDurationSeconds: getActiveDurationSeconds(booking, now) });
    } catch (error) {
        next(error);
    }
};

export const resumeWork = async (req, res, next) => {
    try {
        const now = new Date();
        const current = await Booking.findOne({ _id: req.params.id, workerId: req.user.userId });
        if (!current) return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking or assigned worker not found.' });
        if (current.bookingStatus !== 'IN_PROGRESS' || !current.workPausedAt) {
            return res.status(409).json({ success: false, errorCode: 'WORK_NOT_PAUSED', message: 'Work is not currently paused.' });
        }
        const result = await Booking.findOneAndUpdate(
            { _id: req.params.id, workerId: req.user.userId, bookingStatus: 'IN_PROGRESS', workPausedAt: current.workPausedAt },
            {
                $set: { workPausedAt: null },
                $push: { workPauseResumeEvents: { pausedAt: current.workPausedAt, resumedAt: now } },
            },
            { new: true }
        );
        if (!result) return res.status(409).json({ success: false, errorCode: 'WORK_RESUME_CONFLICT', message: 'Work resume conflict. Refresh and try again.' });
        res.status(200).json({ success: true, serverTime: now, resumedAt: now, activeDurationSeconds: getActiveDurationSeconds(result, now) });
    } catch (error) {
        next(error);
    }
};

export const completeWork = async (req, res, next) => {
    try {
        const now = new Date();
        const current = await Booking.findById(req.params.id);
        if (!current) return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        if (String(current.workerId) !== String(req.user.userId)) {
            return res.status(403).json({ success: false, errorCode: 'BOOKING_WORKER_MISMATCH', message: 'Only the assigned worker can complete this work.' });
        }
        const existingFinalBillingSnapshot = getFinalBillingSnapshot(current);
        if (current.bookingStatus === 'COMPLETED') {
            return res.status(200).json({
                success: true,
                duplicate: true,
                serverTime: now,
                actualWorkCompletedAt: current.actualWorkCompletedAt || existingFinalBillingSnapshot?.actualWorkCompletedAt,
                finalBillPaise: existingFinalBillingSnapshot?.finalTotalPaise ?? current.finalBillPaise,
                finalBillingSnapshot: existingFinalBillingSnapshot,
                bill: current.overtimeBillBreakdown,
                booking: toSafeBookingDTO(current),
            });
        }
        if (current.bookingStatus === 'COMPLETION_REQUESTED' && current.actualWorkCompletedAt && current.finalBillPaise != null) {
            return res.status(200).json({
                success: true,
                duplicate: true,
                serverTime: now,
                actualWorkCompletedAt: current.actualWorkCompletedAt,
                finalBillPaise: existingFinalBillingSnapshot?.finalTotalPaise ?? current.finalBillPaise,
                finalBillingSnapshot: existingFinalBillingSnapshot,
                bill: current.overtimeBillBreakdown,
                booking: toSafeBookingDTO(current),
            });
        }
        const legacyStart = current.actualWorkStartedAt || (current.bookingStatus === 'STARTED' ? (current.startedAt || now) : null);
        if (!legacyStart) {
            return res.status(409).json({ success: false, errorCode: 'WORK_NOT_STARTED', message: 'Work has not been started.' });
        }
        if (current.bookingStatus !== 'IN_PROGRESS' && current.bookingStatus !== 'STARTED') {
            return res.status(409).json({ success: false, errorCode: 'INVALID_COMPLETION_STATE', message: `Work cannot be completed from ${current.bookingStatus}.` });
        }
        const billBooking = {
            ...current.toObject(),
            actualWorkStartedAt: legacyStart,
            actualWorkCompletedAt: now,
        };
        let bill = calculateWorkBill(billBooking, now);
        if (bill.hourlyRatePaise === 0 && current.pricingType === 'HOURLY') {
            const profile = await WorkerProfile.findOne({ userId: current.workerId }).select('hourlyRate');
            if (profile?.hourlyRate) {
                billBooking.pricingSnapshot = {
                    ...(current.pricingSnapshot?.toObject ? current.pricingSnapshot.toObject() : current.pricingSnapshot),
                    hourlyRatePaise: Number(profile.hourlyRate),
                };
                bill = calculateWorkBill(billBooking, now);
            }
        }
        const settlement = computeFinalCustomerSettlement(current, bill);
        const finalBillingSnapshot = createFinalBillingSnapshot(
            { ...billBooking, currency: current.currency },
            bill,
            settlement,
            now,
        );
        const updated = await Booking.findOneAndUpdate(
            { _id: req.params.id, workerId: req.user.userId, bookingStatus: { $in: ['IN_PROGRESS', 'STARTED'] }, actualWorkCompletedAt: null },
            {
                $set: {
                    bookingStatus: 'COMPLETION_REQUESTED',
                    status: 'COMPLETION_REQUESTED',
                    serviceStatus: 'COMPLETION_REQUESTED',
                    actualWorkCompletedAt: now,
                    completionRequestedAt: now,
                    actualWorkStartedAt: legacyStart,
                    activeWorkDurationSeconds: bill.activeDurationSeconds,
                    finalBillPaise: settlement.finalCustomerTotalPaise,
                    finalBillingSnapshot,
                    overtimeBillBreakdown: bill,
                    finalBillStatus: 'PENDING',
                    outstandingBalancePaise: settlement.additionalAmountDuePaise,
                    outstandingPaymentStatus: settlement.outstandingPaymentStatus,
                },
            },
            { new: true }
        );
        if (!updated) return res.status(409).json({ success: false, errorCode: 'WORK_COMPLETION_CONFLICT', message: 'Work completion conflict. Refresh and try again.' });
        await new AuditLog({
            actor: req.user.userId,
            action: 'WORK_COMPLETE',
            resourceType: 'Booking',
            resourceId: updated._id.toString(),
            beforeSnapshot: { bookingStatus: current.bookingStatus },
            afterSnapshot: { bookingStatus: 'COMPLETION_REQUESTED', actualWorkCompletedAt: now, finalBillPaise: settlement.finalCustomerTotalPaise },
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        }).save();
        try {
            await BookingNotificationService.notifyUser({
                recipientId: updated.customerId,
                recipientRole: 'CUSTOMER',
                eventType: 'BOOKING_COMPLETION_REQUESTED',
                title: 'Work Completed',
                message: `The worker completed booking ${updated.bookingNumber}. Please review the final bill.`,
                bookingId: updated._id,
                bookingNumber: updated.bookingNumber,
                serviceName: updated.pricingSnapshot?.subcategoryName || updated.pricingSnapshot?.serviceName || 'Service',
                dedupeKey: `booking-work-completed-${updated._id}`,
                priority: 'HIGH',
                notificationType: 'SUCCESS',
            });
        } catch (notifErr) {
            console.warn('[WORK_COMPLETE_NOTIFICATION_ERROR]', notifErr?.message || notifErr);
        }
        res.status(200).json({ success: true, serverTime: now, actualWorkCompletedAt: now, finalBillPaise: settlement.finalCustomerTotalPaise, finalBillingSnapshot, bill, booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode, message: error.message });
        next(error);
    }
};

export const acceptBooking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'KYC_NOT_APPROVED',
                message: 'Your account must be APPROVED with completed KYC to accept bookings.'
            });
        }

        const existingBooking = await Booking.findById(id);
        if (!existingBooking) {
            return res.status(404).json({ statusCode: 404, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        if (
            existingBooking.isCustomWork
            && existingBooking.workerId
            && String(existingBooking.workerId) !== String(req.user.userId)
        ) {
            return res.status(409).json({
                statusCode: 409,
                errorCode: 'ALREADY_CLAIMED',
                message: 'This custom work request has already been accepted by another professional.',
            });
        }
        if (existingBooking.isCustomWork && !existingBooking.workerId && existingBooking.bookingStatus === 'REQUESTED') {
            if (String(existingBooking.customerId) === String(req.user.userId)) {
                return res.status(403).json({ statusCode: 403, errorCode: 'FORBIDDEN', message: 'You cannot accept your own custom work request.' });
            }
            if (existingBooking.paymentStatus !== 'PAID') {
                return res.status(402).json({
                    statusCode: 402,
                    errorCode: 'PAYMENT_REQUIRED_FOR_BOOKING_ACTION',
                    message: 'The customer must complete payment before this custom work can be accepted.',
                });
            }
            const catIds = (workerProfile.serviceCategoryIds || []).map(String);
            if (catIds.length > 0 && !catIds.includes(String(existingBooking.serviceCategoryId))) {
                return res.status(403).json({ statusCode: 403, errorCode: 'CATEGORY_MISMATCH', message: 'This custom work belongs to a different service category.' });
            }
            const claimed = await Booking.findOneAndUpdate(
                { _id: id, isCustomWork: true, workerId: null, bookingStatus: 'REQUESTED', paymentStatus: 'PAID' },
                { $set: { workerId: req.user.userId } },
                { new: true }
            );
            if (!claimed) {
                const current = await Booking.findById(id).select('paymentStatus');
                if (current?.paymentStatus !== 'PAID') {
                    return res.status(402).json({
                        statusCode: 402,
                        errorCode: 'PAYMENT_REQUIRED_FOR_BOOKING_ACTION',
                        message: 'The customer must complete payment before this custom work can be accepted.',
                    });
                }
                return res.status(409).json({ statusCode: 409, errorCode: 'ALREADY_CLAIMED', message: 'This custom work request has already been accepted by another professional.' });
            }
        }
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'ACCEPTED',
            actor: req.user,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        const updatedWithOtp = await Booking.findById(updated._id)
            .select('+startOtpHash +startOtpExpiresAt');
        if (updatedWithOtp && !updatedWithOtp.actualWorkStartedAt && !updatedWithOtp.startOtpHash) {
            const otpResult = await generateOtpForBooking(updatedWithOtp);
            emitToUser(
                updatedWithOtp.customerId.toString(),
                'booking:otp-generated',
                {
                    bookingId: updatedWithOtp._id.toString(),
                    otp: otpResult.otp,
                    expiresAt: otpResult.expiresAt,
                }
            );
        }
        res.status(200).json({ success: true, message: 'Booking accepted.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const rejectBooking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const validated = bookingRejectSchema.parse(req.body);
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'REJECTED',
            actor: req.user,
            reason: validated.reason,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Booking rejected.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const markEnRoute = async (req, res, next) => {
    try {
        const { id } = req.params;
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'KYC_NOT_APPROVED',
                message: 'Your account must be APPROVED with completed KYC to start en route.'
            });
        }
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'WORKER_EN_ROUTE',
            actor: req.user,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Worker is en route.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const startBooking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'KYC_NOT_APPROVED',
                message: 'Your account must be APPROVED with completed KYC to start service.'
            });
        }
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'STARTED',
            actor: req.user,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Service started.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const requestCompletion = async (req, res, next) => {
    try {
        const { id } = req.params;
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'KYC_NOT_APPROVED',
                message: 'Your account must be APPROVED with completed KYC to request completion.'
            });
        }
        const current = await Booking.findById(id);
        if (!current) {
            return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        if (String(current.workerId) !== String(req.user.userId)) {
            return res.status(403).json({ success: false, errorCode: 'BOOKING_WORKER_MISMATCH', message: 'Only the assigned worker can complete this work.' });
        }
        const existingFinalBillingSnapshot = getFinalBillingSnapshot(current);
        if (
            ['COMPLETION_REQUESTED', 'COMPLETED'].includes(current.bookingStatus)
            && current.actualWorkCompletedAt
            && current.finalBillPaise != null
        ) {
            return res.status(200).json({
                success: true,
                duplicate: true,
                booking: toSafeBookingDTO(current),
                finalBillPaise: existingFinalBillingSnapshot?.finalTotalPaise ?? current.finalBillPaise,
                finalBillingSnapshot: existingFinalBillingSnapshot,
            });
        }
        if (
            current.bookingStatus === 'STARTED'
            && current.actualWorkStartedAt == null
        ) {
            const legacyStart = current.startedAt || new Date();
            await Booking.updateOne(
                {
                    _id: id,
                    workerId: req.user.userId,
                    bookingStatus: 'STARTED',
                    actualWorkStartedAt: null,
                    actualWorkCompletedAt: null,
                },
                { $set: { actualWorkStartedAt: legacyStart } }
            );
        }
        const completionNow = new Date();
        const fresh = await Booking.findById(id);
        if (fresh && fresh.bookingStatus === 'STARTED') {
            const billBooking = {
                ...fresh.toObject(),
                actualWorkStartedAt: fresh.actualWorkStartedAt || fresh.startedAt || completionNow,
                actualWorkCompletedAt: completionNow,
            };
            let bill = calculateWorkBill(billBooking, completionNow);
            if (fresh.pricingType === 'HOURLY' && !bill.hourlyRatePaise) {
                const profile = await WorkerProfile.findOne({ userId: fresh.workerId }).select('hourlyRate');
                if (profile?.hourlyRate) {
                    billBooking.pricingSnapshot = {
                        ...(billBooking.pricingSnapshot || {}),
                        hourlyRatePaise: Number(profile.hourlyRate),
                    };
                    bill = calculateWorkBill(billBooking, completionNow);
                }
            }
            const settlement = computeFinalCustomerSettlement(fresh, bill);
            const finalBillingSnapshot = createFinalBillingSnapshot(
                { ...billBooking, currency: fresh.currency },
                bill,
                settlement,
                completionNow,
            );
            await Booking.updateOne(
                {
                    _id: id,
                    workerId: req.user.userId,
                    bookingStatus: 'STARTED',
                    actualWorkCompletedAt: null,
                },
                {
                    $set: {
                        actualWorkStartedAt: billBooking.actualWorkStartedAt,
                        actualWorkCompletedAt: completionNow,
                        activeWorkDurationSeconds: bill.activeDurationSeconds,
                        finalBillPaise: settlement.finalCustomerTotalPaise,
                        finalBillingSnapshot,
                        overtimeBillBreakdown: bill,
                        finalBillStatus: 'PENDING',
                        outstandingBalancePaise: settlement.additionalAmountDuePaise,
                        outstandingPaymentStatus: settlement.outstandingPaymentStatus,
                    },
                }
            );
        }
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'COMPLETION_REQUESTED',
            actor: req.user,
            notes: req.body?.notes || '',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Completion requested. Awaiting customer confirmation.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const choosePostServiceOnlinePayment = async (req, res, next) => {
    try {
        const workerId = req.user?.userId;
        const booking = await Booking.findById(req.params.id);
        if (!booking) return res.status(404).json({ success: false, statusCode: 404, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        if (booking.workerId?.toString() !== workerId) {
            return res.status(403).json({ success: false, statusCode: 403, errorCode: 'BOOKING_WORKER_MISMATCH', message: 'Only the assigned worker can select this payment method.' });
        }
        if (booking.bookingStatus !== 'COMPLETION_REQUESTED' || booking.paymentStatus === 'PAID') {
            return res.status(409).json({ success: false, statusCode: 409, errorCode: 'ONLINE_PAYMENT_NOT_READY', message: 'Online payment is available only after completion is requested and before payment is received.' });
        }
        if (booking.paymentMethod === 'CASH' && booking.paymentMethodSelected) {
            if (booking.paymentStatus === 'PENDING') {
                const now = new Date();
                const updated = await Booking.findOneAndUpdate(
                    { _id: booking._id, bookingStatus: 'COMPLETION_REQUESTED', paymentStatus: 'PENDING', paymentMethod: 'CASH' },
                    { $set: { paymentMethod: 'ONLINE', paymentMethodSelected: true, onlinePaymentSelectedAt: now, onlinePaymentSelectedBy: workerId } },
                    { new: true, runValidators: true },
                );
                if (!updated) return res.status(409).json({ success: false, statusCode: 409, errorCode: 'ONLINE_PAYMENT_ALREADY_SELECTED', message: 'The payment method could not be changed.' });
                await new AuditLog({
                    actor: workerId,
                    action: 'POST_SERVICE_ONLINE_PAYMENT_SELECTED',
                    resourceType: 'Booking',
                    resourceId: updated._id.toString(),
                    beforeSnapshot: { paymentMethod: 'CASH', paymentStatus: 'PENDING' },
                    afterSnapshot: { paymentMethod: 'ONLINE', paymentStatus: 'PENDING' },
                    ipAddress: req.ip,
                    userAgent: req.headers['user-agent'],
                    requestId: req.requestId,
                }).save();
                await new Notification({
                    recipientId: updated.customerId,
                    title: 'Online Payment Available',
                    message: `Please complete the online/UPI payment for booking ${updated.bookingNumber}.`,
                    type: 'INFO',
                    bookingId: updated._id,
                }).save();
                return res.status(200).json({ success: true, booking: toSafeBookingDTO(updated) });
            }
        }
        if (booking.paymentMethod === 'ONLINE' && booking.paymentMethodSelected) {
            return res.status(200).json({ success: true, alreadySelected: true, booking: toSafeBookingDTO(booking) });
        }
        return res.status(409).json({ success: false, statusCode: 409, errorCode: 'INVALID_POST_SERVICE_PAYMENT_STATE', message: 'Online payment cannot be selected for this booking state.' });
    } catch (error) {
        next(error);
    }
};

const hasUnsettledAdditionalCharge = (booking) => {
    const additionalChargePaise = getSettledIncrementalChargePaise(booking);
    const additionalPaidPaise = Number(booking.outstandingBalancePaidPaise || 0);
    return additionalChargePaise != null && additionalChargePaise > additionalPaidPaise;
};

export const collectCashPayment = async (req, res, next) => {
    try {
        const booking = await Booking.findById(req.params.id);
        if (!booking) {
            return res.status(404).json({
                success: false,
                statusCode: 404,
                errorCode: 'BOOKING_NOT_FOUND',
                message: 'Booking not found.',
            });
        }
        if (booking.workerId?.toString() !== req.user?.userId) {
            return res.status(403).json({
                success: false,
                statusCode: 403,
                errorCode: 'FORBIDDEN',
                message: 'Only the assigned worker can collect cash for this booking.',
            });
        }
        if (
            booking.outstandingPaymentStatus === 'PAID'
            && booking.cashCollectedBy?.toString() === req.user.userId
        ) {
            return res.status(200).json({
                success: true,
                alreadyCollected: true,
                booking: toSafeBookingDTO(booking),
            });
        }
        if (
            isInitialPaymentSettled(booking.paymentStatus) &&
            Number(booking.outstandingBalancePaise || 0) > 0 &&
            hasUnsettledAdditionalCharge(booking) &&
            booking.outstandingPaymentStatus === 'PENDING' &&
            booking.finalBillStatus === 'CONFIRMED'
        ) {
            if (!booking.cashConfirmedBy) {
                return res.status(409).json({
                    success: false,
                    statusCode: 409,
                    errorCode: 'CUSTOMER_CASH_CONFIRMATION_REQUIRED',
                    message: 'Customer must confirm handing over the additional cash before worker collection.',
                });
            }
            const now = new Date();
            const settled = await Booking.findOneAndUpdate(
                {
                    _id: booking._id,
                    workerId: req.user.userId,
                    paymentStatus: { $in: ['PAID', 'CAPTURED'] },
                    outstandingBalancePaise: { $gt: 0 },
                    finalBillPaise: { $gt: booking.totalAmount },
                    outstandingPaymentStatus: 'PENDING',
                    finalBillStatus: 'CONFIRMED',
                    cashConfirmedBy: { $ne: null },
                },
                {
                    $set: {
                        outstandingBalancePaise: 0,
                        outstandingPaymentStatus: 'PAID',
                        cashCollectedAt: now,
                        cashCollectedBy: req.user.userId,
                        bookingStatus: 'COMPLETED',
                        completedAt: booking.completedAt || now,
                    },
                },
                { new: true, runValidators: true }
            );
            if (!settled) {
                const current = await Booking.findById(booking._id);
                if (current?.outstandingPaymentStatus === 'PAID' && current.cashCollectedBy?.toString() === req.user.userId) {
                    return res.status(200).json({ success: true, alreadyCollected: true, booking: toSafeBookingDTO(current) });
                }
                return res.status(409).json({
                    success: false,
                    statusCode: 409,
                    errorCode: 'CASH_COLLECTION_ALREADY_PROCESSED',
                    message: 'Cash collection could not be recorded for this booking state.',
                });
            }
            return res.status(200).json({ success: true, booking: toSafeBookingDTO(settled) });
        }
        return res.status(409).json({
            success: false,
            statusCode: 409,
            errorCode: 'CUSTOMER_CASH_CONFIRMATION_REQUIRED',
            message: 'Pay After Service cash must be confirmed by the customer after handing the cash to the assigned worker.',
        });
    } catch (error) {
        return next(error);
    }
};

export const confirmCashPayment = async (req, res, next) => {
    try {
        const customerId = req.user?.userId;
        const bookingId = req.params.id;
        const booking = await Booking.findById(bookingId);
        if (!booking) {
            return res.status(404).json({
                success: false,
                statusCode: 404,
                errorCode: 'BOOKING_NOT_FOUND',
                message: 'Booking not found.',
            });
        }
        if (booking.customerId?.toString() !== customerId) {
            return res.status(403).json({
                success: false,
                statusCode: 403,
                errorCode: 'BOOKING_CUSTOMER_MISMATCH',
                message: 'Only the booking customer can confirm cash payment.',
            });
        }
        if (isInitialPaymentSettled(booking.paymentStatus) && booking.cashConfirmedBy?.toString() === customerId) {
            return res.status(200).json({
                success: true,
                alreadyCollected: true,
                booking: toSafeBookingDTO(booking),
            });
        }
        const isOutstandingCash = Boolean(
            isInitialPaymentSettled(booking.paymentStatus) &&
            Number(booking.outstandingBalancePaise || 0) > 0 &&
            hasUnsettledAdditionalCharge(booking) &&
            booking.outstandingPaymentStatus === 'PENDING' &&
            booking.finalBillStatus === 'CONFIRMED'
        );
        if (!isOutstandingCash && booking.bookingStatus !== 'COMPLETION_REQUESTED') {
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'CASH_CONFIRMATION_NOT_READY',
                message: 'Cash can be confirmed only after the worker requests service completion.',
            });
        }
        if (!isOutstandingCash && booking.paymentMethod === 'ONLINE') {
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'CASH_CONFIRMATION_NOT_APPLICABLE',
                message: 'This booking is selected for online/UPI payment.',
            });
        }

        const now = new Date();
        const updatedBooking = isOutstandingCash
            ? await Booking.findOneAndUpdate(
                {
                    _id: booking._id,
                    customerId,
                    paymentStatus: { $in: ['PAID', 'CAPTURED'] },
                    outstandingBalancePaise: { $gt: 0 },
                    finalBillPaise: { $gt: booking.totalAmount },
                    outstandingPaymentStatus: 'PENDING',
                    finalBillStatus: 'CONFIRMED',
                },
                {
                    $set: {
                        cashConfirmedAt: now,
                        cashConfirmedBy: customerId,
                    },
                },
                { new: true, runValidators: true }
            )
            : await Booking.findOneAndUpdate(
                {
                    _id: booking._id,
                    customerId,
                    paymentStatus: 'PENDING',
                    bookingStatus: 'COMPLETION_REQUESTED',
                },
                {
                    $set: {
                        paymentStatus: 'PAID',
                        paymentMethod: 'CASH',
                        paymentMethodSelected: true,
                        cashCollectedAt: now,
                        cashCollectedBy: booking.workerId,
                        cashConfirmedAt: now,
                        cashConfirmedBy: customerId,
                    },
                },
                { new: true, runValidators: true }
            );
        if (!updatedBooking) {
            const currentBooking = await Booking.findById(booking._id);
            if (
                isInitialPaymentSettled(currentBooking?.paymentStatus) &&
                currentBooking.cashConfirmedBy?.toString() === customerId &&
                (!isOutstandingCash || currentBooking.outstandingPaymentStatus === 'PAID')
            ) {
                return res.status(200).json({
                    success: true,
                    alreadyCollected: true,
                    booking: toSafeBookingDTO(currentBooking),
                });
            }
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'CASH_COLLECTION_ALREADY_PROCESSED',
                message: 'Cash collection could not be recorded for this booking state.',
            });
        }

        await new AuditLog({
            actor: customerId,
            action: 'CASH_PAYMENT_CONFIRMED',
            resourceType: 'Booking',
            resourceId: updatedBooking._id.toString(),
            beforeSnapshot: { paymentStatus: 'PENDING' },
            afterSnapshot: { paymentStatus: 'PAID', paymentMethod: 'CASH', confirmedBy: customerId, confirmedAt: now },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId,
        }).save();
        await new Notification({
            recipientId: updatedBooking.customerId,
            title: 'Cash Payment Recorded',
            message: `Cash payment for booking ${updatedBooking.bookingNumber} was confirmed.`,
            type: 'SUCCESS',
            bookingId: updatedBooking._id,
        }).save();

        const dto = toSafeBookingDTO(updatedBooking);
        emitToUser(updatedBooking.customerId.toString(), 'booking:updated', dto);
        if (updatedBooking.workerId) emitToUser(updatedBooking.workerId.toString(), 'booking:updated', dto);
        return res.status(200).json({ success: true, booking: dto });
    } catch (error) {
        next(error);
    }
};

export const confirmCompletion = async (req, res, next) => {
    try {
        const { id } = req.params;
        const existing = await Booking.findById(id);
        if (!existing) {
            return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        if (String(existing.customerId) !== String(req.user.userId)) {
            return res.status(403).json({ success: false, errorCode: 'CUSTOMER_ACTION_ONLY', message: 'Only the booking customer can confirm the final bill.' });
        }
        const hasNoAdditionalCharge = getSettledIncrementalChargePaise(existing) === 0;

        if (hasNoAdditionalCharge) {
            await Booking.updateOne(
                { _id: id, customerId: req.user.userId },
                {
                    $set: {
                        finalBillStatus: 'CONFIRMED',
                        outstandingBalancePaise: 0,
                        outstandingPaymentStatus: 'NOT_REQUIRED',
                    },
                }
            );
        }

        const hasPendingOutstanding = !hasNoAdditionalCharge
            && Number(existing.outstandingBalancePaise || 0) > 0
            && existing.outstandingPaymentStatus === 'PENDING';

        if (hasPendingOutstanding) {
            const approvedBooking = await Booking.findOneAndUpdate(
                { _id: id, customerId: req.user.userId },
                { $set: { finalBillStatus: 'CONFIRMED' } },
                { new: true }
            );
            return res.status(200).json({
                success: true,
                message: 'Final bill approved. Complete the remaining payment to close the booking.',
                booking: toSafeBookingDTO(approvedBooking),
            });
        }

        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'COMPLETED',
            actor: req.user,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        await Booking.updateOne(
            { _id: id, customerId: req.user.userId },
            { $set: { finalBillStatus: 'CONFIRMED' } }
        );
        res.status(200).json({ success: true, message: 'Job completion confirmed.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const cancelBooking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const validated = bookingCancelSchema.parse(req.body);
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'CANCELLED',
            actor: req.user,
            reason: validated.reason,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Booking cancelled.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const disputeBooking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const validated = bookingDisputeSchema.parse(req.body);
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: 'DISPUTED',
            actor: req.user,
            reason: validated.reason,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        await Booking.updateOne(
            { _id: id, customerId: req.user.userId },
            { $set: { finalBillStatus: 'DISPUTED' } }
        );
        res.status(200).json({ success: true, message: 'Dispute raised.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const overrideBookingStatus = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        res.status(403).json({ success: false, message: 'Forbidden' });
        return;
    }
    try {
        const { id } = req.params;
        const validated = bookingOverrideSchema.parse(req.body);
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: validated.status,
            actor: req.user,
            reason: validated.reason,
            isOverride: true,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, message: 'Admin override applied.', booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'TRANSITION_ERROR', message: error.message });
            return;
        }
        next(error);
    }
};

export const updateBookingStatus = async (req, res, next) => {
    const { id } = req.params;
    const { status, reason } = req.body;
    try {
        const updated = await BookingStatusTransitionService.transition({
            bookingId: id,
            targetStatus: status,
            actor: req.user,
            reason,
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
        });
        res.status(200).json({ success: true, booking: toSafeBookingDTO(updated) });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({ success: false, statusCode: error.statusCode, errorCode: error.errorCode || 'INVALID_TRANSITION', message: error.message });
            return;
        }
        next(error);
    }
};

/**
 * Get Booking Tracking Data
 * GET /api/v1/bookings/:id/tracking
 */
export const getBookingTracking = async (req, res, next) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, statusCode: 401, message: 'Authentication required' });
        }

        const booking = await Booking.findById(id)
            .populate('customerId', 'name phone email profileImage')
            .populate('workerId', 'name phone email profileImage')
            .populate('serviceCategoryId', 'name icon description');

        if (!booking) {
            return res.status(404).json({ success: false, statusCode: 404, message: 'Booking not found.' });
        }

        const customerIdStr = booking.customerId?._id?.toString() || booking.customerId?.toString();
        const workerIdStr = booking.workerId?._id?.toString() || booking.workerId?.toString();
        const userIdStr = user.id || user._id || user.userId;

        const isCustomer = userIdStr === customerIdStr;
        const isWorker = userIdStr === workerIdStr;
        const isAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
        const isCompany = user.role === 'COMPANY';

        if (!isCustomer && !isWorker && !isAdmin && !isCompany) {
            return res.status(403).json({ success: false, statusCode: 403, message: 'Access denied to this booking tracking.' });
        }

        const trackingEnabled = isBookingTrackingEligible(booking);
        let latestLocation = null;
        if (trackingEnabled) {
            const latestLocationDoc = await BookingLocation.findOne({ bookingId: booking._id }).sort({ createdAt: -1 });
            if (latestLocationDoc) {
                latestLocation = {
                    latitude: latestLocationDoc.latitude,
                    longitude: latestLocationDoc.longitude,
                    heading: latestLocationDoc.heading,
                    speed: latestLocationDoc.speed,
                    accuracy: latestLocationDoc.accuracy,
                    timestamp: latestLocationDoc.timestamp || latestLocationDoc.createdAt,
                };
            } else {
                const workerProf = await WorkerProfile.findOne({ userId: booking.workerId?._id || booking.workerId });
                if (workerProf && workerProf.location?.coordinates?.length === 2) {
                    latestLocation = {
                        longitude: workerProf.location.coordinates[0],
                        latitude: workerProf.location.coordinates[1],
                        heading: 0,
                        speed: 0,
                        accuracy: 10,
                        timestamp: workerProf.updatedAt || new Date(),
                    };
                }
            }
        }

        return res.status(200).json({
            success: true,
            booking: toSafeBookingDTO(booking),
            serviceAddress: booking.serviceAddress,
            addressSnapshot: booking.addressSnapshot,
            latestLocation,
            trackingEnabled,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * Update Worker GPS Location
 * POST /api/v1/bookings/:id/location
 */
export const updateWorkerLocation = async (req, res, next) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, statusCode: 401, message: 'Authentication required' });
        }

        const booking = await Booking.findById(id);
        if (!booking) {
            return res.status(404).json({ success: false, statusCode: 404, message: 'Booking not found.' });
        }

        const workerIdStr = booking.workerId?._id?.toString() || booking.workerId?.toString();
        const userIdStr = user.id || user._id || user.userId;

        if (userIdStr !== workerIdStr && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, statusCode: 403, message: 'Only the assigned worker can update location.' });
        }

        if (!isBookingTrackingEligible(booking)) {
            return res.status(400).json({
                success: false,
                statusCode: 400,
                message: `Location updates are not accepted for bookings with status '${getCanonicalBookingStatus(booking)}'.`,
            });
        }

        const { latitude, longitude, heading = 0, speed = 0, accuracy = 0 } = req.body;
        if (
            typeof latitude !== 'number' ||
            typeof longitude !== 'number' ||
            isNaN(latitude) ||
            isNaN(longitude) ||
            latitude < -90 ||
            latitude > 90 ||
            longitude < -180 ||
            longitude > 180
        ) {
            return res.status(400).json({ success: false, statusCode: 400, message: 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.' });
        }

        const locationPing = await BookingLocation.create({
            bookingId: booking._id,
            workerId: booking.workerId,
            latitude,
            longitude,
            heading,
            speed,
            accuracy,
            timestamp: new Date(),
        });

        // Also update WorkerProfile location for discovery
        await WorkerProfile.findOneAndUpdate(
            { userId: booking.workerId },
            {
                location: {
                    type: 'Point',
                    coordinates: [longitude, latitude],
                },
            }
        );

        // Emit Socket.IO event to booking tracking room
        try {
            const io = getIO();
            const payload = {
                bookingId: booking._id.toString(),
                workerId: booking.workerId?._id?.toString() || booking.workerId?.toString() || '',
                latitude,
                longitude,
                heading,
                speed,
                accuracy,
                timestamp: locationPing.timestamp,
            };
            io.to(`tracking:${booking._id.toString()}`).emit('location:updated', payload);
            io.to(`conversation:${booking._id.toString()}`).emit('location:updated', payload);
        } catch (socketErr) {
            // Non-blocking socket broadcast error
        }

        return res.status(200).json({
            success: true,
            location: {
                latitude,
                longitude,
                heading,
                speed,
                accuracy,
                timestamp: locationPing.timestamp,
            },
        });
    } catch (err) {
        next(err);
    }
};

/**
 * Get Current Worker GPS Location Ping
 * GET /api/v1/bookings/:id/location
 */
export const getWorkerLocation = async (req, res, next) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, statusCode: 401, message: 'Authentication required' });
        }

        const booking = await Booking.findById(id);
        if (!booking) {
            return res.status(404).json({ success: false, statusCode: 404, message: 'Booking not found.' });
        }

        const customerIdStr = booking.customerId?._id?.toString() || booking.customerId?.toString();
        const workerIdStr = booking.workerId?._id?.toString() || booking.workerId?.toString();
        const userIdStr = user.id || user._id || user.userId;

        const isCustomer = userIdStr === customerIdStr;
        const isWorker = userIdStr === workerIdStr;
        const isAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
        const isCompany = user.role === 'COMPANY';

        if (!isCustomer && !isWorker && !isAdmin && !isCompany) {
            return res.status(403).json({ success: false, statusCode: 403, message: 'Access denied.' });
        }

        if (!isBookingTrackingEligible(booking)) {
            return res.status(200).json({
                success: true,
                location: null,
                message: 'Live tracking is unavailable for this booking status.',
            });
        }

        const latestLocationDoc = await BookingLocation.findOne({ bookingId: booking._id }).sort({ createdAt: -1 });
        if (latestLocationDoc) {
            return res.status(200).json({
                success: true,
                location: {
                    latitude: latestLocationDoc.latitude,
                    longitude: latestLocationDoc.longitude,
                    heading: latestLocationDoc.heading,
                    speed: latestLocationDoc.speed,
                    accuracy: latestLocationDoc.accuracy,
                    timestamp: latestLocationDoc.timestamp,
                },
            });
        }

        const workerProf = await WorkerProfile.findOne({ userId: booking.workerId });
        if (workerProf && workerProf.location?.coordinates?.length === 2) {
            return res.status(200).json({
                success: true,
                location: {
                    longitude: workerProf.location.coordinates[0],
                    latitude: workerProf.location.coordinates[1],
                    heading: 0,
                    speed: 0,
                    accuracy: 10,
                    timestamp: workerProf.updatedAt,
                },
            });
        }

        return res.status(200).json({
            success: true,
            location: null,
            message: 'No location ping recorded yet.',
        });
    } catch (err) {
        next(err);
    }
};

export const devSimulateWorkTimer = async (req, res, next) => {
    try {
        if (process.env.NODE_ENV === 'production') {
            return res.status(403).json({
                success: false,
                errorCode: 'DEV_ONLY_FEATURE',
                message: 'Timer simulation is disabled in production.',
            });
        }
        const { id } = req.params;
        const { addMinutes = 30, reset = false } = req.body || {};
        const booking = await Booking.findById(id);
        if (!booking) {
            return res.status(404).json({ success: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
        }
        if (String(booking.workerId) !== String(req.user?.userId)) {
            return res.status(403).json({ success: false, errorCode: 'FORBIDDEN', message: 'Only the assigned worker can simulate the timer.' });
        }
        if (!booking.actualWorkStartedAt || booking.actualWorkCompletedAt) {
            return res.status(409).json({ success: false, errorCode: 'TIMER_NOT_ACTIVE', message: 'Work timer is not currently active.' });
        }
        const update = reset
            ? { $set: { devSimulatedElapsedSeconds: 0 } }
            : { $inc: { devSimulatedElapsedSeconds: Math.max(0, Number(addMinutes) || 0) * 60 } };
        const updated = await Booking.findByIdAndUpdate(id, update, { new: true });
        const bill = calculateWorkBill(updated, new Date());
        return res.status(200).json({
            success: true,
            devSimulatedElapsedSeconds: updated.devSimulatedElapsedSeconds || 0,
            bill,
        });
    } catch (err) {
        next(err);
    }
};


