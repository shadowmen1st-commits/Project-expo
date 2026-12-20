import WorkerProfile from '../../models/WorkerProfile.js';
import WorkerWallet from '../../models/WorkerWallet.js';
import WorkerPayoutAccount from '../../models/WorkerPayoutAccount.js';
import WorkerPayout from '../../models/WorkerPayout.js';
import PayoutPolicy from '../../models/PayoutPolicy.js';
import DisputeCase from '../../models/DisputeCase.js';

const ACTIVE_PAYOUTS = ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'RESERVING', 'RESERVED', 'PROVIDER_SUBMITTED', 'QUEUED', 'PENDING', 'PROCESSING'];

const isValidPolicyNumber = value => Number.isSafeInteger(value) && value > 0;

const validatePayoutPolicy = policy => {
    if (!policy) return null;
    const valid =
        isValidPolicyNumber(policy.minimumPayoutPaise)
        && isValidPolicyNumber(policy.maximumPayoutPaise)
        && isValidPolicyNumber(policy.dailyPayoutLimitPaise)
        && isValidPolicyNumber(policy.monthlyPayoutLimitPaise)
        && isValidPolicyNumber(policy.maximumDailyRequests)
        && policy.minimumPayoutPaise <= policy.maximumPayoutPaise
        && policy.dailyPayoutLimitPaise >= policy.minimumPayoutPaise
        && policy.monthlyPayoutLimitPaise >= policy.minimumPayoutPaise
        && (!policy.effectiveFrom || !Number.isNaN(new Date(policy.effectiveFrom).getTime()))
        && (!policy.effectiveUntil || (!Number.isNaN(new Date(policy.effectiveUntil).getTime()) && new Date(policy.effectiveUntil).getTime() >= new Date(policy.effectiveFrom).getTime()));
    return valid ? null : 'PAYOUT_POLICY_INVALID';
};

export class WithdrawalEligibilityService {
    static async evaluate({ workerId, amountPaise, payoutAccountId, currency = 'INR', session = null, requestId = null }) {
        const opts = session ? { session } : {};
        const now = new Date();
        let policy = null;
        let policyLookupFailed = false;
        try {
            policy = await PayoutPolicy.findOne({
                isActive: true,
                effectiveFrom: { $lte: now },
                $or: [
                    { effectiveUntil: null },
                    { effectiveUntil: { $exists: false } },
                    { effectiveUntil: { $gte: now } },
                ],
            }, null, opts).sort({ effectiveFrom: -1 });
        } catch (error) {
            policyLookupFailed = true;
            console.error('[PAYOUT_POLICY_LOOKUP_FAILED]', {
                requestId,
                errorName: error?.name || 'UnknownError',
            });
        }
        const [profile, wallet, payoutAccount] = await Promise.all([
            WorkerProfile.findOne({ userId: workerId }, null, opts),
            WorkerWallet.findOne({ workerId }, null, opts),
            WorkerPayoutAccount.findById(payoutAccountId, null, opts),
        ]);
        const startDay = new Date(now); startDay.setHours(0, 0, 0, 0);
        const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const counted = [...ACTIVE_PAYOUTS, 'PROCESSED'];
        const [daily, monthly, lastPayout, activeDispute] = await Promise.all([
            WorkerPayout.aggregate([{ $match: { workerId: profile?.userId, requestedAt: { $gte: startDay }, status: { $in: counted } } }, { $group: { _id: null, amount: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]).session(session),
            WorkerPayout.aggregate([{ $match: { workerId: profile?.userId, requestedAt: { $gte: startMonth }, status: { $in: counted } } }, { $group: { _id: null, amount: { $sum: '$amountPaise' } } }]).session(session),
            WorkerPayout.findOne({ workerId, status: { $in: counted } }, null, opts).sort({ requestedAt: -1 }),
            DisputeCase.findOne({ workerId, status: { $in: ['OPEN', 'UNDER_REVIEW', 'EVIDENCE_REQUIRED', 'CUSTOMER_RESPONSE_REQUIRED', 'WORKER_RESPONSE_REQUIRED', 'RESOLUTION_PENDING'] } }, null, opts),
        ]);
        const dailyUsed = daily[0]?.amount || 0;
        const monthlyUsed = monthly[0]?.amount || 0;
        const reasons = [];
        let policyValid = false;
        if (policyLookupFailed) {
            reasons.push('PAYOUT_POLICY_LOOKUP_FAILED');
        } else if (!policy) {
            console.warn('[PAYOUT_POLICY_UNAVAILABLE]', {
                workerId: String(workerId),
                requestId,
                policyFound: false,
                failureCategory: 'MISSING_ACTIVE_POLICY',
            });
            reasons.push('PAYOUT_POLICY_UNAVAILABLE');
        } else {
            const policyError = validatePayoutPolicy(policy);
            if (policyError) reasons.push(policyError);
            else policyValid = true;
        }
        if (!profile || profile.verificationStatus !== 'APPROVED') reasons.push('KYC_REQUIRED');
        if (!payoutAccount || payoutAccount.workerId.toString() !== workerId.toString()) reasons.push('PAYOUT_ACCOUNT_NOT_OWNED');
        if (payoutAccount && payoutAccount.status !== 'ACTIVE') reasons.push('PAYOUT_ACCOUNT_NOT_ACTIVE');
        if (payoutAccount && (payoutAccount.verificationStatus !== 'VERIFIED' || payoutAccount.validationStatus !== 'VALID')) reasons.push('PAYOUT_ACCOUNT_NOT_VERIFIED');
        if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) reasons.push('INVALID_AMOUNT');
        if (currency !== 'INR' || wallet?.currency && wallet.currency !== currency) reasons.push('INVALID_CURRENCY');
        if (policyValid && amountPaise < policy.minimumPayoutPaise) reasons.push('PAYOUT_MINIMUM_NOT_MET');
        if (policyValid && amountPaise > policy.maximumPayoutPaise) reasons.push('ABOVE_MAXIMUM');
        if ((wallet?.outstandingCommissionPaise || 0) > 0) reasons.push('OUTSTANDING_COMMISSION_DUE');
        if ((wallet?.availableBalancePaise || 0) < amountPaise) reasons.push('INSUFFICIENT_AVAILABLE_BALANCE');
        if (activeDispute) reasons.push('ACTIVE_DISPUTE');
        if (policyValid && dailyUsed + amountPaise > policy.dailyPayoutLimitPaise) reasons.push('DAILY_LIMIT_EXCEEDED');
        if (policyValid && monthlyUsed + amountPaise > policy.monthlyPayoutLimitPaise) reasons.push('MONTHLY_LIMIT_EXCEEDED');
        if (policyValid && daily[0]?.count >= policy.maximumDailyRequests) reasons.push('DAILY_REQUEST_LIMIT_EXCEEDED');
        if (policyValid && policy?.coolDownMinutes > 0 && lastPayout && now - lastPayout.requestedAt < policy.coolDownMinutes * 60000) reasons.push('COOLDOWN_ACTIVE');
        return { allowed: reasons.length === 0, reasons, snapshot: { availableBalancePaise: wallet?.availableBalancePaise || 0, pendingBalancePaise: wallet?.pendingBalancePaise || 0, frozenBalancePaise: wallet?.frozenBalancePaise || 0, reservedBalancePaise: wallet?.reservedBalancePaise || 0, requestedAmountPaise: amountPaise, minimumPayoutPaise: policy?.minimumPayoutPaise || 0, maximumPayoutPaise: policy?.maximumPayoutPaise || 0, dailyUsedPaise: dailyUsed, monthlyUsedPaise: monthlyUsed, accountVerificationStatus: payoutAccount?.verificationStatus || 'NOT_STARTED', kycStatus: profile?.verificationStatus || 'DRAFT', policyId: policy?._id || null, calculatedAt: now } };
    }
}

export default WithdrawalEligibilityService;
