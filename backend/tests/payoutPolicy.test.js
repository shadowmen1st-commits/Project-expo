import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import WithdrawalEligibilityService from '../src/services/payments/WithdrawalEligibilityService.js';
import PayoutPolicy from '../src/models/PayoutPolicy.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import WorkerWallet from '../src/models/WorkerWallet.js';
import WorkerPayoutAccount from '../src/models/WorkerPayoutAccount.js';

let passed = 0;
let failed = 0;

const test = async (name, fn) => {
    try {
        await fn();
        console.log(`PASS ${name}`);
        passed += 1;
    } catch (err) {
        console.error(`FAIL ${name}: ${err.message}`);
        failed += 1;
    }
};

async function main() {
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    try {
        const workerId = new mongoose.Types.ObjectId();
        await WorkerProfile.create({ userId: workerId, verificationStatus: 'APPROVED' });
        await WorkerWallet.create({ workerId, availableBalancePaise: 135000, currency: 'INR' });
        const account = await WorkerPayoutAccount.create({
            workerId,
            accountType: 'VPA',
            displayName: 'Test UPI',
            beneficiaryName: 'Test Worker',
            fingerprint: 'test_fp_1',
            status: 'ACTIVE',
            verificationStatus: 'VERIFIED',
            validationStatus: 'VALID',
            encryptedVpa: 'enc_vpa',
            maskedVpa: 'test@upi',
            keyVersion: 1,
        });

        await test('1. Missing policy returns PAYOUT_POLICY_UNAVAILABLE', async () => {
            await PayoutPolicy.deleteMany({});
            const res = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.equal(res.allowed, false);
            assert.ok(res.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));
        });

        await test('2. Inactive policy returns PAYOUT_POLICY_UNAVAILABLE', async () => {
            await PayoutPolicy.create({
                isActive: false,
                effectiveFrom: new Date(),
                minimumPayoutPaise: 10000,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 500000,
                monthlyPayoutLimitPaise: 2000000,
                maximumDailyRequests: 5,
            });
            const res = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.equal(res.allowed, false);
            assert.ok(res.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));
        });

        await test('3. Active policy allows eligible ₹135 withdrawal', async () => {
            await PayoutPolicy.create({
                isActive: true,
                effectiveFrom: new Date(),
                minimumPayoutPaise: 10000,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 500000,
                monthlyPayoutLimitPaise: 2000000,
                maximumDailyRequests: 5,
            });
            const res = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.equal(res.allowed, true, JSON.stringify(res.reasons));
            assert.equal(res.reasons.length, 0);
        });

        await test('4. Database lookup failure is distinct from missing policy', async () => {
            await PayoutPolicy.deleteMany({});
            const originalFindOne = PayoutPolicy.findOne;
            PayoutPolicy.findOne = () => ({
                sort: () => Promise.reject(new Error('simulated database lookup failure')),
            });
            try {
                const res = await WithdrawalEligibilityService.evaluate({
                    workerId,
                    amountPaise: 13500,
                    payoutAccountId: account._id,
                });
                assert.equal(res.allowed, false);
                assert.ok(res.reasons.includes('PAYOUT_POLICY_LOOKUP_FAILED'));
                assert.ok(!res.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));
            } finally {
                PayoutPolicy.findOne = originalFindOne;
            }
        });

        await test('5. Invalid active policy is rejected safely', async () => {
            await PayoutPolicy.deleteMany({});
            await PayoutPolicy.collection.insertOne({
                isActive: true,
                effectiveFrom: new Date(),
                minimumPayoutPaise: 0,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 200000,
                monthlyPayoutLimitPaise: 1000000,
                maximumDailyRequests: 3,
            });
            const res = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.equal(res.allowed, false);
            assert.ok(res.reasons.includes('PAYOUT_POLICY_INVALID'));
            assert.ok(!res.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));
        });

        await test('6. Future and expired active policies are not selected', async () => {
            await PayoutPolicy.deleteMany({});
            await PayoutPolicy.create({
                isActive: true,
                effectiveFrom: new Date(Date.now() + 86400000),
                minimumPayoutPaise: 10000,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 500000,
                monthlyPayoutLimitPaise: 2000000,
                maximumDailyRequests: 5,
            });
            const futureRes = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.ok(futureRes.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));

            await PayoutPolicy.deleteMany({});
            await PayoutPolicy.create({
                isActive: true,
                effectiveFrom: new Date(Date.now() - 172800000),
                effectiveUntil: new Date(Date.now() - 86400000),
                minimumPayoutPaise: 10000,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 500000,
                monthlyPayoutLimitPaise: 2000000,
                maximumDailyRequests: 5,
            });
            const expiredRes = await WithdrawalEligibilityService.evaluate({
                workerId,
                amountPaise: 13500,
                payoutAccountId: account._id,
            });
            assert.ok(expiredRes.reasons.includes('PAYOUT_POLICY_UNAVAILABLE'));
        });

        console.log(`\nPAYOUT_POLICY_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
        if (failed > 0) process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
        await replSet.stop();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
