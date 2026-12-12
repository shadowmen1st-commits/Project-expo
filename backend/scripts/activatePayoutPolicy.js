import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import PayoutPolicy from '../src/models/PayoutPolicy.js';

dotenv.config();

export const REPOSITORY_PROPOSED_POLICY = Object.freeze({
    minimumPayoutPaise: 10000,
    maximumPayoutPaise: 500000,
    dailyPayoutLimitPaise: 200000,
    monthlyPayoutLimitPaise: 1000000,
    maximumDailyRequests: 3,
    settlementSchedule: 'T+1',
    manualReviewThresholdPaise: 200000,
    supportedModes: ['IMPS', 'NEFT', 'RTGS', 'UPI'],
    payoutAccountValidationRequired: true,
    KycRequired: true,
    coolDownMinutes: 0,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
});

export function buildPolicyPlan(policies, now = new Date()) {
    const effectiveActive = policies.filter(policy =>
        policy.isActive === true
        && new Date(policy.effectiveFrom).getTime() <= now.getTime()
        && (!policy.effectiveUntil || new Date(policy.effectiveUntil).getTime() >= now.getTime())
    );

    if (effectiveActive.length === 1) {
        return { action: 'NONE_EXISTING_EFFECTIVE_POLICY', effectiveActive };
    }
    if (effectiveActive.length > 1) {
        return { action: 'ABORT_MULTIPLE_EFFECTIVE_POLICIES', effectiveActive };
    }

    const exactInactive = policies.find(policy =>
        policy.isActive !== true
        && policy.minimumPayoutPaise === REPOSITORY_PROPOSED_POLICY.minimumPayoutPaise
        && policy.maximumPayoutPaise === REPOSITORY_PROPOSED_POLICY.maximumPayoutPaise
        && policy.dailyPayoutLimitPaise === REPOSITORY_PROPOSED_POLICY.dailyPayoutLimitPaise
        && policy.monthlyPayoutLimitPaise === REPOSITORY_PROPOSED_POLICY.monthlyPayoutLimitPaise
        && policy.maximumDailyRequests === REPOSITORY_PROPOSED_POLICY.maximumDailyRequests
        && new Date(policy.effectiveFrom).getTime() <= now.getTime()
        && (!policy.effectiveUntil || new Date(policy.effectiveUntil).getTime() >= now.getTime())
    );

    if (exactInactive) {
        return { action: 'ACTIVATE_EXISTING_EXACT_POLICY', policy: exactInactive, effectiveActive };
    }
    return { action: 'CREATE_PROPOSED_POLICY', effectiveActive };
}

const execute = process.argv.includes('--execute');
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || '';

async function main() {
    if (!uri) throw new Error('MONGODB_URI is required.');
    if (!execute) {
        await mongoose.connect(uri, dbName ? { dbName } : undefined);
        const policies = await PayoutPolicy.find({}).lean();
        const plan = buildPolicyPlan(policies);
        console.log(JSON.stringify({
            mode: 'DRY_RUN',
            database: mongoose.connection.name,
            effectiveActiveCount: plan.effectiveActive.length,
            action: plan.action,
            proposedPolicy: REPOSITORY_PROPOSED_POLICY,
            writeAllowed: false,
        }, null, 2));
        await mongoose.disconnect();
        return;
    }

    const confirmation = 'ACTIVATE_APPROVED_PAYOUT_POLICY';
    const approvedValues = '10000,500000,200000,1000000,3,200000,IMPS|NEFT|RTGS|UPI,T+1';
    if (process.env.PAYOUT_POLICY_EXECUTE_CONFIRM !== confirmation) {
        throw new Error(`Production write blocked. Set PAYOUT_POLICY_EXECUTE_CONFIRM=${confirmation}.`);
    }
    if (process.env.PAYOUT_POLICY_APPROVED_VALUES !== approvedValues) {
        throw new Error('Production write blocked. PAYOUT_POLICY_APPROVED_VALUES does not match the explicit approved value set.');
    }
    if (!process.env.PAYOUT_POLICY_APPROVED_BY || process.env.PAYOUT_POLICY_APPROVED_BY.trim().length < 3) {
        throw new Error('Production write blocked. PAYOUT_POLICY_APPROVED_BY is required.');
    }

    await mongoose.connect(uri, dbName ? { dbName } : undefined);
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const policies = await PayoutPolicy.find({}).session(session).lean();
            const plan = buildPolicyPlan(policies);
            if (plan.action === 'NONE_EXISTING_EFFECTIVE_POLICY') return;
            if (plan.action === 'ABORT_MULTIPLE_EFFECTIVE_POLICIES') {
                throw new Error('Production activation blocked: multiple currently effective active policies exist.');
            }

            if (plan.action === 'ACTIVATE_EXISTING_EXACT_POLICY') {
                await PayoutPolicy.updateOne(
                    { _id: plan.policy._id, isActive: { $ne: true } },
                    { $set: { isActive: true, updatedBy: process.env.PAYOUT_POLICY_APPROVED_BY } },
                    { session }
                );
            } else {
                await PayoutPolicy.create([{
                    ...REPOSITORY_PROPOSED_POLICY,
                    effectiveFrom: new Date(REPOSITORY_PROPOSED_POLICY.effectiveFrom),
                    isActive: true,
                    createdBy: process.env.PAYOUT_POLICY_APPROVED_BY,
                    updatedBy: process.env.PAYOUT_POLICY_APPROVED_BY,
                }], { session });
            }

            const now = new Date();
            const effectiveActive = await PayoutPolicy.find({
                isActive: true,
                effectiveFrom: { $lte: now },
                $or: [
                    { effectiveUntil: null },
                    { effectiveUntil: { $exists: false } },
                    { effectiveUntil: { $gte: now } },
                ],
            }).session(session).lean();
            if (effectiveActive.length !== 1) {
                throw new Error(`Production activation aborted: expected exactly one effective active policy, found ${effectiveActive.length}.`);
            }
        });
    } finally {
        await session.endSession();
        await mongoose.disconnect();
    }
}

const direct = process.argv[1]
    && import.meta.url === pathToFileURL(process.argv[1]).href;
if (direct) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
