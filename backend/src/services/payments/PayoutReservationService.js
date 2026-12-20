import mongoose from 'mongoose';
import crypto from 'crypto';
import WorkerPayout from '../../models/WorkerPayout.js';
import WorkerPayoutAccount from '../../models/WorkerPayoutAccount.js';
import WorkerWallet from '../../models/WorkerWallet.js';
import WithdrawalEligibilityService from './WithdrawalEligibilityService.js';
import LedgerPostingService from './LedgerPostingService.js';
import AuditLog from '../../models/AuditLog.js';
import Notification from '../../models/Notification.js';

const fail = (code, statusCode = 400, message = 'Withdrawal request could not be completed.') =>
    Object.assign(new Error(message), { errorCode: code, statusCode });

const eligibilityError = (eligibility, requestMeta = {}) => {
    const reasons = Array.isArray(eligibility.reasons) ? eligibility.reasons : [];
    const priority = [
        ['PAYOUT_ACCOUNT_NOT_ACTIVE', 'PAYOUT_ACCOUNT_NOT_ACTIVE', 409],
        ['PAYOUT_ACCOUNT_NOT_VERIFIED', 'PAYOUT_ACCOUNT_NOT_VERIFIED', 409],
        ['PAYOUT_ACCOUNT_NOT_OWNED', 'PAYOUT_ACCOUNT_NOT_OWNED', 403],
        ['KYC_REQUIRED', 'KYC_REQUIRED', 403],
        ['INVALID_AMOUNT', 'INVALID_AMOUNT', 400],
        ['INVALID_CURRENCY', 'INVALID_CURRENCY', 400],
        ['PAYOUT_MINIMUM_NOT_MET', 'PAYOUT_MINIMUM_NOT_MET', 400],
        ['OUTSTANDING_COMMISSION_DUE', 'OUTSTANDING_COMMISSION_DUE', 409],
        ['INSUFFICIENT_AVAILABLE_BALANCE', 'INSUFFICIENT_AVAILABLE_BALANCE', 409],
        ['PAYOUT_POLICY_UNAVAILABLE', 'PAYOUT_POLICY_UNAVAILABLE', 503],
        ['PAYOUT_POLICY_LOOKUP_FAILED', 'PAYOUT_POLICY_LOOKUP_FAILED', 503],
        ['PAYOUT_POLICY_INVALID', 'PAYOUT_POLICY_INVALID', 503],
        ['ABOVE_MAXIMUM', 'PAYOUT_MAXIMUM_EXCEEDED', 400],
        ['ACTIVE_DISPUTE', 'ACTIVE_DISPUTE', 409],
        ['DAILY_LIMIT_EXCEEDED', 'DAILY_LIMIT_EXCEEDED', 409],
        ['MONTHLY_LIMIT_EXCEEDED', 'MONTHLY_LIMIT_EXCEEDED', 409],
        ['DAILY_REQUEST_LIMIT_EXCEEDED', 'DAILY_REQUEST_LIMIT_EXCEEDED', 409],
        ['COOLDOWN_ACTIVE', 'COOLDOWN_ACTIVE', 409],
    ];
    const matched = priority.find(([reason]) => reasons.includes(reason));
    const code = matched ? matched[1] : 'ELIGIBILITY_FAILED';
    const statusCode = matched ? matched[2] : 400;
    const messages = {
        PAYOUT_ACCOUNT_NOT_ACTIVE: 'This payout account is not active.',
        PAYOUT_ACCOUNT_NOT_VERIFIED: 'Payout account verification is pending.',
        PAYOUT_ACCOUNT_NOT_OWNED: 'This payout account is not owned by the worker.',
        KYC_REQUIRED: 'Worker verification must be approved before requesting payout.',
        PAYOUT_MINIMUM_NOT_MET: 'The payout amount is below the minimum allowed.',
        OUTSTANDING_COMMISSION_DUE: 'Outstanding company commission must be settled before requesting a payout.',
        INSUFFICIENT_AVAILABLE_BALANCE: 'The payout amount exceeds your available balance.',
        INVALID_AMOUNT: 'Enter a valid payout amount.',
        INVALID_CURRENCY: 'Only INR payouts are supported.',
        PAYOUT_POLICY_UNAVAILABLE: 'Payout eligibility is temporarily unavailable.',
        PAYOUT_POLICY_LOOKUP_FAILED: 'Payout eligibility is temporarily unavailable.',
        PAYOUT_POLICY_INVALID: 'Payout eligibility is temporarily unavailable.',
        PAYOUT_MAXIMUM_EXCEEDED: 'The payout amount exceeds the maximum allowed.',
        ACTIVE_DISPUTE: 'Payout requests are unavailable while an active dispute exists.',
        DAILY_LIMIT_EXCEEDED: 'The daily payout limit has been reached.',
        MONTHLY_LIMIT_EXCEEDED: 'The monthly payout limit has been reached.',
        DAILY_REQUEST_LIMIT_EXCEEDED: 'The maximum number of payout requests for today has been reached.',
        COOLDOWN_ACTIVE: 'Please wait before requesting another payout.',
        ELIGIBILITY_FAILED: 'Withdrawal request could not be completed.',
    };
    console.warn('[PAYOUT_ELIGIBILITY_REJECTED]', {
        requestId: requestMeta.requestId || null,
        reasons,
        selectedErrorCode: code,
    });
    return Object.assign(fail(code, statusCode, messages[code]), { reasons });
};

export class PayoutReservationService {
    static async createWithdrawalRequest({ workerId, payoutAccountId, amountPaise, preferredMode, currency = 'INR', idempotencyKey, requestMeta = {} }) {
        if (typeof idempotencyKey !== 'string' || idempotencyKey.length > 100) {
            idempotencyKey = `LEGACY:${payoutAccountId}:${amountPaise}:${preferredMode || 'IMPS'}`;
        }
        const internalKey = `PAYOUT_REQ:${workerId}:${idempotencyKey}`;
        const fingerprint = crypto.createHash('sha256').update(`${workerId}:${payoutAccountId}:${amountPaise}:${currency}:${preferredMode || 'IMPS'}`).digest('hex');
        const prior = await WorkerPayout.findOne({ idempotencyKey: internalKey });
        if (prior) {
            if (prior.requestFingerprint !== fingerprint) throw fail('IDEMPOTENCY_CONFLICT', 409);
            return prior;
        }
        const eligibility = await WithdrawalEligibilityService.evaluate({ workerId, amountPaise, payoutAccountId, currency, requestId: requestMeta.requestId });
        if (!eligibility.allowed) throw eligibilityError(eligibility, requestMeta);
        const account = await WorkerPayoutAccount.findById(payoutAccountId);
        try {
            const payout = await WorkerPayout.create({ payoutNumber: `PAYOUT-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, workerId, payoutAccountId, provider: account.provider, amountPaise, currency, status: 'REQUESTED', source: 'WORKER_REQUEST', mode: preferredMode || 'IMPS', purpose: 'Worker withdrawal', narrationSafe: 'Worker withdrawal request', idempotencyKey: internalKey, requestFingerprint: fingerprint, availableBalanceSnapshotPaise: eligibility.snapshot.availableBalancePaise, reservedBalanceSnapshotPaise: eligibility.snapshot.reservedBalancePaise, feeAmountPaise: 0, taxAmountPaise: 0, netTransferAmountPaise: amountPaise });
            await AuditLog.create({ actor: workerId, action: 'PAYOUT_REQUESTED', resourceType: 'WorkerPayout', resourceId: payout._id.toString(), beforeSnapshot: {}, afterSnapshot: { status: payout.status, amountPaise }, requestId: requestMeta.requestId });
            await Notification.create({ recipientId: workerId, title: 'Withdrawal Requested', message: 'Your withdrawal request has been received.', type: 'INFO', idempotencyKey: `payout-request-${payout._id}` });
            return payout;
        } catch (error) {
            if (error.code === 11000) {
                const raced = await WorkerPayout.findOne({ idempotencyKey: internalKey });
                if (raced?.requestFingerprint === fingerprint) return raced;
                throw fail('IDEMPOTENCY_CONFLICT', 409);
            }
            throw error;
        }
    }

    static async reserveFunds(payout, requestMeta = {}) {
        const session = await mongoose.startSession();
        let result;
        try {
            await session.withTransaction(async () => {
                const current = await WorkerPayout.findOneAndUpdate({ _id: payout._id, status: { $in: ['REQUESTED', 'APPROVED'] } }, { $set: { status: 'RESERVING' } }, { new: true, session });
                if (!current) {
                    const existing = await WorkerPayout.findById(payout._id).session(session);
                    result = { success: false, reason: existing?.status === 'RESERVED' ? 'ALREADY_RESERVED' : 'INVALID_STATUS', payout: existing };
                    return;
                }
                if (requestMeta.failAfter === 'status') throw fail('INJECTED_FAILURE');
                const eligibility = await WithdrawalEligibilityService.evaluate({ workerId: current.workerId, amountPaise: current.amountPaise, payoutAccountId: current.payoutAccountId, currency: current.currency, session, requestId: requestMeta.requestId });
                if (!eligibility.allowed) throw eligibilityError(eligibility, requestMeta);
                const wallet = await WorkerWallet.findOne({ workerId: current.workerId }).session(session);
                if (!wallet || wallet.availableBalancePaise < current.amountPaise) throw fail('INSUFFICIENT_AVAILABLE_BALANCE', 409);
                if (requestMeta.failAfter === 'eligibility') throw fail('INJECTED_FAILURE');
                const ledger = await LedgerPostingService.postTransaction({ transactionType: 'WORKER_PAYOUT_RESERVATION', businessEvent: 'WORKER_PAYOUT_RESERVATION', referenceType: 'WorkerPayout', referenceId: current._id, workerId: current.workerId, idempotencyKey: `PAYOUT_RESERVE:${current._id}`, description: `Reserve funds for payout ${current.payoutNumber}`, entries: [{ code: 'WORKER_EARNINGS_AVAILABLE', ownerType: 'WORKER', ownerId: current.workerId, direction: 'DEBIT', amountPaise: current.amountPaise, description: 'Reserve payout funds' }, { code: 'WORKER_PAYOUT_RESERVED', ownerType: 'WORKER', ownerId: current.workerId, direction: 'CREDIT', amountPaise: current.amountPaise, description: 'Reserve payout funds' }], session, requestId: requestMeta.requestId });
                if (requestMeta.failAfter === 'ledger') throw fail('INJECTED_FAILURE');
                const updated = await WorkerPayout.findByIdAndUpdate(current._id, { status: 'RESERVED', reservedAt: new Date(), ledgerReservationTransactionId: ledger.transaction._id }, { new: true, session });
                if (requestMeta.failAfter === 'payout') throw fail('INJECTED_FAILURE');
                await AuditLog.create([{ actor: requestMeta.actorId || current.workerId, action: 'PAYOUT_RESERVED', resourceType: 'WorkerPayout', resourceId: current._id.toString(), beforeSnapshot: { status: payout.status }, afterSnapshot: { status: 'RESERVED', ledgerReservationTransactionId: ledger.transaction._id.toString() }, requestId: requestMeta.requestId }], { session });
                if (requestMeta.failAfter === 'audit') throw fail('INJECTED_FAILURE');
                result = { success: true, payout: updated };
            });
            return result;
        } finally { await session.endSession(); }
    }
}

export default PayoutReservationService;
