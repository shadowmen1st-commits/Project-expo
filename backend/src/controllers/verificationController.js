import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import WorkerProfile from '../models/WorkerProfile.js';
import VerificationDocument from '../models/VerificationDocument.js';
import VerificationSubmission from '../models/VerificationSubmission.js';
import VerificationReviewEvent from '../models/VerificationReviewEvent.js';
import User from '../models/User.js';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import { validateFileBuffer } from '../utils/fileValidator.js';
import { encryptText, maskDocumentNumber } from '../utils/crypto.js';
import { getKycCalendarDate, validateKycDocumentDateFields } from '../utils/validation.js';
import { getWorkerVerificationStages } from '../utils/workerVerificationStages.js';

import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const safeOriginalFileName = (fileName) => path.basename(fileName || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);

// Setup private storage directory
const uploadRoot = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
const STORAGE_DIR = path.join(uploadRoot, 'verification');
try {
    if (!fs.existsSync(STORAGE_DIR)) {
        fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
} catch (err) {
    console.error('Warning: Failed creating verification storage directory:', err.message);
}

// Age calculator helper
const calculateAge = (dob) => {
    const dobDate = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - dobDate.getFullYear();
    const m = today.getMonth() - dobDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dobDate.getDate())) {
        age--;
    }
    return age;
};

const validateDocumentNumber = (documentType, value) => {
    if (documentType === 'AADHAAR') return /^\d{12}$/.test(value);
    if (documentType === 'PAN') return /^[A-Z]{5}\d{4}[A-Z]$/.test(value.toUpperCase());
    if (documentType === 'DRIVING_LICENSE') return /^[A-Z0-9 -]{6,30}$/i.test(value);
    return value.length <= 100;
};

// Dynamic conditional document requirements based on category slug
const getRequiredDocsForCategory = async (categoryId) => {
    const docs = ['AADHAAR', 'PAN'];
    if (!categoryId) return docs;
    
    const category = await ServiceCategory.findById(categoryId);
    if (!category) return docs;

    const slug = category.slug || category.name.toLowerCase();
    if (slug.includes('driver')) {
        docs.push('DRIVING_LICENSE');
    }
    return docs;
};

// Compute profile progress percentage
const calculateProgress = (profile, docsCount, requiredDocsCount) => {
    let fields = 0;
    let filled = 0;

    // Personal details fields
    const personalFields = ['fullName', 'dateOfBirth', 'phone', 'address', 'city', 'state', 'postalCode', 'profilePhotoId'];
    personalFields.forEach(f => {
        fields++;
        if (profile[f]) filled++;
    });

    // Professional details fields
    const professionalFields = ['bio', 'yearsOfExperience', 'primaryServiceCategoryId', 'hourlyRate', 'dailyRate', 'serviceRadiusKm'];
    professionalFields.forEach(f => {
        fields++;
        if (profile[f] !== undefined && profile[f] !== null && profile[f] !== '') filled++;
    });

    // Document checklist
    fields += requiredDocsCount;
    filled += Math.min(docsCount, requiredDocsCount);

    return Math.round((filled / fields) * 100);
};

const toSafeVerificationDocumentDTO = (d, historicalVersionCount = 0) => ({
    id: String(d._id),
    documentType: d.documentType,
    documentNumberLast4: d.documentNumberLast4,
    verificationStatus: d.verificationStatus,
    reviewReasonCode: d.reviewReasonCode,
    reviewComment: d.reviewComment,
    uploadedAt: d.uploadedAt,
    scanStatus: d.scanStatus,
    expiryDate: d.expiryDate,
    issueDate: d.issueDate,
    hasFront: Boolean(d.frontFileId),
    hasBack: Boolean(d.backFileId),
    vehicleCategories: Array.isArray(d.metadata?.vehicleCategories) ? d.metadata.vehicleCategories : [],
    fileMimeType: d.fileMimeType,
    backFileMimeType: d.backFileMimeType,
    frontFileName: d.metadata?.frontFileName,
    backFileName: d.metadata?.backFileName,
    version: d.version || 1,
    historicalVersionCount,
});

export const getVerificationStatus = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            profile = new WorkerProfile({ userId: workerId, verificationStatus: 'INCOMPLETE_PROFILE', superAdminVerificationStatus: 'PENDING', isPubliclyVisible: false, verificationBadge: false });
            await profile.save();
        }

        const requiredDocs = await getRequiredDocsForCategory(profile.primaryServiceCategoryId);
        const docs = await VerificationDocument.find({ workerId, isCurrent: true });
        const historyCounts = await VerificationDocument.aggregate([
            { $match: { workerId: new mongoose.Types.ObjectId(workerId), isCurrent: false } },
            { $group: { _id: '$documentType', count: { $sum: 1 } } }
        ]);
        const historyByType = new Map(historyCounts.map(item => [item._id, item.count]));

        // Count approved/active required docs
        const currentUploadedTypes = docs.map(d => d.documentType);
        const missingDocs = requiredDocs.filter(type => !currentUploadedTypes.includes(type));

        const progressPercent = calculateProgress(profile, docs.length, requiredDocs.length);
        profile.onboardingProgressPercent = progressPercent;
        await profile.save();

        const submissions = await VerificationSubmission.find({ workerId }).sort({ version: -1 });

        // Auto-heal orphaned pending status if no actual verification submission was ever filed
        if (['PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW'].includes(profile.verificationStatus) && submissions.length === 0) {
            profile.verificationStatus = 'NOT_SUBMITTED';
            await profile.save();
        }

        // Safe DTO summary of documents
        const safeDocs = docs.map(d => toSafeVerificationDocumentDTO(d, historyByType.get(d.documentType) || 0));
        const verificationStages = getWorkerVerificationStages(profile);

        res.status(200).json({
            success: true,
            data: {
                profile: {
                    fullName: profile.fullName,
                    dateOfBirth: profile.dateOfBirth,
                    phone: profile.phone,
                    alternatePhone: profile.alternatePhone,
                    address: profile.address,
                    city: profile.city,
                    state: profile.state,
                    postalCode: profile.postalCode,
                    country: profile.country,
                    profilePhotoId: profile.profilePhotoId,
                    bio: profile.bio,
                    yearsOfExperience: profile.yearsOfExperience,
                    primaryServiceCategoryId: profile.primaryServiceCategoryId,
                    serviceCategoryIds: profile.serviceCategoryIds,
                    serviceSubcategoryIds: profile.serviceSubcategoryIds,
                    skills: profile.skills,
                    languages: profile.languages,
                    hourlyRate: profile.hourlyRate,
                    dailyRate: profile.dailyRate,
                    serviceRadiusKm: profile.serviceRadiusKm,
                    availability: profile.availability,
                    averageRating: profile.averageRating,
                    ratingCount: profile.ratingCount,
                    driverType: profile.driverType,
                    companyId: profile.companyId,
                    isOnline: profile.isOnline,
                    verificationStatus: profile.verificationStatus,
                    kycStatus: profile.verificationStatus,
                    isKycVerified: profile.verificationStatus === 'APPROVED',
                    ...verificationStages,
                    verificationBadge: profile.verificationBadge || false,
                    onboardingProgressPercent: profile.onboardingProgressPercent,
                    rejectionReason: profile.rejectionReason,
                    suspensionReason: profile.suspensionReason
                },
                requiredFields: [
                    'fullName', 'dateOfBirth', 'phone', 'address', 'city', 'state', 
                    'postalCode', 'profilePhotoId', 'bio', 'yearsOfExperience', 
                    'primaryServiceCategoryId', 'hourlyRate', 'dailyRate', 'serviceRadiusKm'
                ],
                requiredDocumentTypes: requiredDocs,
                missingDocumentTypes: missingDocs,
                uploadedDocuments: safeDocs,
                submissionHistory: submissions.map(s => ({
                    submissionId: s._id,
                    version: s.version,
                    status: s.status,
                    submittedAt: s.submittedAt,
                    finalReasonCode: s.finalReasonCode,
                    finalComment: s.finalComment
                }))
            }
        });
    } catch (error) {
        next(error);
    }
};

export const saveProfileDraft = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const { fullName, dateOfBirth, gender, phone, alternatePhone, address, city, state, postalCode, country, profilePhotoId } = req.body;

        if (dateOfBirth && Number.isNaN(new Date(dateOfBirth).getTime())) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_DATE_OF_BIRTH', message: 'Enter a valid date of birth.' });
        }
        if (dateOfBirth && calculateAge(dateOfBirth) < 18) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'AGE_REQUIREMENT_NOT_MET',
                message: 'Worker must be at least 18 years old.'
            });
        }
        if (fullName !== undefined && String(fullName).trim() && String(fullName).trim().length < 2) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_NAME', message: 'Enter a valid full name.' });
        }
        if (phone !== undefined && phone !== '' && !/^[+\d\s()-]{10,18}$/.test(String(phone))) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_PHONE', message: 'Enter a valid phone number.' });
        }
        if (postalCode !== undefined && postalCode !== '' && !/^\d{6}$/.test(String(postalCode))) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_POSTAL_CODE', message: 'Enter a valid 6-digit PIN code.' });
        }

        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            profile = new WorkerProfile({ userId: workerId });
        }

        if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Profile is locked for review. Cannot modify draft.'
            });
        }

        profile.fullName = fullName;
        profile.dateOfBirth = dateOfBirth || undefined;
        profile.gender = gender;
        profile.phone = phone;
        profile.alternatePhone = alternatePhone;
        profile.address = address;
        profile.city = city;
        profile.state = state;
        profile.postalCode = postalCode;
        if (country) profile.country = country;
        if (profilePhotoId) profile.profilePhotoId = profilePhotoId;

        if (profile.verificationStatus === 'INCOMPLETE_PROFILE') {
            profile.verificationStatus = 'DRAFT';
        }

        await profile.save();

        res.status(200).json({ success: true, message: 'Profile draft saved successfully.', data: profile });
    } catch (error) {
        next(error);
    }
};

export const saveProfessionalDetailsDraft = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const { primaryServiceCategoryId, serviceCategoryIds, serviceSubcategoryIds, skills, languages, hourlyRate, dailyRate, serviceRadiusKm, bio, yearsOfExperience, availability } = req.body;

        if (serviceCategoryIds !== undefined && (!Array.isArray(serviceCategoryIds) || serviceCategoryIds.some(id => !mongoose.Types.ObjectId.isValid(id)))) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'SERVICE_NOT_ALLOWED',
                message: 'Selected service categories must use valid category IDs.'
            });
        }
        if (primaryServiceCategoryId && !mongoose.Types.ObjectId.isValid(primaryServiceCategoryId)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'SERVICE_NOT_ALLOWED',
                message: 'Selected service category is invalid or inactive.'
            });
        }
        if (serviceSubcategoryIds !== undefined && (
            !Array.isArray(serviceSubcategoryIds) ||
            serviceSubcategoryIds.some(id => !mongoose.Types.ObjectId.isValid(id))
        )) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'SERVICE_SUBCATEGORY_NOT_ALLOWED',
                message: 'Selected services must use valid subcategory IDs.',
            });
        }
        const requestedCategoryIds = serviceCategoryIds === undefined && !primaryServiceCategoryId
            ? undefined
            : [...new Set([
                ...(serviceCategoryIds || []),
                ...(primaryServiceCategoryId ? [primaryServiceCategoryId] : []),
            ].map(String))];
        if (requestedCategoryIds) {
            const activeCategoryCount = await ServiceCategory.countDocuments({
                _id: { $in: requestedCategoryIds },
                status: 'ACTIVE',
                isActive: { $ne: false },
                deletedAt: null,
            });
            if (activeCategoryCount !== requestedCategoryIds.length) {
                return res.status(400).json({
                    statusCode: 400,
                    errorCode: 'SERVICE_NOT_ALLOWED',
                    message: 'Select only existing active service categories.'
                });
            }
        }

        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            profile = new WorkerProfile({ userId: workerId });
        }

        if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Profile is locked for review. Cannot modify draft.'
            });
        }

        const requestedSubcategoryIds = serviceSubcategoryIds === undefined
            ? undefined
            : [...new Set(serviceSubcategoryIds.map(String))];
        if (requestedSubcategoryIds?.length) {
            const selectedCategoryIds = requestedCategoryIds || (profile.serviceCategoryIds || []).map(String);
            const activeSubcategoryCount = await ServiceSubcategory.countDocuments({
                _id: { $in: requestedSubcategoryIds },
                categoryId: { $in: selectedCategoryIds },
                status: 'ACTIVE',
                isActive: true,
                deletedAt: null,
            });
            if (activeSubcategoryCount !== requestedSubcategoryIds.length) {
                return res.status(400).json({
                    statusCode: 400,
                    errorCode: 'SERVICE_SUBCATEGORY_NOT_ALLOWED',
                    message: 'Select only active subcategories under your selected service categories.',
                });
            }
        }

        if (hourlyRate !== undefined && (!Number.isFinite(Number(hourlyRate)) || Number(hourlyRate) < 0)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_HOURLY_RATE', message: 'Hourly rate must be a non-negative number.' });
        }
        if (dailyRate !== undefined && (!Number.isFinite(Number(dailyRate)) || Number(dailyRate) < 0)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_DAILY_RATE', message: 'Daily rate must be a non-negative number.' });
        }
        if (yearsOfExperience !== undefined && (!Number.isFinite(Number(yearsOfExperience)) || Number(yearsOfExperience) < 0 || Number(yearsOfExperience) > 80)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_EXPERIENCE', message: 'Experience must be between 0 and 80 years.' });
        }
        if (serviceRadiusKm !== undefined && (!Number.isFinite(Number(serviceRadiusKm)) || Number(serviceRadiusKm) < 1 || Number(serviceRadiusKm) > 200)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_SERVICE_RADIUS', message: 'Service area must be between 1 and 200 km.' });
        }
        if (skills !== undefined && (!Array.isArray(skills) || skills.length > 30 || skills.some(skill => typeof skill !== 'string' || skill.trim().length > 60))) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_SKILLS', message: 'Provide up to 30 skills, each 60 characters or fewer.' });
        }
        if (languages !== undefined && (!Array.isArray(languages) || languages.length > 20 || languages.some(language => typeof language !== 'string' || language.trim().length > 40))) {
            return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_LANGUAGES', message: 'Provide up to 20 languages, each 40 characters or fewer.' });
        }
        if (availability !== undefined) {
            const validAvailability = Array.isArray(availability) && availability.length === 7 && availability.every((slot, index) =>
                Number(slot.day) === index &&
                typeof slot.isWorking === 'boolean' &&
                /^([01]\d|2[0-3]):[0-5]\d$/.test(slot.start) &&
                /^([01]\d|2[0-3]):[0-5]\d$/.test(slot.end) &&
                (!slot.isWorking || slot.start < slot.end)
            );
            if (!validAvailability) {
                return res.status(400).json({ statusCode: 400, errorCode: 'INVALID_AVAILABILITY', message: 'Provide valid working hours for all seven days.' });
            }
        }

        if (requestedCategoryIds) {
            profile.serviceCategoryIds = requestedCategoryIds;
            profile.primaryServiceCategoryId = primaryServiceCategoryId
                || (requestedCategoryIds.includes(String(profile.primaryServiceCategoryId))
                    ? profile.primaryServiceCategoryId
                    : requestedCategoryIds[0]);
            if (requestedSubcategoryIds === undefined && profile.serviceSubcategoryIds?.length) {
                const retainedSubcategories = await ServiceSubcategory.find({
                    _id: { $in: profile.serviceSubcategoryIds },
                    categoryId: { $in: requestedCategoryIds },
                    status: 'ACTIVE',
                    isActive: true,
                    deletedAt: null,
                }).select('_id');
                profile.serviceSubcategoryIds = retainedSubcategories.map(item => item._id);
            }
        }
        if (requestedSubcategoryIds !== undefined) profile.serviceSubcategoryIds = requestedSubcategoryIds;
        if (skills !== undefined) profile.skills = skills;
        if (languages !== undefined) profile.languages = languages;
        if (hourlyRate !== undefined) profile.hourlyRate = hourlyRate;
        if (dailyRate !== undefined) profile.dailyRate = dailyRate;
        if (serviceRadiusKm !== undefined) {
            profile.serviceRadiusKm = serviceRadiusKm;
            profile.workRadiusKm = serviceRadiusKm;
        }
        if (bio !== undefined) profile.bio = bio;
        if (yearsOfExperience !== undefined) profile.yearsOfExperience = yearsOfExperience;
        if (availability !== undefined) profile.availability = availability;

        if (profile.verificationStatus === 'INCOMPLETE_PROFILE') {
            profile.verificationStatus = 'DRAFT';
        }

        await profile.save();

        res.status(200).json({ success: true, message: 'Professional details draft saved successfully.', data: profile });
    } catch (error) {
        next(error);
    }
};

export const uploadDocument = async (req, res, next) => {
    let createdFileId;
    let session;
    try {
        const workerId = req.user.userId;
        const canonicalType = req.body.documentType === 'DRIVING_LICENCE' ? 'DRIVING_LICENSE' : req.body.documentType;
        const { documentNumber, expiryDate, issueDate, issuingAuthority, vehicleCategories } = req.body;
        const operationId = String(req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || req.body.clientOperationId || '').trim() || undefined;
        const replacementId = req.params.documentId;

        if (!req.file) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_REQUIRED',
                message: 'No file uploaded.'
            });
        }

        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Upload locked. Verification is currently under review.'
            });
        }

        // Validate File Buffer
        try {
            validateFileBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
        } catch (fErr) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: fErr.message,
                message: 'File security or type check failed.'
            });
        }

        if (!canonicalType || !['AADHAAR', 'PAN', 'DRIVING_LICENSE', 'ADDRESS_PROOF', 'POLICE_VERIFICATION', 'EXPERIENCE_CERTIFICATE', 'OTHER'].includes(canonicalType)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_TYPE_INVALID', message: 'Choose a supported document type.' });
        }
        const docNumStr = String(documentNumber || '').trim();
        if (['AADHAAR', 'PAN', 'DRIVING_LICENSE'].includes(canonicalType) && !docNumStr) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_METADATA_REQUIRED', message: 'A document number is required.' });
        }
        if (canonicalType === 'POLICE_VERIFICATION' && (!docNumStr || !issueDate)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_METADATA_REQUIRED', message: 'A police reference number and issue date are required.' });
        }
        if (docNumStr && !validateDocumentNumber(canonicalType, docNumStr)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_NUMBER_INVALID', message: 'Document number format is invalid.' });
        }
        if (docNumStr.length > 100) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_NUMBER_INVALID', message: 'Document number is too long.' });
        }
        const dateError = validateKycDocumentDateFields({ issueDate, expiryDate });
        if (dateError) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_DATE_INVALID', message: dateError });
        }

        const operationHash = crypto.createHash('sha256')
            .update(req.file.buffer)
            .update(JSON.stringify({ documentType: canonicalType, documentNumber: docNumStr, expiryDate: expiryDate || '', issueDate: issueDate || '', issuingAuthority: issuingAuthority || '', replacementId: replacementId || '' }))
            .digest('hex');
        if (operationId) {
            const prior = await VerificationDocument.findOne({ workerId, operationId });
            if (prior) {
                if (prior.operationHash !== operationHash) {
                    return res.status(409).json({ statusCode: 409, errorCode: 'IDEMPOTENCY_CONFLICT', message: 'This operation key was already used with different content.' });
                }
                return res.status(200).json({ success: true, idempotent: true, message: 'Document operation already completed.', document: toSafeVerificationDocumentDTO(prior) });
            }
        }

        if (!replacementId) {
            const existing = await VerificationDocument.findOne({ workerId, documentType: canonicalType, isCurrent: true }).select('_id');
            if (existing) {
                return res.status(409).json({ statusCode: 409, errorCode: 'DOCUMENT_ALREADY_EXISTS', message: 'A current document of this type already exists.', existingDocumentId: existing._id, allowedAction: 'REPLACE' });
            }
        }

        // GridFS keeps private KYC content in the persistent MongoDB deployment.
        const fileExt = path.extname(req.file.originalname);
        const randomName = `${crypto.randomUUID()}${fileExt}`;
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
        const uploadStream = bucket.openUploadStream(randomName, { contentType: req.file.mimetype });
        createdFileId = uploadStream.id;
        await new Promise((resolve, reject) => {
            uploadStream.on('finish', resolve);
            uploadStream.on('error', reject);
            uploadStream.end(req.file.buffer);
        });

        // Sensitive-data handling
        const encryptedNum = docNumStr ? encryptText(docNumStr) : undefined;
        const last4 = docNumStr ? docNumStr.slice(-4) : undefined;
        const parsedVehicleCategories = typeof vehicleCategories === 'string'
            ? vehicleCategories.split(',').map(value => value.trim()).filter(Boolean).slice(0, 20)
            : Array.isArray(vehicleCategories) ? vehicleCategories.map(value => String(value).trim()).filter(Boolean).slice(0, 20) : [];

        let doc;
        const persistDocument = async (activeSession = null) => {
            let oldDoc = null;
            if (replacementId) {
                const oldQuery = VerificationDocument.findById(replacementId);
                oldDoc = activeSession ? await oldQuery.session(activeSession) : await oldQuery;
                if (!oldDoc) throw Object.assign(new Error('Document not found.'), { statusCode: 404, errorCode: 'DOCUMENT_NOT_FOUND' });
                if (oldDoc.workerId.toString() !== workerId) throw Object.assign(new Error('Unauthorized document replacement.'), { statusCode: 403, errorCode: 'DOCUMENT_NOT_OWNED' });
                if (!oldDoc.isCurrent) throw Object.assign(new Error('Only the current document can be replaced.'), { statusCode: 409, errorCode: 'DOCUMENT_NOT_CURRENT' });
                if (oldDoc.documentType !== canonicalType) throw Object.assign(new Error('Replacement document type must match.'), { statusCode: 409, errorCode: 'DOCUMENT_TYPE_MISMATCH' });
                const updateOptions = activeSession ? { session: activeSession } : {};
                const claimed = await VerificationDocument.updateOne(
                    { _id: oldDoc._id, workerId, isCurrent: true },
                    { $set: { isCurrent: false, 'metadata.replacedAt': new Date() } },
                    updateOptions
                );
                if (claimed.modifiedCount !== 1) throw Object.assign(new Error('Only the current document can be replaced.'), { statusCode: 409, errorCode: 'DOCUMENT_NOT_CURRENT' });
            }

            const newDocument = new VerificationDocument({
                workerId, documentType: canonicalType, documentNumberEncrypted: encryptedNum,
                documentNumberLast4: last4, frontFile: 'PRIVATE', frontFileId: randomName,
                fileMimeType: req.file.mimetype, fileSize: req.file.size, verificationStatus: 'UPLOADED', expiryDate, issueDate,
                issuingAuthority, storageProvider: 'GRIDFS', isCurrent: true, scanStatus: 'SCANNER_NOT_CONFIGURED', replacedDocumentId: oldDoc?._id,
                metadata: {
                    vehicleCategories: parsedVehicleCategories,
                    frontFileName: safeOriginalFileName(req.file.originalname)
                },
                version: oldDoc ? (oldDoc.version || 1) + 1 : 1, operationId, operationHash
            });
            try {
                doc = await newDocument.save(activeSession ? { session: activeSession } : {});
            } catch (insertError) {
                // Standalone MongoDB has no transaction rollback. Restore the claimed original safely.
                if (!activeSession && oldDoc) {
                    await VerificationDocument.updateOne(
                        { _id: oldDoc._id, workerId, isCurrent: false },
                        { $set: { isCurrent: true }, $unset: { 'metadata.replacedAt': 1 } }
                    );
                }
                throw insertError;
            }

            if (profile && profile.verificationStatus === 'INCOMPLETE_PROFILE') {
                await WorkerProfile.updateOne(
                    { _id: profile._id },
                    { $set: { verificationStatus: 'DRAFT' } },
                    activeSession ? { session: activeSession } : {}
                );
            }
        };

        session = await mongoose.startSession();
        try {
            await session.withTransaction(() => persistDocument(session));
        } catch (transactionError) {
            const transactionUnsupported = transactionError?.code === 20
                || /Transaction numbers are only allowed on a replica set member or mongos/i.test(transactionError?.message || '');
            if (!transactionUnsupported || process.env.NODE_ENV === 'production') throw transactionError;
            await session.endSession();
            session = undefined;
            await persistDocument();
        }
        createdFileId = undefined;

        // Create Audit Log
        await new AuditLog({
            actor: workerId,
            action: 'WORKER_DOCUMENT_UPLOAD',
            resourceType: 'VerificationDocument',
            resourceId: doc._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(201).json({
            success: true,
            message: 'Document uploaded successfully.',
            document: toSafeVerificationDocumentDTO(doc),
        });
    } catch (error) {
        if (createdFileId) {
            const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
            await bucket.delete(createdFileId).catch(cleanupError => {
                console.warn('[WORKER_KYC_FILE_CLEANUP_FAILED]', cleanupError?.message);
            });
        }
        if (error?.code === 11000) {
            const errorMsg = error.message || '';
            const keyPattern = error.keyPattern || {};
            if (errorMsg.includes('unique_worker_document_operation') || keyPattern.operationId) {
                return res.status(409).json({
                    statusCode: 409,
                    errorCode: 'IDEMPOTENCY_CONFLICT',
                    message: 'This operation key was already used or is processing.'
                });
            }
            const canonicalType = req.body.documentType === 'DRIVING_LICENCE' ? 'DRIVING_LICENSE' : req.body.documentType;
            const existing = await VerificationDocument.findOne({ workerId: req.user.userId, documentType: canonicalType, isCurrent: true }).select('_id');
            if (req.params.documentId) {
                return res.status(409).json({
                    statusCode: 409,
                    errorCode: 'CONCURRENT_REPLACEMENT',
                    message: 'The document was replaced by another request.',
                    existingDocumentId: existing?._id,
                    allowedAction: 'REFRESH'
                });
            } else {
                return res.status(409).json({
                    statusCode: 409,
                    errorCode: 'DOCUMENT_ALREADY_EXISTS',
                    message: 'A current document of this type already exists.',
                    existingDocumentId: existing?._id,
                    allowedAction: 'REPLACE'
                });
            }
        }
        if (error?.statusCode) return res.status(error.statusCode).json({ statusCode: error.statusCode, errorCode: error.errorCode, message: error.message });
        next(error);
    } finally {
        if (session) await session.endSession();
    }
};

export const uploadDocumentSide = async (req, res, next) => {
    let createdFileId;
    try {
        const workerId = req.user.userId;
        const { documentId, side } = req.params;
        const { documentNumber, expiryDate, issueDate, issuingAuthority, vehicleCategories } = req.body;
        if (!['front', 'back'].includes(side)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_SIDE_INVALID', message: 'Choose a front or back document side.' });
        }
        if (!req.file) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_REQUIRED', message: 'No file uploaded.' });
        }
        try {
            validateFileBuffer(req.file.buffer, req.file.originalname, req.file.mimetype);
        } catch (fileError) {
            return res.status(400).json({ statusCode: 400, errorCode: fileError.message, message: 'File security or type check failed.' });
        }
        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'VERIFICATION_ALREADY_SUBMITTED', message: 'Uploads are locked while verification is under review.' });
        }
        const doc = await VerificationDocument.findOne({ _id: documentId, workerId, isCurrent: true });
        if (!doc) {
            const exists = await VerificationDocument.exists({ _id: documentId });
            return res.status(exists ? 403 : 404).json({
                statusCode: exists ? 403 : 404,
                errorCode: exists ? 'DOCUMENT_NOT_OWNED' : 'DOCUMENT_NOT_FOUND',
                message: exists ? 'Unauthorized document access.' : 'Document not found.'
            });
        }
        const number = String(documentNumber || '').trim();
        if (number.length > 100) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_NUMBER_INVALID', message: 'Document number is too long.' });
        }
        if (['AADHAAR', 'PAN', 'DRIVING_LICENSE'].includes(doc.documentType) && !number && !doc.documentNumberEncrypted) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_METADATA_REQUIRED', message: 'A document number is required.' });
        }
        if (doc.documentType === 'POLICE_VERIFICATION' && ((!number && !doc.documentNumberEncrypted) || (!issueDate && !doc.issueDate))) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_METADATA_REQUIRED', message: 'A police reference number and issue date are required.' });
        }
        if (number && !validateDocumentNumber(doc.documentType, number)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_NUMBER_INVALID', message: 'Document number format is invalid.' });
        }
        const effectiveIssueDate = issueDate !== undefined
            ? issueDate
            : (doc.issueDate ? new Date(doc.issueDate).toISOString().slice(0, 10) : undefined);
        const effectiveExpiryDate = expiryDate !== undefined
            ? expiryDate
            : (doc.expiryDate ? new Date(doc.expiryDate).toISOString().slice(0, 10) : undefined);
        const sideDateError = validateKycDocumentDateFields({ issueDate: effectiveIssueDate, expiryDate: effectiveExpiryDate });
        if (sideDateError) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_DATE_INVALID', message: sideDateError });
        }

        const fileExt = path.extname(req.file.originalname);
        const filename = `${crypto.randomUUID()}${fileExt}`;
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
        const uploadStream = bucket.openUploadStream(filename, { contentType: req.file.mimetype });
        createdFileId = uploadStream.id;
        await new Promise((resolve, reject) => {
            uploadStream.on('finish', resolve);
            uploadStream.on('error', reject);
            uploadStream.end(req.file.buffer);
        });

        doc.metadata = doc.metadata || {};
        const previousFileId = side === 'front' ? doc.frontFileId : doc.backFileId;
        if (previousFileId) {
            const history = Array.isArray(doc.metadata.sideHistory) ? doc.metadata.sideHistory : [];
            doc.metadata.sideHistory = [...history, { side, fileId: previousFileId, replacedAt: new Date() }];
        }
        if (side === 'front') {
            doc.frontFileId = filename;
            doc.frontFile = 'PRIVATE';
            doc.fileMimeType = req.file.mimetype;
            doc.fileSize = req.file.size;
        } else {
            doc.backFileId = filename;
            doc.backFileMimeType = req.file.mimetype;
            doc.backFileSize = req.file.size;
        }
        doc.metadata[`${side}FileName`] = safeOriginalFileName(req.file.originalname);
        doc.storageProvider = 'GRIDFS';
        if (number) {
            doc.documentNumberEncrypted = encryptText(number);
            doc.documentNumberLast4 = number.slice(-4);
            doc.documentNumberHash = undefined;
        }
        if (expiryDate !== undefined) doc.expiryDate = expiryDate || undefined;
        if (issueDate !== undefined) doc.issueDate = issueDate || undefined;
        if (issuingAuthority !== undefined) doc.issuingAuthority = issuingAuthority;
        if (vehicleCategories !== undefined) {
            doc.metadata.vehicleCategories = String(vehicleCategories).split(',').map(value => value.trim()).filter(Boolean).slice(0, 20);
        }
        doc.verificationStatus = 'UPLOADED';
        doc.reviewReasonCode = undefined;
        doc.reviewComment = undefined;
        doc.reviewedBy = undefined;
        doc.reviewedAt = undefined;
        doc.uploadedAt = new Date();
        doc.markModified('metadata');
        await doc.save();
        createdFileId = undefined;

        await AuditLog.create({
            actor: workerId,
            action: 'WORKER_DOCUMENT_SIDE_UPLOAD',
            resourceType: 'VerificationDocument',
            resourceId: doc._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        });
        return res.status(200).json({
            success: true,
            message: 'Document side uploaded. It remains pending admin review.',
            document: toSafeVerificationDocumentDTO(doc),
        });
    } catch (error) {
        if (createdFileId) {
            const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
            await bucket.delete(createdFileId).catch(cleanupError => {
                console.warn('[WORKER_KYC_FILE_CLEANUP_FAILED]', cleanupError?.message);
            });
        }
        next(error);
    }
};

export const updateDocumentMetadata = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const { documentId } = req.params;
        const updates = req.body || {};
        const allowedFields = new Set(['issueDate', 'expiryDate', 'documentNumber']);
        const unsupportedField = Object.keys(updates).find(field => !allowedFields.has(field));
        if (unsupportedField) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_METADATA_FIELD_INVALID',
                message: 'One or more document metadata fields cannot be updated.'
            });
        }
        const { issueDate, expiryDate, documentNumber } = updates;

        if (issueDate === undefined && expiryDate === undefined && documentNumber === undefined) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_METADATA_REQUIRED',
                message: 'Provide a document date or reference number to update.'
            });
        }

        const dateError = validateKycDocumentDateFields({ issueDate, expiryDate });
        if (dateError) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_DATE_INVALID',
                message: dateError
            });
        }

        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Document metadata is locked while verification is under review.'
            });
        }

        const document = await VerificationDocument.findOne({ _id: documentId, workerId, isCurrent: true });
        if (!document) {
            return res.status(404).json({
                statusCode: 404,
                errorCode: 'DOCUMENT_NOT_FOUND',
                message: 'Current verification document not found.'
            });
        }

        let normalizedDocumentNumber;
        if (documentNumber !== undefined) {
            normalizedDocumentNumber = typeof documentNumber === 'string' ? documentNumber.trim() : '';
            if (!['AADHAAR', 'PAN', 'DRIVING_LICENSE', 'POLICE_VERIFICATION'].includes(document.documentType)
                || !normalizedDocumentNumber
                || normalizedDocumentNumber.length > 100
                || !validateDocumentNumber(document.documentType, normalizedDocumentNumber)) {
                return res.status(400).json({
                    statusCode: 400,
                    errorCode: 'DOCUMENT_NUMBER_INVALID',
                    message: 'Document number format is invalid.'
                });
            }
        }

        const effectiveIssueDate = issueDate === undefined ? document.issueDate : issueDate;
        const effectiveExpiryDate = expiryDate === undefined ? document.expiryDate : expiryDate;
        const effectiveDatesError = validateKycDocumentDateFields({
            issueDate: effectiveIssueDate instanceof Date
                ? effectiveIssueDate.toISOString().slice(0, 10)
                : effectiveIssueDate,
            expiryDate: effectiveExpiryDate instanceof Date
                ? effectiveExpiryDate.toISOString().slice(0, 10)
                : effectiveExpiryDate
        });
        if (effectiveDatesError) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_DATE_INVALID',
                message: effectiveDatesError
            });
        }
        if (document.documentType === 'POLICE_VERIFICATION' && !effectiveIssueDate) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_METADATA_REQUIRED',
                message: 'A police verification issue date is required.'
            });
        }

        if (issueDate !== undefined) {
            document.issueDate = issueDate ? new Date(`${String(issueDate).trim()}T00:00:00.000Z`) : undefined;
        }
        if (expiryDate !== undefined) {
            document.expiryDate = expiryDate ? new Date(`${String(expiryDate).trim()}T00:00:00.000Z`) : undefined;
        }
        if (normalizedDocumentNumber !== undefined) {
            document.documentNumberEncrypted = encryptText(normalizedDocumentNumber);
            document.documentNumberLast4 = normalizedDocumentNumber.slice(-4);
            document.documentNumberHash = undefined;
        }
        await document.save();
        await AuditLog.create({
            actor: workerId,
            action: 'WORKER_DOCUMENT_METADATA_UPDATED',
            resourceType: 'VerificationDocument',
            resourceId: documentId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        });

        return res.status(200).json({
            success: true,
            message: 'Document dates updated.',
            document: toSafeVerificationDocumentDTO(document)
        });
    } catch (error) {
        next(error);
    }
};

export const softDeleteDocument = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const { documentId } = req.params;

        const doc = await VerificationDocument.findById(documentId);
        if (!doc) {
            return res.status(404).json({
                success: false,
                errorCode: 'DOCUMENT_NOT_FOUND',
                message: 'Document not found.',
            });
        }

        if (doc.workerId.toString() !== workerId) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'DOCUMENT_NOT_OWNED',
                message: 'Unauthorized document access.'
            });
        }

        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile && !['DRAFT', 'INCOMPLETE_PROFILE', 'CHANGES_REQUIRED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_REVIEW_LOCKED',
                message: 'Cannot delete document while review is pending or complete.'
            });
        }

        // Soft delete: mark isCurrent false
        doc.isCurrent = false;
        await doc.save();

        await new AuditLog({
            actor: workerId,
            action: 'WORKER_DOCUMENT_SOFT_DELETE',
            resourceType: 'VerificationDocument',
            resourceId: documentId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Document soft-deleted successfully.' });
    } catch (error) {
        next(error);
    }
};

export const submitVerification = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const { declarationAccepted, consentAccepted } = req.body;

        if (!declarationAccepted || !consentAccepted) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DECLARATION_REQUIRED',
                message: 'Declaration and consent acceptance is required.'
            });
        }

        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            return res.status(404).json({ success: false, message: 'Profile details not found.' });
        }

        if (['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            const existing=await VerificationSubmission.findById(profile.latestSubmissionId);
            return res.status(200).json({success:true,idempotent:true,message:'Verification has already been submitted.',data:{submissionId:existing?._id,status:'PENDING_APPROVAL'}});
        }

        // 1. Validate required profile fields
        const requiredFields = ['fullName', 'dateOfBirth', 'phone', 'address', 'city', 'state', 'postalCode', 'profilePhotoId', 'bio', 'primaryServiceCategoryId', 'hourlyRate'];
        const missingField = requiredFields.find(f => !profile[f]);
        if (missingField) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'PROFILE_INCOMPLETE',
                message: `Required profile field '${missingField}' is missing.`
            });
        }

        // 2. Validate required documents
        const requiredDocs = await getRequiredDocsForCategory(profile.primaryServiceCategoryId);
        const docs = await VerificationDocument.find({ workerId, isCurrent: true });
        const currentDocTypes = docs.map(d => d.documentType);

        const missingDoc = requiredDocs.find(type => !currentDocTypes.includes(type));
        if (missingDoc) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_REQUIRED',
                message: `Required document verification for '${missingDoc}' is missing.`
            });
        }
        const documentNeedsUpdate = docs.find(d => ['CHANGES_REQUIRED', 'REJECTED'].includes(d.verificationStatus));
        if (documentNeedsUpdate) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_REQUIRES_UPDATE',
                message: `Replace the rejected '${documentNeedsUpdate.documentType}' document before resubmitting.`
            });
        }

        // Expiry checks
        const documentDates = docs.map(document => ({
            document,
            expiryDate: getKycCalendarDate(document.expiryDate),
        }));
        const invalidExpiryDoc = documentDates.find(item => item.expiryDate === undefined);
        if (invalidExpiryDoc) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_DATE_INVALID',
                message: `Your document '${invalidExpiryDoc.document.documentType}' has an invalid expiry date.`
            });
        }
        const today = new Date().toISOString().slice(0, 10);
        const expiredDoc = documentDates.find(item => item.expiryDate && item.expiryDate < today)?.document;
        if (expiredDoc) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'DOCUMENT_EXPIRED',
                message: `Your document '${expiredDoc.documentType}' has expired.`
            });
        }

        // Max version/submission count
        const prevSubmissions = await VerificationSubmission.find({ workerId });
        const submissionNumber = prevSubmissions.length + 1;
        const version = submissionNumber;

        // Take snapshot
        const submission = new VerificationSubmission({
            workerId,
            submissionNumber,
            version,
            profileSnapshot: profile.toJSON(),
            serviceSnapshot: {
                skills: profile.skills,
                languages: profile.languages,
                hourlyRate: profile.hourlyRate,
                dailyRate: profile.dailyRate
            },
            documentIds: docs.map(d => d._id),
            declarationAccepted,
            consentAccepted,
            status: 'PENDING_APPROVAL'
        });

        await submission.save();

        // Update profile verificationStatus
        profile.verificationStatus = 'PENDING_APPROVAL';
        profile.latestSubmissionId = submission._id;
        profile.submittedAt = new Date();
        profile.isPubliclyVisible = false; // Block visibility until approved
        profile.isOnline = false;
        profile.verificationBadge = false;
        profile.rejectionReason = undefined;
        profile.agencyVerificationStatus = profile.driverType === 'AGENCY' ? 'PENDING' : undefined;
        profile.agencyVerifiedAt = undefined;
        profile.agencyVerifiedBy = undefined;
        profile.agencyRejectionReason = undefined;
        profile.superAdminVerificationStatus = 'PENDING';
        profile.superAdminVerifiedAt = undefined;
        profile.superAdminVerifiedBy = undefined;
        profile.superAdminRejectionReason = undefined;
        await profile.save();

        // Lock all current docs to pending review
        await VerificationDocument.updateMany(
            { workerId, isCurrent: true },
            { verificationStatus: 'PENDING_REVIEW' }
        );

        // Audit Log
        await new AuditLog({
            actor: workerId,
            action: 'WORKER_VERIFICATION_SUBMIT',
            resourceType: 'VerificationSubmission',
            resourceId: submission._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        // Worker Notification
        await new Notification({
            recipientId: workerId,
            title: 'Verification Submission Received',
            message: profile.driverType === 'AGENCY'
                ? 'Your verification submission is pending review by your agency, followed by Super Admin approval.'
                : 'Your verification submission is pending Super Admin review.',
            type: 'INFO'
        }).save();

        const adminUsers = await User.find({ role: { $in: ['ADMIN', 'SUPER_ADMIN'] } });
        for (const admin of adminUsers) {
            await new Notification({
                recipientId: admin._id,
                title: 'New Verification Request',
                message: `Worker ${profile.fullName} has submitted KYC documents for approval.`,
                type: 'WARNING'
            }).save();
        }

        res.status(200).json({
            success: true,
            message: 'Verification submitted successfully.',
            data: { submissionId: submission._id, status: profile.verificationStatus }
        });
    } catch (error) {
        next(error);
    }
};

export const resubmitVerification = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        const profile = await WorkerProfile.findOne({ userId: workerId });
        
        if (!profile || !['CHANGES_REQUIRED', 'REJECTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_CHANGES_NOT_ALLOWED',
                message: 'Resubmission is only allowed when changes are requested or profile is rejected.'
            });
        }

        req.body.declarationAccepted = true;
        req.body.consentAccepted = true;
        return submitVerification(req, res, next);
    } catch (error) {
        next(error);
    }
};

const streamVerificationDocument = async (req, res, next, accessType) => {
    try {
        const { documentId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(documentId)) {
            return res.status(400).json({ success: false, errorCode: 'INVALID_DOCUMENT_ID', message: 'Invalid document ID.' });
        }
        const doc = await VerificationDocument.findById(documentId);
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Document not found.' });
        }

        const workerProfile = accessType === 'company'
            ? await WorkerProfile.findOne({ userId: doc.workerId }).select('companyId driverType')
            : null;
        const isOwner = doc.workerId.toString() === req.user.userId && ['WORKER', 'COMPANY'].includes(req.user.role);
        const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(req.user.role);
        const isCompanyReviewer = req.user.role === 'COMPANY'
            && workerProfile?.driverType === 'AGENCY'
            && workerProfile.companyId?.toString() === req.user.userId;

        const hasAccess = accessType === 'admin'
            ? isAdmin
            : accessType === 'company'
                ? isCompanyReviewer
                : isOwner;
        if (!hasAccess) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'UNAUTHORIZED',
                message: 'Access denied. You do not have permission to view this document.'
            });
        }

        const side = req.query.side || 'front';
        if (!['front', 'back'].includes(side)) {
            return res.status(400).json({ statusCode: 400, errorCode: 'DOCUMENT_SIDE_INVALID', message: 'Choose a front or back document side.' });
        }
        const fileId = side === 'back' ? doc.backFileId : doc.frontFileId;
        if (!fileId || path.basename(fileId) !== fileId || fileId.includes('/') || fileId.includes('\\')) {
            return res.status(404).json({
                success: false,
                errorCode: 'DOCUMENT_FILE_REFERENCE_INVALID',
                message: 'Document file reference is invalid.',
            });
        }
        if (isAdmin) {
            await new AuditLog({
                actor: req.user.userId,
                action: 'ADMIN_DOCUMENT_VIEW_ACCESS',
                resourceType: 'VerificationDocument',
                resourceId: documentId,
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'],
                requestId: req.requestId
            }).save();
        } else if (isCompanyReviewer) {
            await new AuditLog({
                actor: req.user.userId,
                action: 'AGENCY_WORKER_DOCUMENT_VIEW_ACCESS',
                resourceType: 'VerificationDocument',
                resourceId: documentId,
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'],
                requestId: req.requestId
            }).save();
        }
        const streamFromGridFs = async () => {
            const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'verificationDocuments' });
            const file = await bucket.find({ filename: fileId }).next();
            if (!file) return false;
            const contentType = side === 'back' ? doc.backFileMimeType : doc.fileMimeType;
            res.setHeader('Content-Type', contentType || file.contentType || 'application/octet-stream');
            res.setHeader('Cache-Control', 'private, no-store, max-age=0');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Disposition', `inline; filename="document${path.extname(fileId)}"`);
            const downloadStream = bucket.openDownloadStream(file._id);
            downloadStream.on('error', error => {
                if (!res.headersSent) {
                    res.status(404).json({
                        success: false,
                        errorCode: 'DOCUMENT_FILE_MISSING',
                        message: 'Document file could not be read from private storage.',
                    });
                } else {
                    res.destroy(error);
                }
            });
            downloadStream.pipe(res);
            return true;
        };

        if (doc.storageProvider === 'GRIDFS') {
            if (await streamFromGridFs()) return;
            return res.status(404).json({
                success: false,
                errorCode: 'DOCUMENT_FILE_MISSING',
                message: 'Document file was not found in private storage.',
            });
        }

        const filePath = path.join(STORAGE_DIR, fileId);
        if (fs.existsSync(filePath)) {
            res.setHeader('Content-Type', side === 'back' ? doc.backFileMimeType || doc.fileMimeType : doc.fileMimeType);
            res.setHeader('Cache-Control', 'private, no-store, max-age=0');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Disposition', `inline; filename="document${path.extname(fileId)}"`);
            const localStream = fs.createReadStream(filePath);
            localStream.on('error', error => {
                if (!res.headersSent) {
                    res.status(404).json({
                        success: false,
                        errorCode: 'DOCUMENT_FILE_MISSING',
                        message: 'Document file could not be read from private storage.',
                    });
                } else {
                    res.destroy(error);
                }
            });
            return localStream.pipe(res);
        }

        if (await streamFromGridFs()) return;
        return res.status(404).json({
            success: false,
            errorCode: 'DOCUMENT_FILE_MISSING',
            message: 'Document file was not found in private storage.',
        });
    } catch (error) {
        next(error);
    }
};

export const getDocumentAccess = (req, res, next) => streamVerificationDocument(req, res, next, 'owner');
export const getAdminDocumentAccess = (req, res, next) => streamVerificationDocument(req, res, next, 'admin');
export const getCompanyWorkerDocumentAccess = (req, res, next) => streamVerificationDocument(req, res, next, 'company');

export const uploadProfilePhoto = async (req, res, next) => {
    try {
        const workerId = req.user.userId;

        if (!req.file) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'FILE_REQUIRED',
                message: 'No profile photo file uploaded.'
            });
        }

        // Validate File Buffer
        try {
            validateFileBuffer(req.file.buffer, req.file.originalname, req.file.mimetype, 5 * 1024 * 1024);
        } catch (fErr) {
            const validationMessages = {
                FILE_TOO_LARGE: 'Profile photos must be 5 MB or smaller.',
                FILE_EXTENSION_NOT_ALLOWED: 'Profile photos must be JPG, PNG, or WebP images.',
                FILE_MIME_NOT_ALLOWED: 'Profile photos must be JPG, PNG, or WebP images.',
                FILE_SIGNATURE_MISMATCH: 'The uploaded image file is invalid or damaged.',
                FILE_EMPTY: 'The uploaded image file is empty.'
            };
            return res.status(400).json({
                statusCode: 400,
                errorCode: fErr.message,
                message: validationMessages[fErr.message] || 'The profile photo could not be validated.'
            });
        }

        // Must be image mimetype
        if (!req.file.mimetype.startsWith('image/')) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'INVALID_FILE_TYPE',
                message: 'Profile photo must be an image.'
            });
        }

        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(profile.verificationStatus)) {
            return res.status(400).json({
                statusCode: 400,
                errorCode: 'VERIFICATION_ALREADY_SUBMITTED',
                message: 'Profile is locked for review. Cannot upload photo.'
            });
        }

        const fileExt = path.extname(req.file.originalname);
        const randomName = `${crypto.randomUUID()}${fileExt}`;

        // Upload to GridFS
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
            bucketName: 'profilePhotos'
        });
        const uploadStream = bucket.openUploadStream(randomName, {
            contentType: req.file.mimetype
        });
        
        await new Promise((resolve, reject) => {
            uploadStream.on('finish', resolve);
            uploadStream.on('error', reject);
            uploadStream.end(req.file.buffer);
        });

        // Update profilePhotoId on WorkerProfile
        if (!profile) {
            profile = new WorkerProfile({ userId: workerId });
        }

        const photoUrl = `/api/v1/worker/verification/profile-photo/file/${randomName}`;
        profile.profilePhotoId = photoUrl;
        await profile.save();
        await User.findByIdAndUpdate(workerId, { profileImage: photoUrl });

        res.status(200).json({
            success: true,
            message: 'Profile photo uploaded successfully.',
            photoUrl: photoUrl
        });
    } catch (error) {
        next(error);
    }
};

export const deleteProfilePhoto = async (req, res, next) => {
    try {
        const workerId = req.user.userId;
        let profile = await WorkerProfile.findOne({ userId: workerId });
        if (profile) {
            if (profile.profilePhotoId) {
                const filename = path.basename(profile.profilePhotoId);
                const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
                    bucketName: 'profilePhotos'
                });
                const files = await bucket.find({ filename }).toArray();
                if (files && files.length > 0) {
                    try {
                        await bucket.delete(files[0]._id);
                    } catch (e) {
                        // Ignore GridFS delete error during profile photo removal
                    }
                }
            }
            profile.profilePhotoId = null;
            await profile.save();
        }
        await User.findByIdAndUpdate(workerId, { profileImage: null });

        res.status(200).json({
            success: true,
            message: 'Profile photo removed successfully.'
        });
    } catch (error) {
        next(error);
    }
};

export const serveProfilePhoto = async (req, res, next) => {
    try {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Access-Control-Allow-Origin', '*');
        const { filename } = req.params;

        if (!filename || filename.trim() === '') {
            return res.status(404).json({ statusCode: 404, errorCode: 'NOT_FOUND', message: 'Filename missing.' });
        }

        // Try GridFS (the only persistent storage on Render)
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
            bucketName: 'profilePhotos'
        });
        const files = await bucket.find({ filename }).toArray();
        if (files && files.length > 0) {
            const file = files[0];
            res.setHeader('Content-Type', file.contentType || 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            const downloadStream = bucket.openDownloadStreamByName(filename);
            downloadStream.on('error', () => {
                if (!res.headersSent) {
                    res.status(404).json({ statusCode: 404, errorCode: 'FILE_READ_ERROR', message: 'Could not read profile photo.' });
                }
            });
            return downloadStream.pipe(res);
        }

        // File not found in GridFS — return clean 404 so frontend falls back to initials
        return res.status(404).json({
            statusCode: 404,
            errorCode: 'PHOTO_NOT_FOUND',
            message: 'Profile photo not found. Please re-upload.'
        });
    } catch (error) {
        next(error);
    }
};
