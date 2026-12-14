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

const ORIGINAL_BOOKING_ID = '6b1e271d9ffbd0506a8f045a';

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    try {
        const customer = await createCustomer();
        const wrongCustomer = await createCustomer();
        const assignedWorker = await createApprovedWorker({
            profile: { hourlyRate: 25000 },
        });
        const wrongWorker = await createApprovedWorker({
            profile: { hourlyRate: 25000 },
        });
        const category = await createServiceCategory();

        await Booking.collection.insertOne({
            _id: new mongoose.Types.ObjectId(ORIGINAL_BOOKING_ID),
            bookingNumber: `OTP-${ORIGINAL_BOOKING_ID}`,
            customerId: customer._id,
            workerId: assignedWorker._id,
            serviceCategoryId: category._id,
            serviceAddress: 'Local exact-ID OTP verification address',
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
            commissionPercentage: 10,
            commissionAmount: 2500,
            workerEarning: 22500,
            pricingSnapshot: {
                pricingType: 'HOURLY',
                hourlyRatePaise: 25000,
                baseAmountPaise: 25000,
                customerTotalPaise: 25000,
                commissionAmountPaise: 2500,
                workerEarningPaise: 22500,
                currency: 'INR',
            },
            bookingStatus: 'CONFIRMED',
            paymentStatus: 'PAID',
            escrowStatus: 'HELD',
            status: 'CONFIRMED',
            serviceStatus: 'CONFIRMED',
            createdAt: new Date(),
            updatedAt: new Date(),
        });

        const customerDetails = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(customer));
        assert.equal(customerDetails.status, 200);
        assert.equal(customerDetails.body.booking.bookingStatus, 'CONFIRMED');
        assert.equal(customerDetails.body.booking.worker._id || customerDetails.body.booking.worker.id, assignedWorker._id.toString());

        const wrongCustomerDetails = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(wrongCustomer));
        assert.equal(wrongCustomerDetails.status, 403);

        const unauthenticatedWorkStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`);
        assert.equal(unauthenticatedWorkStatus.status, 401);

        const customerWorkStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`)
            .set(authHeaderFor(customer));
        assert.equal(customerWorkStatus.status, 200);
        assert.equal(customerWorkStatus.body.bookingStatus, 'CONFIRMED');
        assert.equal(customerWorkStatus.body.otpVerificationStatus.verified, false);
        assert.equal(customerWorkStatus.body.otpVerificationStatus.used, false);
        assert.equal(JSON.stringify(customerWorkStatus.body).includes('startOtpHash'), false);

        const wrongCustomerWorkStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`)
            .set(authHeaderFor(wrongCustomer));
        assert.equal(wrongCustomerWorkStatus.status, 403);

        const invalidWorkStatus = await request(app)
            .get('/api/v1/bookings/not-an-object-id/work-status')
            .set(authHeaderFor(customer));
        assert.equal(invalidWorkStatus.status, 400);

        const otpGeneration = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/generate`)
            .set(authHeaderFor(customer));
        assert.equal(otpGeneration.status, 201);
        assert.match(otpGeneration.body.otp, /^\d{6}$/);

        const workerDetails = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(workerDetails.status, 200);
        assert.equal(JSON.stringify(workerDetails.body).includes(otpGeneration.body.otp), false);

        const wrongWorkerVerify = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/verify`)
            .set(authHeaderFor(wrongWorker))
            .send({ otp: otpGeneration.body.otp });
        assert.equal(wrongWorkerVerify.status, 403);

        const wrongWorkerStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`)
            .set(authHeaderFor(wrongWorker));
        assert.equal(wrongWorkerStatus.status, 403);

        const beforeVerifyStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(beforeVerifyStatus.status, 200);
        assert.equal(beforeVerifyStatus.body.actualWorkStartedAt, undefined);

        const startBeforeVerify = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-work`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(startBeforeVerify.status, 409);

        const verifyBeforeEnRoute = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/verify`)
            .set(authHeaderFor(assignedWorker))
            .send({ otp: otpGeneration.body.otp });
        assert.equal(verifyBeforeEnRoute.status, 409);
        assert.equal(verifyBeforeEnRoute.body.errorCode, 'OTP_NOT_ELIGIBLE');

        const enRouteResponse = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/en-route`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(enRouteResponse.status, 200);
        assert.equal(enRouteResponse.body.booking.bookingStatus, 'WORKER_EN_ROUTE');

        const enRouteDetails = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(enRouteDetails.body.booking.bookingStatus, 'WORKER_EN_ROUTE');
        assert.equal(enRouteDetails.body.booking.startOtpVerified, false);

        const invalidOtp = otpGeneration.body.otp === '000000' ? '000001' : '000000';
        const incorrectVerify = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/verify`)
            .set(authHeaderFor(assignedWorker))
            .send({ otp: invalidOtp });
        assert.equal(incorrectVerify.status, 401);
        assert.equal(incorrectVerify.body.errorCode, 'OTP_INCORRECT');
        const afterIncorrectVerify = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(afterIncorrectVerify.body.booking.bookingStatus, 'WORKER_EN_ROUTE');
        assert.equal(afterIncorrectVerify.body.booking.startOtpVerified, false);

        const correctVerify = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/verify`)
            .set(authHeaderFor(assignedWorker))
            .send({ otp: otpGeneration.body.otp });
        assert.equal(correctVerify.status, 200);
        assert.equal(correctVerify.body.startUnlocked, true);

        const verifiedDetails = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(verifiedDetails.body.booking.bookingStatus, 'WORKER_EN_ROUTE');
        assert.equal(verifiedDetails.body.booking.startOtpVerified, true);

        const startResponse = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-work`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(startResponse.status, 200);
        assert.ok(startResponse.body.actualWorkStartedAt);
        assert.equal(startResponse.body.booking.bookingStatus, 'IN_PROGRESS');

        const restartedStatus = await request(app)
            .get(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/work-status`)
            .set(authHeaderFor(customer));
        assert.equal(restartedStatus.status, 200);
        assert.ok(restartedStatus.body.actualWorkStartedAt);
        assert.equal(restartedStatus.body.serverTime ? true : false, true);

        const duplicateStart = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-work`)
            .set(authHeaderFor(assignedWorker));
        assert.equal(duplicateStart.status, 409);

        const reusedOtp = await request(app)
            .post(`/api/v1/bookings/${ORIGINAL_BOOKING_ID}/start-otp/verify`)
            .set(authHeaderFor(assignedWorker))
            .send({ otp: otpGeneration.body.otp });
        assert.notEqual(reusedOtp.status, 200);

        console.log(`ORIGINAL_BOOKING_LOCAL_TEST=${ORIGINAL_BOOKING_ID}`);
        console.log('CUSTOMER_DETAILS_PASS');
        console.log('WORKER_OTP_NO_PLAINTEXT_PASS');
        console.log('WRONG_WORKER_REJECTED_PASS');
        console.log('START_UNLOCKED_ONLY_AFTER_VERIFICATION_PASS');
        console.log('SERVER_TIMER_RECONSTRUCTION_PASS');
        console.log('DUPLICATE_START_REJECTED_PASS');
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
