import { Router } from 'express';
import {
    getPendingWorkers, verifyWorker, approveWorkerAdmin, rejectWorkerAdmin, suspendWorkerAdmin, reactivateWorkerAdmin, updateWorkerServiceAreaAdmin, updateWorkerHourlyRateAdmin, getWorkerActiveBookingDiagnosticAdmin, viewDocumentDetails,
    createCategory, getCategories, getAdminCategories, updateCategory, setCategoryStatus, deleteCategory, createCommissionRule, getCommissionRules,
    getAnalytics, getAuditLogs, getPayoutRequests, processPayout,
    getCompanies, getCompanyVerificationsList, verifyCompany, rejectCompany, suspendCompany, activateCompany,
    getCompanyJobsAdmin, getCompanyWorkersAdmin, getCompanyPaymentsAdmin,
    getCompanyVerificationAdmin, requestInfoCompanyVerification, viewCompanyVerificationDocument,
    listUsers, disableUser, enableUser, deleteUser
} from '../controllers/adminController.js';
import {
    listPayments, getPaymentDetail, reconcilePayment,
    listWebhookEvents, getWebhookEventDetail,
} from '../controllers/adminPaymentController.js';
import {
    getLedgerAccounts, getLedgerTransactions, reconcileWorkerWallet,
    reconcileAllWallets, reverseLedgerTransaction, postManualJournalEntry,
} from '../controllers/ledgerController.js';
import {
    listAdminPayoutAccounts, getAdminPayoutAccount, approveAdminPayoutAccount,
    rejectAdminPayoutAccount, revalidateAdminPayoutAccount, blockAdminPayoutAccount,
    listAdminPayouts, getAdminPayout, approveAdminPayout, rejectAdminPayout, markAdminPayoutPaid, confirmAdminPayoutPayment,
    processAdminPayout, cancelAdminPayout, reconcileAdminPayout,
    getAdminPayoutReconciliation, runAdminPayoutReconciliation, getAdminPayoutReconciliationIssues,
    repairAdminPayoutReconciliation,
} from '../controllers/payoutController.js';
import { authMiddleware } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import * as reviewController from '../controllers/reviewController.js';
import * as communications from '../controllers/adminCommunicationController.js';
import {
    getAdminEmergencyContacts,
    createEmergencyContact,
    updateEmergencyContact,
    toggleEmergencyContactStatus,
} from '../controllers/emergencyContactController.js';
import {
    createSubcategory,
    getAdminSubcategories,
    archiveSubcategory,
    setSubcategoryStatus,
    updateSubcategory,
} from '../controllers/subcategoryController.js';

const router = Router();
router.use(authMiddleware);

router.get('/chat-reports',requirePermission('chatReports.read'),communications.chatReports);router.get('/chat-reports/:reportId',requirePermission('chatReports.read'),communications.chatReportDetail);for(const [path,action] of [['start-review','start'],['resolve','resolve'],['reject','reject']])router.post(`/chat-reports/:reportId/${path}`,requirePermission('chatReports.resolve'),(req,_res,next)=>{req.reportAction=action;next()},communications.reportAction);for(const action of ['hide','restore'])router.post(`/messages/:messageId/${action}`,requirePermission('conversations.moderate'),(req,_res,next)=>{req.messageAction=action;next()},communications.moderateMessage);for(const action of ['restrict','unrestrict'])router.post(`/conversations/:conversationId/${action}`,requirePermission('communicationRestrictions.manage'),(req,_res,next)=>{req.restrictionAction=action;next()},communications.adminRestriction);
router.get('/support/tickets',requirePermission('support.read'),communications.supportList);router.get('/support/tickets/:ticketId',requirePermission('support.read'),communications.supportDetail);router.post('/support/tickets/:ticketId/reply',requirePermission('support.reply'),communications.supportReply);router.post('/support/tickets/:ticketId/internal-note',requirePermission('support.internalNotes'),(req,_res,next)=>{req.internalNote=true;next()},communications.supportReply);router.post('/support/tickets/:ticketId/assign',requirePermission('support.assign'),communications.assignTicket);for(const [path,target,permission] of [['triage','TRIAGED','support.assign'],['request-user-response','WAITING_FOR_USER','support.reply'],['resolve','RESOLVED','support.resolve'],['close','CLOSED','support.resolve'],['reopen','REOPENED','support.resolve'],['mark-spam','SPAM','support.resolve']])router.post(`/support/tickets/:ticketId/${path}`,requirePermission(permission),(req,_res,next)=>{req.ticketTarget=target;next()},communications.transitionTicket);router.post('/support/tickets/:ticketId/escalate',requirePermission('support.escalate'),communications.escalateTicket);router.post('/support/sla/scan',requirePermission('support.escalate'),communications.scanSla);

router.get('/reviews', requirePermission('reviews.read'), reviewController.adminList);
router.get('/reviews/:id', requirePermission('reviews.read'), reviewController.adminGet);
for (const [path, action, permission] of [['start-review','START_REVIEW','reviews.moderate'],['approve','APPROVE','reviews.moderate'],['hide','HIDE','reviews.moderate'],['remove','REMOVE','reviews.remove'],['restore','RESTORE','reviews.restore']]) router.post(`/reviews/:id/${path}`, requirePermission(permission), (req,_res,next)=>{req.reviewAction=action;next();}, reviewController.moderate);
router.get('/review-reports', requirePermission('reviewReports.read'), reviewController.reports);
router.get('/review-reports/:id', requirePermission('reviewReports.read'), reviewController.reportGet);
router.post('/review-reports/:id/resolve', requirePermission('reviewReports.resolve'), reviewController.reportResolve);
router.post('/review-reports/:id/reject', requirePermission('reviewReports.resolve'), (req,_res,next)=>{req.reportReject=true;next();}, reviewController.reportResolve);
router.get('/review-reconciliation', requirePermission('reviews.read'), reviewController.reconcile);
router.post('/review-reconciliation/run', requirePermission('reviews.read'), reviewController.reconcile);
router.post('/review-reconciliation/rebuild/:workerId', requirePermission('reviews.moderate'), reviewController.rebuild);

// ── Workers & Documents Verification ──────────────────────────────────────────
router.get('/workers/pending', requirePermission('documents.review'), getPendingWorkers);
router.post('/workers/verify/:id', requirePermission('workers.approve'), verifyWorker);
router.patch('/workers/:id/approve', requirePermission('workers.approve'), approveWorkerAdmin);
router.patch('/workers/:id/reject', requirePermission('workers.approve'), rejectWorkerAdmin);
router.patch('/workers/:id/suspend', requirePermission('workers.approve'), suspendWorkerAdmin);
router.patch('/workers/:id/reactivate', requirePermission('workers.approve'), reactivateWorkerAdmin);
router.patch('/workers/:id/service-area', requirePermission('workers.approve'), updateWorkerServiceAreaAdmin);
router.patch('/workers/:id/hourly-rate', requirePermission('workers.approve'), updateWorkerHourlyRateAdmin);
router.get('/workers/:workerId/active-booking-diagnostic', requirePermission('workers.approve'), getWorkerActiveBookingDiagnosticAdmin);
router.get('/documents/view/:docId', requirePermission('documents.review'), requireRole('ADMIN'), viewDocumentDetails);

// ── Categories & Commission ────────────────────────────────────────────────────
router.post('/categories', requirePermission('categories.manage'), createCategory);
router.get('/categories/all', getAdminCategories);
router.get('/categories', getCategories);
router.put('/categories/:categoryId', requirePermission('categories.manage'), updateCategory);
router.put('/categories/:id', requirePermission('categories.manage'), updateCategory);
router.patch('/categories/:categoryId', requirePermission('categories.manage'), updateCategory);
router.patch('/categories/:id', requirePermission('categories.manage'), updateCategory);
router.patch('/categories/:categoryId/status', requirePermission('categories.manage'), setCategoryStatus);
router.patch('/categories/:id/status', requirePermission('categories.manage'), setCategoryStatus);
router.delete('/categories/:categoryId', requirePermission('categories.manage'), deleteCategory);
router.delete('/categories/:id', requirePermission('categories.manage'), deleteCategory);
router.get('/subcategories', requirePermission('categories.manage'), getAdminSubcategories);
router.post('/subcategories', requirePermission('categories.manage'), createSubcategory);
router.patch('/subcategories/:subcategoryId', requirePermission('categories.manage'), updateSubcategory);
router.patch('/subcategories/:subcategoryId/status', requirePermission('categories.manage'), setSubcategoryStatus);
router.patch('/subcategories/:subcategoryId/archive', requirePermission('categories.manage'), archiveSubcategory);
router.post('/commissions', requirePermission('commissions.manage'), createCommissionRule);
router.get('/commissions', requirePermission('commissions.manage'), getCommissionRules);

// ── Payout processing ──────────────────────────────────────────────────────────

// ── Analytics & Logs ───────────────────────────────────────────────────────────
router.get('/analytics', requirePermission('reports.read'), getAnalytics);
router.get('/audit-logs', requirePermission('audit_logs.read'), getAuditLogs);

// ── Payment Management ─────────────────────────────────────────────────────────
// Read payment orders
router.get('/payments', requirePermission('payments.read'), listPayments);
router.get('/payments/:paymentId', requirePermission('payments.read'), getPaymentDetail);
// Provider-backed reconciliation (requires payments.manage — cannot force success)
router.post('/payments/:paymentId/reconcile', requirePermission('payments.manage'), reconcilePayment);

// ── Webhook Event Log ──────────────────────────────────────────────────────────
router.get('/webhook-events', requirePermission('payments.read'), listWebhookEvents);
router.get('/webhook-events/:eventId', requirePermission('payments.read'), getWebhookEventDetail);

// ── Payout Administration ───────────────────────────────────────────────────
router.get('/payout-accounts', requirePermission('payouts.review'), listAdminPayoutAccounts);
router.get('/payout-accounts/:id', requirePermission('payouts.review'), getAdminPayoutAccount);
router.post('/payout-accounts/:id/approve', requirePermission('payouts.approve'), approveAdminPayoutAccount);
router.post('/payout-accounts/:id/reject', requirePermission('payouts.approve'), rejectAdminPayoutAccount);
router.post('/payout-accounts/:id/revalidate', requirePermission('payouts.review'), revalidateAdminPayoutAccount);
router.post('/payout-accounts/:id/block', requirePermission('payouts.approve'), blockAdminPayoutAccount);
router.get('/payouts', requirePermission('payouts.read'), listAdminPayouts);
router.get('/payouts/:id', requirePermission('payouts.read'), getAdminPayout);
router.post('/payouts/:id/approve', requirePermission('payouts.approve'), approveAdminPayout);
router.post('/payouts/:id/reject', requirePermission('payouts.approve'), rejectAdminPayout);
router.post('/payouts/:id/mark-paid', requirePermission('payouts.process'), markAdminPayoutPaid);
router.post('/payouts/:id/confirm-payment', requirePermission('payouts.process'), confirmAdminPayoutPayment);
router.post('/payouts/:id/process', requirePermission('payouts.process'), processAdminPayout);
router.post('/payouts/:id/cancel', requirePermission('payouts.process'), cancelAdminPayout);
router.post('/payouts/:id/reconcile', requirePermission('payouts.reconcile'), reconcileAdminPayout);
router.get('/payout-reconciliation', requirePermission('payouts.reconcile'), getAdminPayoutReconciliation);
router.post('/payout-reconciliation/run', requirePermission('payouts.reconcile'), runAdminPayoutReconciliation);
router.get('/payout-reconciliation/issues', requirePermission('payouts.reconcile'), getAdminPayoutReconciliationIssues);
router.post('/payout-reconciliation/:id/repair', requirePermission('payouts.reconcile'), repairAdminPayoutReconciliation);

// ── Ledger Management ──────────────────────────────────────────────────────────
router.get('/ledger/accounts', requirePermission('payments.read'), getLedgerAccounts);
router.get('/ledger/transactions', requirePermission('payments.read'), getLedgerTransactions);
router.post('/ledger/reconcile/:workerId', requirePermission('payments.manage'), reconcileWorkerWallet);
router.post('/ledger/reconcile-all', requirePermission('payments.manage'), reconcileAllWallets);
router.post('/ledger/reverse/:transactionId', requirePermission('payments.manage'), reverseLedgerTransaction);
router.post('/ledger/manual', requirePermission('payments.manage'), postManualJournalEntry);

// ── User Management ────────────────────────────────────────────────────────────
router.get('/users', requirePermission('users.read'), listUsers);
router.post('/users/:id/disable', requirePermission('users.manage'), disableUser);
router.post('/users/:id/enable', requirePermission('users.manage'), enableUser);
router.delete('/users/:id', requirePermission('users.manage'), deleteUser);

// ── Company Administration ───────────────────────────────────────────────────
router.get('/companies', requirePermission('users.read'), getCompanies);
router.get('/company-verifications', requirePermission('users.read'), getCompanyVerificationsList);
router.get('/company-verifications/documents/:documentId/view', requirePermission('users.read'), viewCompanyVerificationDocument);
router.get('/company-verifications/:id', requirePermission('users.read'), getCompanyVerificationAdmin);
router.post('/company-verifications/:id/approve', requirePermission('users.manage'), verifyCompany);
router.post('/company-verifications/:id/reject', requirePermission('users.manage'), rejectCompany);
router.post('/company-verifications/:id/request-information', requirePermission('users.manage'), requestInfoCompanyVerification);
router.post('/company-verifications/:id/resubmission', requirePermission('users.manage'), requestInfoCompanyVerification);

router.get('/companies/:id/verification', requirePermission('users.read'), getCompanyVerificationAdmin);
router.patch('/companies/:id/verification/approve', requirePermission('users.manage'), verifyCompany);
router.patch('/companies/:id/verification/request-information', requirePermission('users.manage'), requestInfoCompanyVerification);
router.patch('/companies/:id/verification/reject', requirePermission('users.manage'), rejectCompany);
// Support both PATCH and POST for company suspend (frontend compatibility)
router.patch('/companies/:id/suspend', requirePermission('users.manage'), suspendCompany);
router.post('/companies/:id/suspend', requirePermission('users.manage'), suspendCompany);
router.post('/companies/:id/activate', requirePermission('users.manage'), activateCompany);
router.patch('/companies/:id/activate', requirePermission('users.manage'), activateCompany);
router.get('/companies/:id/jobs', requirePermission('users.read'), getCompanyJobsAdmin);
router.get('/companies/:id/workers', requirePermission('users.read'), getCompanyWorkersAdmin);
router.get('/companies/:id/payments', requirePermission('users.read'), getCompanyPaymentsAdmin);

// ── Central Emergency Contacts Management ─────────────────────────────────────
router.get('/emergency-contacts', requirePermission('settings.manage'), getAdminEmergencyContacts);
router.post('/emergency-contacts', requirePermission('settings.manage'), createEmergencyContact);
router.put('/emergency-contacts/:id', requirePermission('settings.manage'), updateEmergencyContact);
router.patch('/emergency-contacts/:id/status', requirePermission('settings.manage'), toggleEmergencyContactStatus);

export default router;
