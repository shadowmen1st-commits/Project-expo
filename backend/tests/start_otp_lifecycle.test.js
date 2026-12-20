process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import {
    startReplicaSetTestEnvironment,
    stopTestEnvironment,
    createTestApp,
} from './helpers/testEnvironment.js';
import {
    createCustomer,
    createApprovedWorker,
    createServiceCategory,
    authHeaderFor,
} from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';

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
        const customer = await createCustomer();
        const otherCustomer = await createCustomer();
        const worker = await createApprovedWorker({ profile: { hourlyRate: 25000 } });
        const otherWorker = await createApprovedWorker({ profile: { hourlyRate: 25000 } });
        const category = await createServiceCategory();

        const bookingId = new mongoose.Types.ObjectId();
        await Booking.collection.insertOne({
            _id: bookingId,
            bookingNumber: `START-OTP-${Date.now()}`,
            customerId: customer._id,
            workerId: worker._id,
            serviceCategoryId: category._id,
            serviceAddress: 'Rajouri Garden, New Delhi',
            scheduledStart: new Date(Date.now() + 3600000),
            scheduledEnd: new Date(Date.now() + 7200000),
            durationMinutes: 60,
            pricingType: 'HOURLY',
            paymentMethod: 'ONLINE',
            paymentMethodSelected: true,
            baseAmount: 25000,
            platformFee: 0,
            taxAmount: 0,
            discountAmount: 0,
            totalAmount: 25000,
            commissionPercentage: 25,
            commissionAmount: 6250,
            workerEarningAmount: 18750,
            workerPayout: 18750,
            bookingStatus: 'WORKER_EN_ROUTE',
            status: 'ACCEPTED',
            paymentStatus: 'PAID',
            escrowStatus: 'HELD',
            customerDecision: 'PAID',
            workerDecision: 'ACCEPTED',
            createdAt: new Date(),
            updatedAt: new Date(),
        });

        let firstOtp = '';

        await runTest('1. First OTP generation returns 201 and 6-digit OTP', async () => {
            const res = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/generate`)
                .set(authHeaderFor(customer));
            assert.equal(res.status, 201);
            assert.equal(res.body.success, true);
            assert.match(res.body.otp, /^\d{6}$/);
            assert.ok(res.body.expiresAt);
            firstOtp = res.body.otp;
        });

        await runTest('2. Duplicate generation request returns 409 OTP_ALREADY_ACTIVE without overwriting', async () => {
            const res = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/generate`)
                .set(authHeaderFor(customer));
            assert.equal(res.status, 409);
            assert.equal(res.body.errorCode, 'OTP_ALREADY_ACTIVE');
            assert.equal(res.body.alreadyActive, true);
            assert.ok(res.body.expiresAt);
            assert.equal(res.body.otp, undefined);
        });

        await runTest('3. Existing OTP retrieval returns the same active OTP for authorized customer', async () => {
            const res = await request(app)
                .get(`/api/v1/bookings/${bookingId}/start-otp`)
                .set(authHeaderFor(customer));
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.equal(res.body.alreadyActive, true);
            assert.equal(res.body.otp, firstOtp);
            assert.ok(res.body.expiresAt);
        });

        await runTest('4. Unauthorized customer and worker access are blocked with 403', async () => {
            const otherCustGet = await request(app)
                .get(`/api/v1/bookings/${bookingId}/start-otp`)
                .set(authHeaderFor(otherCustomer));
            assert.equal(otherCustGet.status, 403);

            const otherCustGen = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/generate`)
                .set(authHeaderFor(otherCustomer));
            assert.equal(otherCustGen.status, 403);

            const workerGet = await request(app)
                .get(`/api/v1/bookings/${bookingId}/start-otp`)
                .set(authHeaderFor(worker));
            assert.equal(workerGet.status, 403);

            const otherWorkerVerify = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/verify`)
                .set(authHeaderFor(otherWorker))
                .send({ otp: firstOtp });
            assert.equal(otherWorkerVerify.status, 403);

            const workerDetails = await request(app)
                .get(`/api/v1/bookings/${bookingId}`)
                .set(authHeaderFor(worker));
            assert.equal(workerDetails.status, 200);
            assert.equal(JSON.stringify(workerDetails.body).includes(firstOtp), false);
            assert.equal(JSON.stringify(workerDetails.body).includes('startOtpEncrypted'), false);
        });

        await runTest('5. Incorrect OTP verification fails with 401 OTP_INCORRECT', async () => {
            const wrongOtp = firstOtp === '000000' ? '111111' : '000000';
            const res = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/verify`)
                .set(authHeaderFor(worker))
                .send({ otp: wrongOtp });
            assert.equal(res.status, 401);
            assert.equal(res.body.errorCode, 'OTP_INCORRECT');
        });

        await runTest('6. Expired OTP returns 410 on retrieval and allows regeneration', async () => {
            await Booking.updateOne(
                { _id: bookingId },
                { $set: { startOtpExpiresAt: new Date(Date.now() - 1000) } }
            );

            const expiredGet = await request(app)
                .get(`/api/v1/bookings/${bookingId}/start-otp`)
                .set(authHeaderFor(customer));
            assert.equal(expiredGet.status, 410);
            assert.equal(expiredGet.body.errorCode, 'OTP_EXPIRED');

            const regenRes = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/generate`)
                .set(authHeaderFor(customer));
            assert.equal(regenRes.status, 201);
            assert.match(regenRes.body.otp, /^\d{6}$/);
            firstOtp = regenRes.body.otp;
        });

        await runTest('7. Correct OTP verification succeeds and clears encrypted OTP', async () => {
            const verifyRes = await request(app)
                .post(`/api/v1/bookings/${bookingId}/start-otp/verify`)
                .set(authHeaderFor(worker))
                .send({ otp: firstOtp });
            assert.equal(verifyRes.status, 200);
            assert.equal(verifyRes.body.verified, true);
            assert.equal(verifyRes.body.startUnlocked, true);

            const dbBooking = await Booking.findById(bookingId).select('+startOtpEncrypted').lean();
            assert.equal(dbBooking.startOtpEncrypted, null);
        });

        console.log(`START_OTP_LIFECYCLE_TESTS_EXECUTED=${passed} PASSED=${passed} FAILED=0`);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
