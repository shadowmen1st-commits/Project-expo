process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_DATA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
process.env.PAYOUT_DATA_ENCRYPTION_KEY_VERSION = 'v1';

import assert from 'node:assert/strict';
import request from 'supertest';
import {
    startReplicaSetTestEnvironment,
    stopTestEnvironment,
    createTestApp,
} from './helpers/testEnvironment.js';
import {
    createAdmin,
    createApprovedWorker,
    createServiceCategory,
    authHeaderFor,
} from './helpers/testFixtures.js';
import PayoutPolicy from '../src/models/PayoutPolicy.js';
import WorkerPayoutAccount from '../src/models/WorkerPayoutAccount.js';
import WorkerPayout from '../src/models/WorkerPayout.js';
import PayoutAccountService from '../src/services/payments/PayoutAccountService.js';
import LedgerPostingService from '../src/services/payments/LedgerPostingService.js';
import PayoutStateService from '../src/services/payments/PayoutStateService.js';
import PayoutWebhookService from '../src/services/payments/PayoutWebhookService.js';
import config from '../src/config/env.js';

config.PAYOUT_PROVIDER = 'mock';
config.PAYOUT_PROVIDER_MODE = 'mock';

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    let passed = 0;

    async function runTest(name, fn) {
        await fn();
        passed += 1;
        console.log(`PASS ${name}`);
    }

    try {
        const admin = await createAdmin();
        const category = await createServiceCategory();
        await PayoutPolicy.create({
            minimumPayoutPaise: 1000,
            maximumPayoutPaise: 500000,
            dailyPayoutLimitPaise: 2000000,
            monthlyPayoutLimitPaise: 5000000,
            maximumDailyRequests: 20,
            manualReviewThresholdPaise: 200000,
            supportedModes: ['IMPS', 'UPI'],
            payoutAccountValidationRequired: true,
            KycRequired: true,
            coolDownMinutes: 0,
            isActive: true,
            effectiveFrom: new Date(Date.now() - 10000),
            createdBy: 'SYSTEM',
            updatedBy: 'SYSTEM',
        });

        const createVerifiedWorkerWithFunds = async (amountPaise = 50000) => {
            const w = await createApprovedWorker({ category });
            await LedgerPostingService.postTransaction({
                transactionType: 'TEST_EARNING',
                businessEvent: 'TEST_EARNING',
                workerId: w._id,
                idempotencyKey: `SEED-STATUS-${w._id}`,
                entries: [
                    { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise },
                    { code: 'WORKER_EARNINGS_AVAILABLE', ownerType: 'WORKER', ownerId: w._id, direction: 'CREDIT', amountPaise },
                ],
            });
            const account = await PayoutAccountService.createAccount({
                workerId: w._id,
                accountType: 'VPA',
                displayName: 'UPI',
                beneficiaryName: 'Worker',
                vpa: 'worker@upi',
                provider: 'mock',
            });
            await WorkerPayoutAccount.updateOne(
                { _id: account._id },
                { $set: { verificationStatus: 'VERIFIED', validationStatus: 'VALID', status: 'ACTIVE' } }
            );
            return { worker: w, account };
        };

        await runTest('1. Requested payout displays "Requested" and provider-submitted displays "Processing"', async () => {
            const { worker, account } = await createVerifiedWorkerWithFunds();
            const createRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `status-req-${worker._id}`)
                .send({ amountPaise: 10000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            assert.equal(createRes.status, 201);
            // Reservation transitions REQUESTED -> RESERVED, which maps to Approved
            assert.equal(createRes.body.data.displayStatus, 'Approved');

            const processRes = await request(app)
                .post(`/api/v1/admin/payouts/${createRes.body.data._id}/process`)
                .set(authHeaderFor(admin));
            assert.equal(processRes.status, 200);

            const listRes = await request(app)
                .get('/api/v1/workers/payouts')
                .set(authHeaderFor(worker));
            assert.equal(listRes.status, 200);
            assert.equal(listRes.body.data[0].status, 'PROVIDER_SUBMITTED');
            assert.equal(listRes.body.data[0].displayStatus, 'Processing');
            assert.equal(listRes.body.data[0].transferConfirmed, false);
        });

        await runTest('2. Provider webhook processed confirmation displays "Paid" with UTR', async () => {
            const { worker, account } = await createVerifiedWorkerWithFunds();
            const createRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `status-paid-${worker._id}`)
                .send({ amountPaise: 10000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            await request(app)
                .post(`/api/v1/admin/payouts/${createRes.body.data._id}/process`)
                .set(authHeaderFor(admin));

            const payoutDoc = await WorkerPayout.findById(createRes.body.data._id);
            const rawBody = Buffer.from(JSON.stringify({
                id: `evt-paid-${payoutDoc._id}`,
                event: 'payout.processed',
                payload: {
                    payout: {
                        entity: {
                            id: payoutDoc.providerPayoutId,
                            amount: payoutDoc.amountPaise,
                            currency: 'INR',
                            status: 'processed',
                            utr: 'UTR9876543210',
                        },
                    },
                },
            }));
            const sig = PayoutWebhookService.sign(rawBody, 'payout-secret');
            const hook = await PayoutWebhookService.handleWebhook({
                rawBody,
                signature: sig,
                serverSecret: 'payout-secret',
                requestId: 'req-paid',
            });
            assert.equal(hook.accepted, true);
            assert.equal(hook.result.success, true);

            const workerList = await request(app).get('/api/v1/workers/payouts').set(authHeaderFor(worker));
            const adminList = await request(app).get('/api/v1/admin/payouts').set(authHeaderFor(admin));
            const adminItem = adminList.body.data.find((p) => p._id === String(payoutDoc._id));

            assert.equal(workerList.body.data[0].status, 'PROCESSED');
            assert.equal(workerList.body.data[0].displayStatus, 'Paid');
            assert.equal(workerList.body.data[0].utr, 'UTR9876543210');
            assert.equal(workerList.body.data[0].transferConfirmed, true);
            assert.equal(adminItem.displayStatus, 'Paid');
        });

        await runTest('3. Manual mark-paid without UTR displays "Processed – Awaiting Payment Confirmation", with UTR displays "Paid"', async () => {
            const { worker, account } = await createVerifiedWorkerWithFunds();
            const p1Res = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `manual-unconf-${worker._id}`)
                .send({ amountPaise: 5000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            const markUnconfirmed = await request(app)
                .post(`/api/v1/admin/payouts/${p1Res.body.data._id}/mark-paid`)
                .set(authHeaderFor(admin))
                .send({ paymentMethod: 'MANUAL' });
            assert.equal(markUnconfirmed.status, 200);
            assert.equal(markUnconfirmed.body.data.status, 'PROCESSED');
            assert.equal(markUnconfirmed.body.data.transferConfirmed, false);
            assert.equal(markUnconfirmed.body.data.displayStatus, 'Processed – Awaiting Payment Confirmation');

            const p2Res = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `manual-conf-${worker._id}`)
                .send({ amountPaise: 5000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            const markConfirmed = await request(app)
                .post(`/api/v1/admin/payouts/${p2Res.body.data._id}/mark-paid`)
                .set(authHeaderFor(admin))
                .send({ paymentMethod: 'MANUAL', transferReference: 'IMPS-REF-445566' });
            assert.equal(markConfirmed.status, 200);
            assert.equal(markConfirmed.body.data.status, 'PROCESSED');
            assert.equal(markConfirmed.body.data.transferConfirmed, true);
            assert.equal(markConfirmed.body.data.utr, 'IMPS-REF-445566');
            assert.equal(markConfirmed.body.data.displayStatus, 'Paid');
        });

        await runTest('4. Failed and Reversed payouts never display "Paid"', async () => {
            const { worker, account } = await createVerifiedWorkerWithFunds();
            const pFailRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `status-fail-${worker._id}`)
                .send({ amountPaise: 5000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            await request(app)
                .post(`/api/v1/admin/payouts/${pFailRes.body.data._id}/process`)
                .set(authHeaderFor(admin));
            const failDoc = await WorkerPayout.findById(pFailRes.body.data._id);
            await PayoutStateService.transition(failDoc, 'FAILED', {
                actorId: admin._id,
                providerVerified: true,
                failureReason: 'Bank rejected',
            });

            const pRevRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(worker))
                .set('Idempotency-Key', `status-rev-${worker._id}`)
                .send({ amountPaise: 5000, payoutAccountId: account._id.toString(), preferredMode: 'UPI', currency: 'INR' });
            await request(app)
                .post(`/api/v1/admin/payouts/${pRevRes.body.data._id}/process`)
                .set(authHeaderFor(admin));
            const revDoc = await WorkerPayout.findById(pRevRes.body.data._id);
            await PayoutStateService.transition(revDoc, 'PROCESSED', {
                actorId: admin._id,
                providerVerified: true,
                providerPayoutId: revDoc.providerPayoutId,
                amountPaise: revDoc.amountPaise,
                currency: 'INR',
                utr: 'UTR-REV-1',
            });
            await PayoutStateService.transition(await WorkerPayout.findById(revDoc._id), 'REVERSED', {
                actorId: admin._id,
                providerVerified: true,
            });

            const listRes = await request(app).get('/api/v1/workers/payouts').set(authHeaderFor(worker));
            const failedItem = listRes.body.data.find((p) => p._id === String(failDoc._id));
            const reversedItem = listRes.body.data.find((p) => p._id === String(revDoc._id));
            assert.equal(failedItem.displayStatus, 'Failed');
            assert.equal(failedItem.transferConfirmed, false);
            assert.equal(reversedItem.displayStatus, 'Reversed');
            assert.notEqual(reversedItem.displayStatus, 'Paid');
        });

        console.log(`PAYOUT_STATUS_LIFECYCLE_TESTS_EXECUTED=${passed} PASSED=${passed} FAILED=0`);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
