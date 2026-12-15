import WorkerProfile from '../models/WorkerProfile.js';
import VerificationDocument from '../models/VerificationDocument.js';
import VerificationSubmission from '../models/VerificationSubmission.js';
import VerificationReviewEvent from '../models/VerificationReviewEvent.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import { getWorkerVerificationStages, isAwaitingSuperAdminReview } from '../utils/workerVerificationStages.js';

const getSubmissionProfile = async (submission) => (
    WorkerProfile.findOne({ userId: submission.workerId })
);

const ensureSuperAdminReviewable = async (submission, res) => {
    const profile = await getSubmissionProfile(submission);
    if (!profile) {
        res.status(404).json({ success: false, message: 'Worker profile not found.' });
        return null;
    }
    if (profile.latestSubmissionId?.toString() !== submission._id.toString()
        || !['PENDING_APPROVAL', 'UNDER_REVIEW', 'PENDING', 'SUBMITTED'].includes(submission.status)) {
        res.status(409).json({ success: false, errorCode: 'SUBMISSION_NOT_CURRENT', message: 'This submission is no longer the current pending verification for this worker.' });
        return null;
    }
    if (!isAwaitingSuperAdminReview(profile)) {
        res.status(409).json({
            success: false,
            errorCode: profile.driverType === 'AGENCY' && profile.agencyVerificationStatus !== 'APPROVED'
                ? 'AGENCY_APPROVAL_REQUIRED'
                : 'VERIFICATION_NOT_PENDING',
            message: profile.driverType === 'AGENCY' && profile.agencyVerificationStatus !== 'APPROVED'
                ? 'The related agency must approve this worker before Super Admin review.'
                : 'This worker is not awaiting Super Admin review.',
        });
        return null;
    }
    return profile;
};

const requireSuperAdmin = (req, res) => {
    if (req.user?.role === 'SUPER_ADMIN') return true;
    res.status(403).json({ success: false, errorCode: 'SUPER_ADMIN_REQUIRED', message: 'Only a Super Admin can make the final worker verification decision.' });
    return false;
};

export const getAdminWorkerVerifications = async (req, res, next) => {
    try {
        const { status, categoryId, page = 1, limit = 50 } = req.query;
        const skip = (Number(page) - 1) * Number(limit);

        // 1. Clean up any orphan submissions where workerId is missing or user does not exist
        const allSubmissions = await VerificationSubmission.find({}).select('_id workerId');
        for (const sub of allSubmissions) {
            if (!sub.workerId) {
                await VerificationSubmission.findByIdAndDelete(sub._id);
                continue;
            }
            const userExists = await User.exists({ _id: sub.workerId, role: 'WORKER' });
            if (!userExists) {
                await VerificationSubmission.findByIdAndDelete(sub._id);
            }
        }

        // 2. Synchronize all real WorkerProfiles into VerificationSubmissions
        const allProfiles = await WorkerProfile.find({}).populate('userId', 'name email phone status');
        for (const profile of allProfiles) {
            if (!profile.userId) continue;
            const workerId = profile.userId._id;

            // Map status
            const pStatus = profile.verificationStatus || 'PENDING_APPROVAL';
            let mappedStatus = 'PENDING_APPROVAL';
            if (['APPROVED', 'VERIFIED'].includes(pStatus)) {
                mappedStatus = 'APPROVED';
            } else if (['REJECTED'].includes(pStatus)) {
                mappedStatus = 'REJECTED';
            } else if (['CHANGES_REQUIRED', 'MORE_INFO_REQUIRED'].includes(pStatus)) {
                mappedStatus = 'CHANGES_REQUIRED';
            } else if (['SUSPENDED'].includes(pStatus)) {
                mappedStatus = 'SUSPENDED';
            } else {
                mappedStatus = 'PENDING_APPROVAL';
            }

            const docs = await VerificationDocument.find({ workerId, isCurrent: true });
            const docIds = docs.map(d => d._id);

            let sub = await VerificationSubmission.findOne({ workerId }).sort({ version: -1, createdAt: -1 });
            if (!sub) {
                sub = await VerificationSubmission.create({
                    workerId,
                    submissionNumber: 1,
                    version: 1,
                    profileSnapshot: {
                        fullName: profile.userId.name || profile.fullName || 'Worker Pro',
                        bio: profile.bio || 'Verified service professional',
                        hourlyRate: profile.hourlyRate || 250,
                        yearsOfExperience: profile.yearsOfExperience || 1,
                    },
                    serviceSnapshot: {
                        primaryServiceCategoryId: profile.primaryServiceCategoryId || null,
                        primaryCategoryName: profile.primaryCategoryName || 'General Services',
                        serviceCategories: profile.serviceCategories || []
                    },
                    documentIds: docIds,
                    declarationAccepted: true,
                    consentAccepted: true,
                    status: mappedStatus,
                    submittedAt: profile.submittedAt || profile.createdAt || new Date(),
                });
            } else {
                let shouldSave = false;
                if (sub.status !== mappedStatus) {
                    sub.status = mappedStatus;
                    shouldSave = true;
                }
                if (!sub.profileSnapshot?.fullName || sub.profileSnapshot.fullName === 'Worker Pro') {
                    sub.profileSnapshot = {
                        fullName: profile.userId.name || profile.fullName || 'Worker Pro',
                        bio: profile.bio || 'Verified service professional',
                        hourlyRate: profile.hourlyRate || 250,
                        yearsOfExperience: profile.yearsOfExperience || 1,
                    };
                    shouldSave = true;
                }
                if (!sub.serviceSnapshot || !sub.serviceSnapshot.primaryCategoryName) {
                    sub.serviceSnapshot = {
                        primaryServiceCategoryId: profile.primaryServiceCategoryId || null,
                        primaryCategoryName: profile.primaryCategoryName || 'General Services',
                        serviceCategories: profile.serviceCategories || []
                    };
                    shouldSave = true;
                }
                if (docIds.length > 0 && (!sub.documentIds || sub.documentIds.length === 0)) {
                    sub.documentIds = docIds;
                    shouldSave = true;
                }
                if (shouldSave) {
                    await sub.save();
                }
            }
        }

        // 3. Filter submissions by the current worker stage before applying the submission status.
        const filter = {};
        if (status) {
            if (status === 'PENDING_APPROVAL' || status === 'PENDING') {
                filter.status = { $in: ['PENDING_APPROVAL', 'UNDER_REVIEW', 'PENDING', 'SUBMITTED'] };
            } else if (status === 'CHANGES_REQUIRED') {
                filter.status = { $in: ['CHANGES_REQUIRED', 'MORE_INFO_REQUIRED'] };
            } else {
                filter.status = status;
            }
        }

        const profileFilter = categoryId ? { primaryServiceCategoryId: categoryId } : {};
        const profiles = await WorkerProfile.find(profileFilter)
            .select('userId driverType agencyVerificationStatus superAdminVerificationStatus verificationStatus latestSubmissionId agencyRejectionReason superAdminRejectionReason rejectionReason');
        const profileByWorkerId = new Map(profiles.map(profile => [profile.userId.toString(), profile]));
        const allowedProfiles = profiles.filter(profile => {
            if (!profile.latestSubmissionId) return false;
            if (status === 'PENDING_APPROVAL' || status === 'PENDING') {
                return isAwaitingSuperAdminReview(profile);
            }
            if (status === 'REJECTED') return profile.verificationStatus === 'REJECTED';
            if (status === 'CHANGES_REQUIRED') {
                return profile.verificationStatus === 'CHANGES_REQUIRED'
                    && (profile.driverType !== 'AGENCY' || profile.agencyVerificationStatus === 'APPROVED');
            }
            if (status === 'APPROVED') return profile.verificationStatus === 'APPROVED';
            if (status === 'SUSPENDED') return profile.verificationStatus === 'SUSPENDED';
            return isAwaitingSuperAdminReview(profile)
                || ['APPROVED', 'REJECTED', 'CHANGES_REQUIRED', 'SUSPENDED'].includes(profile.verificationStatus);
        });
        filter.workerId = { $in: allowedProfiles.map(profile => profile.userId) };

        const count = await VerificationSubmission.countDocuments(filter);
        const submissions = await VerificationSubmission.find(filter)
            .populate('workerId', 'name email phone status')
            .populate('documentIds')
            .sort({ submittedAt: -1, createdAt: -1 })
            .skip(skip)
            .limit(Number(limit));

        res.status(200).json({
            success: true,
            data: submissions.map(submission => {
                const profile = profileByWorkerId.get(submission.workerId?._id?.toString() || submission.workerId?.toString());
                return {
                    ...submission.toObject(),
                    workerVerification: profile ? {
                        driverType: profile.driverType,
                        verificationStatus: profile.verificationStatus,
                        ...getWorkerVerificationStages(profile),
                        rejectionReason: profile.rejectionReason,
                    } : null,
                };
            }),
            pagination: {
                total: count,
                page: Number(page),
                limit: Number(limit),
                totalPages: Math.ceil(count / Number(limit))
            }
        });
    } catch (error) {
        next(error);
    }
};

export const getAdminWorkerVerificationDetail = async (req, res, next) => {
    try {
        const { submissionId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId)
            .populate('workerId', 'name email phone status')
            .populate('documentIds');

        if (!submission) {
            return res.status(404).json({ success: false, message: 'Submission not found.' });
        }
        const profile = await getSubmissionProfile(submission);
        if (profile?.driverType === 'AGENCY'
            && profile.agencyVerificationStatus !== 'APPROVED'
            && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'PENDING', 'SUBMITTED'].includes(submission.status)) {
            return res.status(409).json({ success: false, errorCode: 'AGENCY_APPROVAL_REQUIRED', message: 'The related agency must approve this worker before Super Admin review.' });
        }

        const events = await VerificationReviewEvent.find({ submissionId }).sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            data: {
                submission,
                workerVerification: profile ? {
                    driverType: profile.driverType,
                    verificationStatus: profile.verificationStatus,
                    ...getWorkerVerificationStages(profile),
                    rejectionReason: profile.rejectionReason,
                } : null,
                historyTimeline: events
            }
        });
    } catch (error) {
        next(error);
    }
};

export const startReview = async (req, res, next) => {
    try {
        const { submissionId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) {
            return res.status(404).json({ success: false, message: 'Submission not found.' });
        }
        if (!await ensureSuperAdminReviewable(submission, res)) return;

        submission.reviewStartedAt = new Date();
        submission.reviewedBy = req.user.userId;
        await submission.save();

        // Create review event log
        await new VerificationReviewEvent({
            workerId: submission.workerId,
            submissionId,
            action: 'START_REVIEW',
            previousStatus: submission.status,
            newStatus: submission.status,
            actorId: req.user.userId,
            actorRole: req.user.role,
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Review session started.', data: submission });
    } catch (error) {
        next(error);
    }
};

export const approveDocument = async (req, res, next) => {
    try {
        const { submissionId, documentId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) return res.status(404).json({ success: false, message: 'Submission not found.' });
        if (!await ensureSuperAdminReviewable(submission, res)) return;
        const doc = await VerificationDocument.findById(documentId);
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Document not found.' });
        }

        const previousStatus = doc.verificationStatus;
        doc.verificationStatus = 'APPROVED';
        doc.reviewedBy = req.user.userId;
        doc.reviewedAt = new Date();
        await doc.save();

        await new VerificationReviewEvent({
            workerId: doc.workerId,
            submissionId,
            documentId,
            action: 'APPROVE_DOCUMENT',
            previousStatus,
            newStatus: 'APPROVED',
            actorId: req.user.userId,
            actorRole: req.user.role,
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Document approved successfully.', data: doc });
    } catch (error) {
        next(error);
    }
};

export const requestDocumentChanges = async (req, res, next) => {
    try {
        const { submissionId, documentId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) return res.status(404).json({ success: false, message: 'Submission not found.' });
        if (!await ensureSuperAdminReviewable(submission, res)) return;
        const { reasonCode, comment } = req.body;

        if (!reasonCode) {
            return res.status(400).json({ success: false, message: 'Reason code is required.' });
        }

        const doc = await VerificationDocument.findById(documentId);
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Document not found.' });
        }

        const previousStatus = doc.verificationStatus;
        doc.verificationStatus = 'CHANGES_REQUIRED';
        doc.reviewReasonCode = reasonCode;
        doc.reviewComment = comment;
        doc.reviewedBy = req.user.userId;
        doc.reviewedAt = new Date();
        await doc.save();

        await new VerificationReviewEvent({
            workerId: doc.workerId,
            submissionId,
            documentId,
            action: 'REQUEST_DOCUMENT_CHANGES',
            previousStatus,
            newStatus: 'CHANGES_REQUIRED',
            reasonCode,
            safeComment: comment,
            actorId: req.user.userId,
            actorRole: req.user.role,
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Document changes requested.', data: doc });
    } catch (error) {
        next(error);
    }
};

export const rejectDocument = async (req, res, next) => {
    try {
        const { submissionId, documentId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) return res.status(404).json({ success: false, message: 'Submission not found.' });
        if (!await ensureSuperAdminReviewable(submission, res)) return;
        const { reasonCode, comment } = req.body;

        if (!reasonCode) {
            return res.status(400).json({ success: false, message: 'Reason code is required.' });
        }

        const doc = await VerificationDocument.findById(documentId);
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Document not found.' });
        }

        const previousStatus = doc.verificationStatus;
        doc.verificationStatus = 'REJECTED';
        doc.reviewReasonCode = reasonCode;
        doc.reviewComment = comment;
        doc.reviewedBy = req.user.userId;
        doc.reviewedAt = new Date();
        await doc.save();

        await new VerificationReviewEvent({
            workerId: doc.workerId,
            submissionId,
            documentId,
            action: 'REJECT_DOCUMENT',
            previousStatus,
            newStatus: 'REJECTED',
            reasonCode,
            safeComment: comment,
            actorId: req.user.userId,
            actorRole: req.user.role,
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Document rejected.', data: doc });
    } catch (error) {
        next(error);
    }
};

export const requestChangesSubmission = async (req, res, next) => {
    try {
        if (!requireSuperAdmin(req, res)) return;
        const { submissionId } = req.params;
        const { reasonCode, comment } = req.body;

        if (!reasonCode) {
            return res.status(400).json({ success: false, message: 'Reason code is mandatory.' });
        }

        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) {
            return res.status(404).json({ success: false, message: 'Submission not found.' });
        }
        const profile = await ensureSuperAdminReviewable(submission, res);
        if (!profile) return;

        const previousStatus = submission.status;
        submission.status = 'CHANGES_REQUIRED';
        submission.finalReasonCode = reasonCode;
        submission.finalComment = comment;
        submission.finalDecisionAt = new Date();
        submission.reviewedBy = req.user.userId;
        await submission.save();

        profile.verificationStatus = 'CHANGES_REQUIRED';
        profile.rejectionReason = comment;
        profile.isPubliclyVisible = false;
        profile.isOnline = false;
        await profile.save();

        // Notify Worker
        await new Notification({
            recipientId: submission.workerId,
            title: 'Verification Status: Changes Required',
            message: `Admin requested changes to your documents: ${comment}`,
            type: 'WARNING'
        }).save();

        // Log audit
        await new AuditLog({
            actor: req.user.userId,
            action: 'ADMIN_WORKER_VERIFY_CHANGES_REQUIRED',
            resourceType: 'WorkerProfile',
            resourceId: profile?._id.toString() || '',
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Verification status set to CHANGES_REQUIRED.', data: submission });
    } catch (error) {
        next(error);
    }
};

export const approveSubmission = async (req, res, next) => {
    try {
        if (!requireSuperAdmin(req, res)) return;
        const { submissionId } = req.params;
        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) {
            return res.status(404).json({ success: false, message: 'Submission not found.' });
        }

        const profile = await ensureSuperAdminReviewable(submission, res);
        if (!profile) return;

        const decisionAt = new Date();
        const updatedProfile = await WorkerProfile.findOneAndUpdate(
            {
                _id: profile._id,
                verificationStatus: { $in: ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'] },
                superAdminVerificationStatus: { $in: [null, 'PENDING'] },
                ...(profile.driverType === 'AGENCY' ? { agencyVerificationStatus: 'APPROVED' } : {}),
            },
            {
                $set: {
                    verificationStatus: 'APPROVED',
                    superAdminVerificationStatus: 'APPROVED',
                    superAdminVerifiedAt: decisionAt,
                    superAdminVerifiedBy: req.user.userId,
                    superAdminRejectionReason: undefined,
                    verificationBadge: true,
                    isPubliclyVisible: true,
                    approvedAt: decisionAt,
                    approvedBy: req.user.userId,
                },
            },
            { new: true, runValidators: true },
        );
        if (!updatedProfile) {
            return res.status(409).json({ success: false, errorCode: 'VERIFICATION_STATE_CHANGED', message: 'This worker is no longer awaiting final approval.' });
        }

        // Auto-approve active verification documents if any
        await VerificationDocument.updateMany(
            { workerId: submission.workerId, isCurrent: true },
            { verificationStatus: 'APPROVED', reviewedBy: req.user.userId, reviewedAt: new Date() }
        );

        submission.status = 'APPROVED';
        submission.finalDecisionAt = new Date();
        submission.reviewedBy = req.user.userId;
        await submission.save();

        await User.findByIdAndUpdate(submission.workerId, { status: 'ACTIVE' });

        // Worker Notification
        await new Notification({
            recipientId: submission.workerId,
            title: 'Verification Approved 🎉',
            message: 'Your profile has been fully verified and is now live.',
            type: 'SUCCESS'
        }).save();

        // Log audit
        await new AuditLog({
            actor: req.user.userId,
            action: 'ADMIN_WORKER_VERIFY_APPROVED',
            resourceType: 'WorkerProfile',
            resourceId: updatedProfile._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Worker profile fully approved.', data: submission });
    } catch (error) {
        next(error);
    }
};

export const rejectSubmission = async (req, res, next) => {
    try {
        if (!requireSuperAdmin(req, res)) return;
        const { submissionId } = req.params;
        const { reasonCode, comment } = req.body;

        if (!reasonCode) {
            return res.status(400).json({ success: false, message: 'Reason code is mandatory.' });
        }

        const submission = await VerificationSubmission.findById(submissionId);
        if (!submission) {
            return res.status(404).json({ success: false, message: 'Submission not found.' });
        }

        const profile = await ensureSuperAdminReviewable(submission, res);
        if (!profile) return;

        const now = new Date();
        const updatedProfile = await WorkerProfile.findOneAndUpdate(
            {
                _id: profile._id,
                verificationStatus: { $in: ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'] },
                superAdminVerificationStatus: { $in: [null, 'PENDING'] },
                ...(profile.driverType === 'AGENCY' ? { agencyVerificationStatus: 'APPROVED' } : {}),
            },
            {
                $set: {
                    verificationStatus: 'REJECTED',
                    superAdminVerificationStatus: 'REJECTED',
                    superAdminVerifiedAt: now,
                    superAdminVerifiedBy: req.user.userId,
                    superAdminRejectionReason: comment || reasonCode,
                    verificationBadge: false,
                    isPubliclyVisible: false,
                    isOnline: false,
                    rejectionReason: comment || reasonCode,
                    rejectedAt: now,
                },
            },
            { new: true, runValidators: true },
        );
        if (!updatedProfile) {
            return res.status(409).json({ success: false, errorCode: 'VERIFICATION_STATE_CHANGED', message: 'This worker is no longer awaiting final approval.' });
        }

        submission.status = 'REJECTED';
        submission.finalReasonCode = reasonCode;
        submission.finalComment = comment;
        submission.finalDecisionAt = new Date();
        submission.reviewedBy = req.user.userId;
        await submission.save();

        // Worker Notification
        await new Notification({
            recipientId: submission.workerId,
            title: 'Verification Status: REJECTED',
            message: `Your verification submission was rejected: ${comment}`,
            type: 'WARNING'
        }).save();

        // Log audit
        await new AuditLog({
            actor: req.user.userId,
            action: 'ADMIN_WORKER_VERIFY_REJECTED',
            resourceType: 'WorkerProfile',
            resourceId: updatedProfile._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Worker profile verification rejected.', data: submission });
    } catch (error) {
        next(error);
    }
};

export const suspendWorker = async (req, res, next) => {
    try {
        const { workerId } = req.params;
        const { reason } = req.body;

        if (!reason) {
            return res.status(400).json({ success: false, message: 'Suspension reason is mandatory.' });
        }

        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            return res.status(404).json({ success: false, message: 'Worker profile not found.' });
        }

        profile.verificationStatus = 'SUSPENDED';
        profile.isPubliclyVisible = false;
        profile.suspensionReason = reason;
        profile.suspendedAt = new Date();
        await profile.save();

        // Worker Notification
        await new Notification({
            recipientId: workerId,
            title: 'Account Suspended',
            message: `Your provider account has been suspended: ${reason}. Contact support.`,
            type: 'WARNING'
        }).save();

        // Log audit
        await new AuditLog({
            actor: req.user.userId,
            action: 'ADMIN_WORKER_SUSPEND',
            resourceType: 'WorkerProfile',
            resourceId: profile._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Worker profile suspended.', data: profile });
    } catch (error) {
        next(error);
    }
};

export const restoreWorker = async (req, res, next) => {
    try {
        if (!requireSuperAdmin(req, res)) return;
        const { workerId } = req.params;
        const profile = await WorkerProfile.findOne({ userId: workerId });
        if (!profile) {
            return res.status(404).json({ success: false, message: 'Worker profile not found.' });
        }

        const legacyApproved = profile.superAdminVerificationStatus == null
            && (profile.driverType !== 'AGENCY' || profile.agencyVerificationStatus == null);
        if (profile.verificationStatus !== 'SUSPENDED'
            || (!legacyApproved && profile.superAdminVerificationStatus !== 'APPROVED')
            || (profile.driverType === 'AGENCY' && !legacyApproved && profile.agencyVerificationStatus !== 'APPROVED')) {
            return res.status(409).json({ success: false, errorCode: 'VERIFICATION_NOT_APPROVED', message: 'A worker must have passed all verification stages before restoration.' });
        }

        const restoredProfile = await WorkerProfile.findOneAndUpdate(
            { _id: profile._id, verificationStatus: 'SUSPENDED' },
            { $set: { verificationStatus: 'APPROVED', isPubliclyVisible: true, verificationBadge: true }, $unset: { suspensionReason: 1 } },
            { new: true, runValidators: true },
        );
        if (!restoredProfile) {
            return res.status(409).json({ success: false, errorCode: 'VERIFICATION_STATE_CHANGED', message: 'Worker status changed before restoration.' });
        }

        // Worker Notification
        await new Notification({
            recipientId: workerId,
            title: 'Account Restored',
            message: 'Your provider account has been restored to active status.',
            type: 'SUCCESS'
        }).save();

        // Log audit
        await new AuditLog({
            actor: req.user.userId,
            action: 'ADMIN_WORKER_RESTORE',
            resourceType: 'WorkerProfile',
            resourceId: restoredProfile._id.toString(),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
            requestId: req.requestId
        }).save();

        res.status(200).json({ success: true, message: 'Worker profile restored successfully.', data: restoredProfile });
    } catch (error) {
        next(error);
    }
};
