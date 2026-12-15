import { Router } from 'express';
import multer from 'multer';
import { authMiddleware } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import {
    getVerificationStatus,
    saveProfileDraft,
    saveProfessionalDetailsDraft,
    uploadDocument,
    uploadDocumentSide,
    updateDocumentMetadata,
    softDeleteDocument,
    submitVerification,
    resubmitVerification,
    getDocumentAccess,
    getAdminDocumentAccess,
    uploadProfilePhoto,
    deleteProfilePhoto,
    serveProfilePhoto
} from '../controllers/verificationController.js';
import {
    getAdminWorkerVerifications,
    getAdminWorkerVerificationDetail,
    startReview,
    approveDocument,
    requestDocumentChanges,
    rejectDocument,
    requestChangesSubmission,
    approveSubmission,
    rejectSubmission,
    suspendWorker,
    restoreWorker
} from '../controllers/adminVerificationController.js';

// Setup memory storage for custom buffer validation
const storage = multer.memoryStorage();
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 }, preservePath: true });
const router = Router();
const requireWorkerRole = (req, res, next) => {
    if (req.user?.role !== 'WORKER' && req.user?.role !== 'COMPANY') {
        return res.status(403).json({ statusCode: 403, errorCode: 'FORBIDDEN', message: 'Worker or Company account required.' });
    }
    next();
};

// Worker verification routes
router.get('/worker/verification', authMiddleware, requireWorkerRole, getVerificationStatus);
router.put('/worker/verification/profile', authMiddleware, requireWorkerRole, saveProfileDraft);
router.put('/worker/verification/professional-details', authMiddleware, requireWorkerRole, saveProfessionalDetailsDraft);
router.post('/worker/verification/documents', authMiddleware, requireWorkerRole, upload.single('file'), uploadDocument);
router.put('/worker/verification/documents/:documentId', authMiddleware, requireWorkerRole, upload.single('file'), uploadDocument);
router.patch('/worker/verification/documents/:documentId', authMiddleware, requireWorkerRole, updateDocumentMetadata);
router.post('/worker/verification/documents/:documentId/sides/:side', authMiddleware, requireWorkerRole, upload.single('file'), uploadDocumentSide);
router.delete('/worker/verification/documents/:documentId', authMiddleware, requireWorkerRole, softDeleteDocument);
router.post('/worker/verification/profile-photo', authMiddleware, requireWorkerRole, upload.single('file'), uploadProfilePhoto);
router.delete('/worker/verification/profile-photo', authMiddleware, requireWorkerRole, deleteProfilePhoto);
router.get('/worker/verification/profile-photo/file/:filename', serveProfilePhoto);
router.post('/worker/verification/submit', authMiddleware, requireWorkerRole, submitVerification);
router.post('/worker/verification/resubmit', authMiddleware, requireWorkerRole, resubmitVerification);
router.get('/worker/verification/documents/:documentId/access', authMiddleware, getDocumentAccess);
// Convenience mapping for serving files dynamically
router.get('/worker/verification/documents/file/:documentId', authMiddleware, getDocumentAccess);

// Admin verification routes
router.get('/admin/worker-verifications/documents/:documentId/access', authMiddleware, requirePermission('workerVerification.viewDocuments'), requireRole('SUPER_ADMIN'), getAdminDocumentAccess);
router.get('/admin/worker-verifications', authMiddleware, requirePermission('workerVerification.read'), getAdminWorkerVerifications);
router.get('/admin/worker-verifications/:submissionId', authMiddleware, requirePermission('workerVerification.read'), getAdminWorkerVerificationDetail);
router.post('/admin/worker-verifications/:submissionId/start-review', authMiddleware, requirePermission('workerVerification.review'), startReview);
router.post('/admin/worker-verifications/:submissionId/documents/:documentId/approve', authMiddleware, requirePermission('workerVerification.review'), approveDocument);
router.post('/admin/worker-verifications/:submissionId/documents/:documentId/request-changes', authMiddleware, requirePermission('workerVerification.requestChanges'), requestDocumentChanges);
router.post('/admin/worker-verifications/:submissionId/documents/:documentId/reject', authMiddleware, requirePermission('workerVerification.reject'), rejectDocument);
router.post('/admin/worker-verifications/:submissionId/request-changes', authMiddleware, requirePermission('workerVerification.requestChanges'), requireRole('SUPER_ADMIN'), requestChangesSubmission);
router.post('/admin/worker-verifications/:submissionId/approve', authMiddleware, requirePermission('workerVerification.approve'), requireRole('SUPER_ADMIN'), approveSubmission);
router.post('/admin/worker-verifications/:submissionId/reject', authMiddleware, requirePermission('workerVerification.reject'), requireRole('SUPER_ADMIN'), rejectSubmission);
router.post('/admin/workers/:workerId/suspend', authMiddleware, requirePermission('workerVerification.suspend'), suspendWorker);
router.post('/admin/workers/:workerId/restore', authMiddleware, requirePermission('workerVerification.approve'), requireRole('SUPER_ADMIN'), restoreWorker);

export default router;
