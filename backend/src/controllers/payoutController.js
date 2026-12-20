import WorkerPayoutAccount from '../models/WorkerPayoutAccount.js';
import WorkerPayout from '../models/WorkerPayout.js';
import PayoutAccountService from '../services/payments/PayoutAccountService.js';
import WithdrawalEligibilityService from '../services/payments/WithdrawalEligibilityService.js';
import PayoutReservationService from '../services/payments/PayoutReservationService.js';
import PayoutProcessingService from '../services/payments/PayoutProcessingService.js';
import PayoutStateService from '../services/payments/PayoutStateService.js';
import PayoutReconciliationService from '../services/payments/PayoutReconciliationService.js';
import AuditLog from '../models/AuditLog.js';
import Notification from '../models/Notification.js';
import WorkerProfile from '../models/WorkerProfile.js';
import { isWorkerFullyVerified } from '../utils/workerVerificationStages.js';

const getStandardizedPayoutDisplayStatus = (payout) => {
    const status = String(payout?.status || '').toUpperCase();
    const transferConfirmed = Boolean(
        payout?.transferConfirmed ||
        (status === 'PROCESSED' && (
            (payout?.paymentMethod === 'PROVIDER' && payout?.providerPayoutId) ||
            payout?.utr ||
            payout?.transferReference
        ))
    );
    if (status === 'PROCESSED') {
        return transferConfirmed ? 'Paid' : 'Processed – Awaiting Payment Confirmation';
    }
    if (status === 'REQUESTED' || status === 'UNDER_REVIEW') return 'Requested';
    if (status === 'APPROVED' || status === 'RESERVING' || status === 'RESERVED') return 'Approved';
    if (['PROVIDER_SUBMITTED', 'QUEUED', 'PENDING', 'PROCESSING'].includes(status)) return 'Processing';
    if (status === 'FAILED') return 'Failed';
    if (status === 'REVERSED') return 'Reversed';
    if (status === 'CANCELLED') return 'Cancelled';
    if (status === 'REJECTED') return 'Rejected';
    if (status === 'MANUAL_REVIEW') return 'Manual Review';
    return status || 'Unknown';
};

const toSafePayoutDto = (value) => {
    const payout = value?.toObject ? value.toObject() : value;
    if (!payout) return payout;
    const { ledgerReservationTransactionId, ledgerProcessedTransactionId, ledgerFailureReleaseTransactionId, ledgerReversalTransactionId, ledgerCancellationTransactionId, requestFingerprint, providerIdempotencyKey, metadata, ...safe } = payout;
    safe.amount = safe.amountPaise;
    safe.userId = safe.workerId;
    safe.utr = safe.utr || safe.transferReference || null;
    safe.transferReference = safe.transferReference || safe.utr || null;
    safe.transferConfirmed = Boolean(
        safe.transferConfirmed ||
        (safe.status === 'PROCESSED' && (
            (safe.paymentMethod === 'PROVIDER' && safe.providerPayoutId) ||
            safe.utr ||
            safe.transferReference
        ))
    );
    safe.displayStatus = getStandardizedPayoutDisplayStatus(safe);
    return safe;
};

export const createWorkerPayoutAccount = async (req, res, next) => {
    try {
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'UNAUTHORIZED',
                message: 'Your account must be APPROVED to register payout accounts.'
            });
        }
        const account = await PayoutAccountService.createAccount({ workerId: req.user.userId, ...req.body, requestMeta: { actorId: req.user.userId, requestId: req.requestId } });
        res.status(201).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const listWorkerPayoutAccounts = async (req, res, next) => {
    try {
        const accounts = await WorkerPayoutAccount.find({ workerId: req.user.userId }).sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: await Promise.all(accounts.map((account) => PayoutAccountService.toSafeDto(account))) });
    } catch (error) { next(error); }
};

export const getWorkerPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findOne({ _id: req.params.id, workerId: req.user.userId });
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const setDefaultWorkerPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findOne({ _id: req.params.id, workerId: req.user.userId });
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        if (account.status !== 'ACTIVE') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_ACTIVE', message: 'Only active payout accounts can be set as default.' });
        }
        if (account.verificationStatus !== 'VERIFIED' || account.validationStatus !== 'VALID') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_VERIFIED', message: 'Payout account verification is pending.' });
        }
        await WorkerPayoutAccount.updateMany({ workerId: req.user.userId }, { isDefault: false });
        account.isDefault = true;
        await account.save();
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const validateWorkerPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findOne({ _id: req.params.id, workerId: req.user.userId });
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        if (account.verificationStatus === 'VERIFIED') {
            return res.status(409).json({ success: false, errorCode: 'VERIFIED_ACCOUNT_IMMUTABLE', message: 'Verified payout account details cannot be changed. Re-verification is required.' });
        }
        account.verificationStatus = 'UNDER_REVIEW';
        account.validationStatus = 'PENDING';
        await account.save();
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const disableWorkerPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findOneAndUpdate({ _id: req.params.id, workerId: req.user.userId }, { status: 'DISABLED', disabledAt: new Date() }, { new: true });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const createWorkerPayout = async (req, res, next) => {
    try {
        const workerProfile = await WorkerProfile.findOne({ userId: req.user.userId });
        if (!isWorkerFullyVerified(workerProfile)) {
            return res.status(403).json({
                statusCode: 403,
                errorCode: 'UNAUTHORIZED',
                message: 'Your account must be APPROVED to request withdrawals.'
            });
        }
        const { providerIdempotencyKey, providerPayoutId, status, ...body } = req.body;
        const payout = await PayoutReservationService.createWithdrawalRequest({ workerId: req.user.userId, ...body, idempotencyKey: req.headers['idempotency-key'], requestMeta: { actorId: req.user.userId, requestId: req.requestId } });
        const reservation = await PayoutReservationService.reserveFunds(payout, { actorId: req.user.userId, requestId: req.requestId });
        if (reservation.reason === 'ALREADY_RESERVED') {
            return res.status(201).json({ success: true, data: toSafePayoutDto(reservation.payout) });
        }
        if (!reservation.success) {
            const error = new Error('Payout reservation could not be completed.');
            error.statusCode = reservation.reason === 'INSUFFICIENT_AVAILABLE_BALANCE' ? 409 : 400;
            error.errorCode = reservation.reason || 'PAYOUT_RESERVATION_FAILED';
            throw error;
        }
        res.status(201).json({ success: true, data: toSafePayoutDto(reservation.payout) });
    } catch (error) { next(error); }
};

export const listWorkerPayouts = async (req, res, next) => {
    try {
        const payouts = await WorkerPayout.find({ workerId: req.user.userId }).sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: payouts.map(toSafePayoutDto) });
    } catch (error) { next(error); }
};

export const getWorkerPayout = async (req, res, next) => {
    try {
        const payout = await WorkerPayout.findOne({ _id: req.params.id, workerId: req.user.userId });
        if (!payout) return res.status(404).json({ success: false, message: 'Payout not found.' });
        res.status(200).json({ success: true, data: toSafePayoutDto(payout) });
    } catch (error) { next(error); }
};

export const listAdminPayoutAccounts = async (req, res, next) => {
    try {
        const query = {};
        if (req.query.status === 'AWAITING_VERIFICATION') {
            query.verificationStatus = { $in: ['PENDING', 'UNDER_REVIEW', 'REQUIRES_UPDATE'] };
        } else if (req.query.status) {
            query.verificationStatus = req.query.status;
        }
        const accounts = await WorkerPayoutAccount.find(query).populate('workerId', 'name email').sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: await Promise.all(accounts.map((account) => PayoutAccountService.toSafeDto(account))) });
    } catch (error) { next(error); }
};

export const getAdminPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findById(req.params.id).populate('workerId', 'name email');
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const approveAdminPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findById(req.params.id);
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        if (account.status !== 'ACTIVE') return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_ACTIVE', message: 'Inactive payout accounts cannot be approved.' });
        const beforeStatus = account.verificationStatus;
        account.verificationStatus = 'VERIFIED';
        account.validationStatus = 'VALID';
        account.verifiedAt = new Date();
        account.rejectionReasonSafe = undefined;
        account.rejectedAt = undefined;
        await account.save();
        await AuditLog.create({ actor: req.user.userId, action: 'PAYOUT_ACCOUNT_APPROVED', resourceType: 'WorkerPayoutAccount', resourceId: account._id.toString(), beforeSnapshot: { verificationStatus: beforeStatus }, afterSnapshot: { verificationStatus: account.verificationStatus }, requestId: req.requestId });
        await Notification.create({
            recipientId: account.workerId,
            title: 'Payout Account Approved',
            message: 'Your payout account was approved and can now be used for withdrawals.',
            type: 'SUCCESS',
            idempotencyKey: `payout-account-approved-${account._id}`,
        });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const rejectAdminPayoutAccount = async (req, res, next) => {
    try {
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        if (reason.length < 3) {
            return res.status(400).json({ success: false, errorCode: 'REJECTION_REASON_REQUIRED', message: 'Rejection reason (at least 3 characters) is required.' });
        }
        const account = await WorkerPayoutAccount.findById(req.params.id);
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        if (account.verificationStatus === 'VERIFIED') {
            return res.status(409).json({ success: false, errorCode: 'VERIFIED_ACCOUNT_IMMUTABLE', message: 'Verified payout account details cannot be changed.' });
        }
        const beforeStatus = account.verificationStatus;
        account.verificationStatus = 'REJECTED';
        account.validationStatus = 'INVALID';
        account.rejectedAt = new Date();
        account.rejectionReasonSafe = reason;
        account.isDefault = false;
        await account.save();
        await AuditLog.create({ actor: req.user.userId, action: 'PAYOUT_ACCOUNT_REJECTED', resourceType: 'WorkerPayoutAccount', resourceId: account._id.toString(), beforeSnapshot: { verificationStatus: beforeStatus }, afterSnapshot: { verificationStatus: account.verificationStatus }, requestId: req.requestId });
        await Notification.create({
            recipientId: account.workerId,
            title: 'Payout Account Rejected',
            message: `Your payout account was rejected: ${reason}`,
            type: 'WARNING',
            idempotencyKey: `payout-account-rejected-${account._id}`,
        });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const revalidateAdminPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findById(req.params.id);
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        if (account.verificationStatus === 'VERIFIED') {
            return res.status(409).json({ success: false, errorCode: 'VERIFIED_ACCOUNT_IMMUTABLE', message: 'Verified payout account details cannot be changed.' });
        }
        account.verificationStatus = 'UNDER_REVIEW';
        account.validationStatus = 'PENDING';
        await account.save();
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const blockAdminPayoutAccount = async (req, res, next) => {
    try {
        const account = await WorkerPayoutAccount.findByIdAndUpdate(req.params.id, { status: 'BLOCKED', verificationStatus: 'REJECTED' }, { new: true });
        res.status(200).json({ success: true, data: await PayoutAccountService.toSafeDto(account) });
    } catch (error) { next(error); }
};

export const listAdminPayouts = async (req, res, next) => {
    try {
        const payouts = await WorkerPayout.find().populate('workerId', 'name email').sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: payouts.map(toSafePayoutDto) });
    } catch (error) { next(error); }
};

export const getAdminPayout = async (req, res, next) => {
    try {
        const payout = await WorkerPayout.findById(req.params.id);
        if (!payout) return res.status(404).json({ success: false, message: 'Payout not found.' });
        res.status(200).json({ success: true, data: toSafePayoutDto(payout) });
    } catch (error) { next(error); }
};

export const approveAdminPayout = async (req, res, next) => {
    try {
        const payout = await PayoutStateService.transition({ _id: req.params.id }, 'APPROVED', { actorId: req.user.userId, requestId: req.requestId });
        if (!payout.success) return res.status(409).json({ success: false, errorCode: 'PAYOUT_STATE_CONFLICT', message: 'Payout cannot be approved from its current state.', data: payout });
        res.status(200).json({ success: true, data: toSafePayoutDto(payout.payout) });
    } catch (error) { next(error); }
};

export const rejectAdminPayout = async (req, res, next) => {
    try {
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        if (!reason || reason.length < 3) {
            return res.status(400).json({ success: false, errorCode: 'REJECTION_REASON_REQUIRED', message: 'Rejection reason (at least 3 characters) is required.' });
        }
        const payout = await PayoutStateService.transition({ _id: req.params.id }, 'REJECTED', { actorId: req.user.userId, requestId: req.requestId, reason });
        res.status(200).json({ success: true, data: toSafePayoutDto(payout.payout) });
    } catch (error) { next(error); }
};

export const markAdminPayoutPaid = async (req, res, next) => {
    try {
        const paymentMethod = req.body?.paymentMethod;
        if (paymentMethod !== undefined && paymentMethod !== 'MANUAL') {
            return res.status(400).json({ success: false, errorCode: 'INVALID_PAYMENT_METHOD', message: 'Manual payouts require paymentMethod MANUAL.' });
        }
        const processedAt = new Date();
        let payoutRecord = await WorkerPayout.findById(req.params.id);
        if (!payoutRecord) return res.status(404).json({ success: false, message: 'Payout not found.' });
        if (payoutRecord.status === 'PROCESSED') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ALREADY_PROCESSED', message: 'This payout has already been processed.' });
        }
        if (!['APPROVED', 'RESERVED'].includes(payoutRecord.status)) {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_NOT_RESERVABLE', message: 'Payout must be approved and reserved before manual payment.' });
        }
        const payoutAccount = await WorkerPayoutAccount.findById(payoutRecord.payoutAccountId);
        if (!payoutAccount) return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_FOUND', message: 'The payout account associated with this payout was not found.' });
        if (payoutAccount.workerId.toString() !== payoutRecord.workerId.toString()) {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_OWNED', message: 'The payout account is not owned by the payout worker.' });
        }
        if (payoutAccount.status !== 'ACTIVE') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_ACTIVE', message: 'The payout account is not active.' });
        }
        if (payoutAccount.verificationStatus !== 'VERIFIED' || payoutAccount.validationStatus !== 'VALID') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_ACCOUNT_NOT_VERIFIED', message: 'Payout account verification is pending.' });
        }
        if (payoutRecord.status === 'APPROVED') {
            const reservation = await PayoutReservationService.reserveFunds(payoutRecord, { actorId: req.user.userId, requestId: req.requestId });
            if (!reservation.success) return res.status(409).json({ success: false, errorCode: 'PAYOUT_RESERVATION_FAILED', message: 'Payout funds could not be reserved.', data: reservation });
            payoutRecord = reservation.payout;
        }
        if (payoutRecord.status !== 'RESERVED') {
            return res.status(409).json({ success: false, errorCode: 'PAYOUT_NOT_RESERVABLE', message: 'Payout must be approved and reserved before manual payment.' });
        }
        const rawUtr = typeof req.body?.utr === 'string' ? req.body.utr.trim() : '';
        const rawTransferRef = typeof req.body?.transferReference === 'string' ? req.body.transferReference.trim() : '';
        const transferReference = rawTransferRef || rawUtr || undefined;
        const payout = await PayoutStateService.transition(
            { _id: req.params.id },
            'PROCESSED',
            {
                actorId: req.user.userId,
                requestId: req.requestId,
                manual: true,
                providerVerified: true,
                amountPaise: payoutRecord.amountPaise,
                currency: payoutRecord.currency,
                processedAt,
                paymentDate: processedAt,
                utr: transferReference,
                transferReference,
                proofUrl: typeof req.body?.proofUrl === 'string' ? req.body.proofUrl.trim() : undefined,
            }
        );
        if (!payout.success) {
            return res.status(409).json({ success: false, errorCode: payout.reason === 'ALREADY_PROCESSED' ? 'PAYOUT_ALREADY_PROCESSED' : 'PAYOUT_STATE_CONFLICT', message: payout.reason === 'ALREADY_PROCESSED' ? 'This payout has already been processed.' : 'Payout cannot be marked paid from its current state.' });
        }
        res.status(200).json({ success: true, data: toSafePayoutDto(payout.payout) });
    } catch (error) { next(error); }
};

export const confirmAdminPayoutPayment = async (req, res, next) => {
    try {
        const confirmed = req.body?.confirmed === true;
        if (!confirmed) {
            return res.status(400).json({
                success: false,
                errorCode: 'CONFIRMATION_REQUIRED',
                message: 'Payment confirmation checkbox must be checked.',
            });
        }
        const rawUtr = typeof req.body?.utr === 'string' ? req.body.utr.trim() : '';
        const rawTransferRef = typeof req.body?.transferReference === 'string' ? req.body.transferReference.trim() : '';
        const transferReference = rawTransferRef || rawUtr;
        if (!transferReference || transferReference.length < 4) {
            return res.status(400).json({
                success: false,
                errorCode: 'UTR_REQUIRED',
                message: 'A valid UTR or bank/UPI transfer reference (at least 4 characters) is required.',
            });
        }

        const payoutRecord = await WorkerPayout.findById(req.params.id);
        if (!payoutRecord) {
            return res.status(404).json({ success: false, errorCode: 'PAYOUT_NOT_FOUND', message: 'Payout not found.' });
        }
        if (['FAILED', 'REVERSED', 'CANCELLED', 'REJECTED'].includes(payoutRecord.status)) {
            return res.status(409).json({
                success: false,
                errorCode: 'INVALID_PAYOUT_STATUS',
                message: 'Failed, reversed, cancelled, or rejected payouts cannot be confirmed as paid.',
            });
        }
        if (payoutRecord.status !== 'PROCESSED') {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_NOT_PROCESSED',
                message: 'Only processed payouts awaiting confirmation can be confirmed.',
            });
        }
        if (payoutRecord.transferConfirmed) {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_ALREADY_CONFIRMED',
                message: 'This payout transfer has already been confirmed.',
            });
        }

        const payoutAccount = await WorkerPayoutAccount.findById(payoutRecord.payoutAccountId);
        if (!payoutAccount) {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_ACCOUNT_NOT_FOUND',
                message: 'The payout account associated with this payout was not found.',
            });
        }
        if (payoutAccount.workerId.toString() !== payoutRecord.workerId.toString()) {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_ACCOUNT_NOT_OWNED',
                message: 'The payout account is not owned by the payout worker.',
            });
        }
        if (payoutAccount.status !== 'ACTIVE' || payoutAccount.verificationStatus !== 'VERIFIED' || payoutAccount.validationStatus !== 'VALID') {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_ACCOUNT_NOT_VERIFIED',
                message: 'Payout account must be active, verified, and valid.',
            });
        }

        const now = new Date();
        const updated = await WorkerPayout.findOneAndUpdate(
            {
                _id: payoutRecord._id,
                status: 'PROCESSED',
                transferConfirmed: { $ne: true },
            },
            {
                $set: {
                    transferConfirmed: true,
                    transferConfirmedAt: now,
                    utr: transferReference,
                    transferReference,
                    statusDetailsSafe: `Transfer confirmed (Ref/UTR: ${transferReference})`,
                },
            },
            { new: true }
        );
        if (!updated) {
            return res.status(409).json({
                success: false,
                errorCode: 'PAYOUT_ALREADY_CONFIRMED',
                message: 'This payout transfer has already been confirmed.',
            });
        }

        await AuditLog.create({
            actor: req.user.userId,
            action: 'PAYOUT_TRANSFER_CONFIRMED',
            resourceType: 'WorkerPayout',
            resourceId: updated._id.toString(),
            beforeSnapshot: { status: payoutRecord.status, transferConfirmed: false },
            afterSnapshot: { status: updated.status, transferConfirmed: true, transferConfirmedAt: now, utr: transferReference },
            requestId: req.requestId,
        });
        await Notification.create({
            recipientId: updated.workerId,
            title: 'Payout Paid',
            message: `Your payout ${updated.payoutNumber} has been paid (UTR/Ref: ${transferReference}).`,
            type: 'SUCCESS',
            idempotencyKey: `payout-transfer-confirmed-${updated._id}`,
        });

        res.status(200).json({ success: true, data: toSafePayoutDto(updated) });
    } catch (error) { next(error); }
};

export const processAdminPayout = async (req, res, next) => {
    try {
        const payout = await WorkerPayout.findById(req.params.id);
        const result = await PayoutProcessingService.processPayout(payout, { actorId: req.user.userId, requestId: req.requestId });
        res.status(200).json({ success: true, data: result.payout });
    } catch (error) { next(error); }
};

export const cancelAdminPayout = async (req, res, next) => {
    try {
        const payout = await PayoutStateService.transition({ _id: req.params.id }, 'CANCELLED', { actorId: req.user.userId, requestId: req.requestId });
        res.status(200).json({ success: true, data: toSafePayoutDto(payout.payout) });
    } catch (error) { next(error); }
};

export const reconcileAdminPayout = async (req, res, next) => {
    try {
        const payout = await WorkerPayout.findById(req.params.id);
        const result = await PayoutReconciliationService.runReconciliation();
        res.status(200).json({ success: true, data: { payout, result } });
    } catch (error) { next(error); }
};

export const getAdminPayoutReconciliation = async (req, res, next) => { try { const result = await PayoutReconciliationService.runReconciliation(); res.status(200).json({ success: true, data: result }); } catch (error) { next(error); } };
export const runAdminPayoutReconciliation = async (req, res, next) => { try { const result = await PayoutReconciliationService.runReconciliation(); res.status(200).json({ success: true, data: result }); } catch (error) { next(error); } };
export const getAdminPayoutReconciliationIssues = async (req, res, next) => { try { const result = await PayoutReconciliationService.runReconciliation(); res.status(200).json({ success: true, data: result.issues }); } catch (error) { next(error); } };
export const repairAdminPayoutReconciliation = async (req, res, next) => { try { const result = await PayoutReconciliationService.runReconciliation(); res.status(200).json({ success: true, data: result }); } catch (error) { next(error); } };
