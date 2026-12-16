process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createCustomer, createServiceCategory, createApprovedWorker, authHeaderFor } from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import PaymentOrder from '../src/models/PaymentOrder.js';
import { resetRazorpayInstance, setRazorpayInstance } from '../src/services/payments/RazorpayProvider.js';

const runTest = async (name, action) => {
    await action();
    console.log(`PASS ${name}`);
};

const buildBooking = ({
    customer,
    worker,
    category,
    status = 'IN_PROGRESS',
    startedAt = new Date(Date.now() - 2 * 60000),
    actualWorkStartedAt = startedAt,
    paymentStatus = 'PAID',
    paymentMethod = 'ONLINE',
    extra = {},
}) => Booking.create({
    bookingNumber: `BILLING-${new mongoose.Types.ObjectId()}`,
    customerId: customer._id,
    workerId: worker._id,
    serviceCategoryId: category._id,
    serviceAddress: 'Billing finalization test address',
    scheduledStart: new Date(Date.now() + 86400000),
    scheduledEnd: new Date(Date.now() + 90000000),
    durationMinutes: 60,
    pricingType: 'HOURLY',
    paymentMethod,
    paymentMethodSelected: true,
    baseAmount: 10000,
    platformFee: 5000,
    taxAmount: 2700,
    discountAmount: 0,
    totalAmount: 17700,
    commissionPercentage: 10,
    commissionAmount: 1000,
    workerEarning: 9000,
    pricingSnapshot: {
        pricingType: 'HOURLY',
        hourlyRatePaise: 10000,
        baseAmountPaise: 10000,
        customerTotalPaise: 17700,
        taxPercentage: 18,
    },
    bookingStatus: status,
    status,
    serviceStatus: status,
    paymentStatus,
    escrowStatus: paymentStatus === 'PAID' || paymentStatus === 'CAPTURED' ? 'HELD' : 'NOT_FUNDED',
    ...(startedAt ? { startedAt } : {}),
    ...(actualWorkStartedAt ? { actualWorkStartedAt } : {}),
    ...extra,
});

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    let orderSequence = 0;
    setRazorpayInstance({
        orders: {
            create: async (params) => ({
                id: `order_billing_finalization_${++orderSequence}`,
                status: 'created',
                ...params,
            }),
        },
    });

    try {
        const category = await createServiceCategory();
        const customer = await createCustomer();
        const worker = await createApprovedWorker({ category });

        const activeBooking = await buildBooking({ customer, worker, category });
        const activeStatus = await request(app)
            .get(`/api/v1/bookings/${activeBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        assert.equal(activeStatus.status, 200);
        assert.ok(activeStatus.body.activeDurationSeconds >= 120);
        assert.equal(activeStatus.body.estimate.activeDurationSeconds, activeStatus.body.activeDurationSeconds);
        await runTest('active booking work-status reports a live increasing timer', async () => {
            await new Promise((resolve) => setTimeout(resolve, 1100));
            const laterStatus = await request(app)
                .get(`/api/v1/bookings/${activeBooking._id}/work-status`)
                .set(authHeaderFor(customer));
            assert.ok(laterStatus.body.activeDurationSeconds > activeStatus.body.activeDurationSeconds);
        });

        const historicalStart = new Date(Date.now() - 50 * 60 * 60 * 1000);
        const historicalCompletion = new Date(Date.now() - 48 * 60 * 60 * 1000);
        const historicalCompletedBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'COMPLETED',
            startedAt: historicalStart,
            actualWorkStartedAt: historicalStart,
            extra: {
                completedAt: historicalCompletion,
                actualWorkCompletedAt: historicalCompletion,
                activeWorkDurationSeconds: 120,
                finalBillPaise: 17700,
                overtimeBillBreakdown: {
                    activeDurationSeconds: 120,
                    activeWorkingMinutes: 2,
                    reservedLotDurationMinutes: 60,
                    bookedDurationMinutes: 60,
                    billableMinutes: 60,
                    graceMinutes: 5,
                    baseChargePaise: 10000,
                    overtimeChargePaise: 0,
                    finalChargePaise: 10000,
                    hourlyRatePaise: 10000,
                    calculatedAt: historicalCompletion,
                },
                finalBillingSnapshot: {
                    actualWorkStartedAt: historicalStart,
                    actualWorkCompletedAt: historicalCompletion,
                    actualDurationSeconds: 120,
                    activeWorkingMinutes: 2,
                    reservedLotDurationMinutes: 60,
                    billableDurationMinutes: 60,
                    baseChargePaise: 10000,
                    additionalChargePaise: 0,
                    additionalTaxPaise: 0,
                    gracePeriodMinutes: 5,
                    finalServiceChargePaise: 10000,
                    initialCustomerTotalPaise: 17700,
                    finalTotalPaise: 17700,
                    additionalAmountDuePaise: 0,
                    hourlyRatePaise: 10000,
                    currency: 'INR',
                    calculatedAt: historicalCompletion,
                },
            },
        });
        const historicalCustomerStatus = await request(app)
            .get(`/api/v1/bookings/${historicalCompletedBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        const historicalWorkerStatus = await request(app)
            .get(`/api/v1/bookings/${historicalCompletedBooking._id}/work-status`)
            .set(authHeaderFor(worker));
        await runTest('historical completed booking stays frozen after elapsed days for both parties', async () => {
            assert.equal(historicalCustomerStatus.body.activeDurationSeconds, 120);
            assert.equal(historicalCustomerStatus.body.estimate.activeDurationSeconds, 120);
            assert.equal(historicalCustomerStatus.body.finalBillPaise, 17700);
            assert.deepEqual(historicalCustomerStatus.body.finalBillingSnapshot, historicalWorkerStatus.body.finalBillingSnapshot);
        });

        const legacyServiceChargeBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'COMPLETED',
            startedAt: historicalStart,
            actualWorkStartedAt: historicalStart,
            extra: {
                completedAt: historicalCompletion,
                actualWorkCompletedAt: historicalCompletion,
                activeWorkDurationSeconds: 120,
                finalBillPaise: 10000,
                outstandingBalancePaise: 0,
                overtimeBillBreakdown: {
                    activeDurationSeconds: 120,
                    activeWorkingMinutes: 2,
                    reservedLotDurationMinutes: 60,
                    bookedDurationMinutes: 60,
                    billableMinutes: 60,
                    graceMinutes: 5,
                    baseChargePaise: 10000,
                    overtimeChargePaise: 0,
                    finalChargePaise: 10000,
                    hourlyRatePaise: 10000,
                    calculatedAt: historicalCompletion,
                },
            },
        });
        const legacyCustomerStatus = await request(app)
            .get(`/api/v1/bookings/${legacyServiceChargeBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        const legacyWorkerStatus = await request(app)
            .get(`/api/v1/bookings/${legacyServiceChargeBooking._id}/work-status`)
            .set(authHeaderFor(worker));
        const legacyCustomerDetails = await request(app)
            .get(`/api/v1/bookings/${legacyServiceChargeBooking._id}`)
            .set(authHeaderFor(customer));
        const legacyWorkerDetails = await request(app)
            .get(`/api/v1/bookings/${legacyServiceChargeBooking._id}`)
            .set(authHeaderFor(worker));
        await runTest('legacy completed APIs expose the full customer total without changing stored history', async () => {
            assert.equal(legacyCustomerStatus.body.finalBillPaise, 17700);
            assert.equal(legacyWorkerStatus.body.finalBillPaise, 17700);
            assert.equal(legacyCustomerStatus.body.finalBillingSnapshot.finalTotalPaise, 17700);
            assert.equal(legacyWorkerDetails.body.booking.finalBillPaise, 17700);
            assert.equal(legacyCustomerDetails.body.booking.finalBillPaise, 17700);
            assert.equal((await Booking.findById(legacyServiceChargeBooking._id)).finalBillPaise, 10000);
        });

        const completedBooking = await buildBooking({ customer, worker, category });
        const completionResponse = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/complete-work`)
            .set(authHeaderFor(worker));
        assert.equal(completionResponse.status, 200, JSON.stringify(completionResponse.body));
        const completedSnapshot = completionResponse.body.finalBillingSnapshot;
        const finalizedBooking = await Booking.findById(completedBooking._id);
        assert.equal(finalizedBooking.bookingStatus, 'COMPLETION_REQUESTED');
        assert.equal(finalizedBooking.finalBillPaise, completedSnapshot.finalTotalPaise);
        assert.equal(finalizedBooking.activeWorkDurationSeconds, completedSnapshot.actualDurationSeconds);
        assert.equal(completionResponse.body.finalBillPaise, completedSnapshot.finalTotalPaise);
        await runTest('completion persists authoritative duration and full final billing snapshot', async () => {
            assert.ok(completedSnapshot.actualWorkCompletedAt);
            assert.equal(
                new Date(completedSnapshot.actualWorkStartedAt).toISOString(),
                finalizedBooking.actualWorkStartedAt.toISOString()
            );
            assert.equal(completedSnapshot.finalTotalPaise, 17700);
            assert.equal(completedSnapshot.baseChargePaise, 10000);
            assert.equal(completedSnapshot.additionalChargePaise, 0);
            assert.equal(completedSnapshot.gracePeriodMinutes, 5);
            assert.equal(completedSnapshot.billableDurationMinutes, 60);
        });

        const duplicateCompletion = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/complete-work`)
            .set(authHeaderFor(worker));
        assert.equal(duplicateCompletion.status, 200);
        assert.equal(duplicateCompletion.body.duplicate, true);
        assert.deepEqual(duplicateCompletion.body.finalBillingSnapshot, completedSnapshot);
        await runTest('repeated completion request returns the same frozen bill', async () => {
            assert.equal(duplicateCompletion.body.finalBillPaise, finalizedBooking.finalBillPaise);
            assert.equal((await Booking.findById(completedBooking._id)).finalBillPaise, finalizedBooking.finalBillPaise);
        });

        const confirmResponse = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/confirm-completion`)
            .set(authHeaderFor(customer));
        assert.equal(confirmResponse.status, 200, JSON.stringify(confirmResponse.body));
        assert.equal(confirmResponse.body.booking.bookingStatus, 'COMPLETED');

        const customerWorkStatus = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        const workerWorkStatus = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/work-status`)
            .set(authHeaderFor(worker));
        const customerDetails = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}`)
            .set(authHeaderFor(customer));
        const workerDetails = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}`)
            .set(authHeaderFor(worker));
        await runTest('customer and worker APIs return the same completed billing snapshot', async () => {
            assert.equal(customerWorkStatus.body.bookingStatus, 'COMPLETED');
            assert.equal(customerWorkStatus.body.isFinalized, true);
            assert.deepEqual(customerWorkStatus.body.finalBillingSnapshot, workerWorkStatus.body.finalBillingSnapshot);
            assert.equal(customerWorkStatus.body.finalBillPaise, workerWorkStatus.body.finalBillPaise);
            assert.deepEqual(customerDetails.body.booking.finalBillingSnapshot, workerDetails.body.booking.finalBillingSnapshot);
            assert.equal(customerDetails.body.booking.finalBillPaise, workerDetails.body.booking.finalBillPaise);
            assert.equal(customerWorkStatus.body.finalBillPaise, completedSnapshot.finalTotalPaise);
        });

        const reopenedWorkStatus = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        const duplicateAfterCompleted = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/complete-work`)
            .set(authHeaderFor(worker));
        const restartCompleted = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/start-work`)
            .set(authHeaderFor(worker));
        await runTest('reopening and duplicate completion keep completed timer and amount frozen', async () => {
            assert.equal(reopenedWorkStatus.body.activeDurationSeconds, completedSnapshot.actualDurationSeconds);
            assert.equal(reopenedWorkStatus.body.finalBillPaise, completedSnapshot.finalTotalPaise);
            assert.equal(duplicateAfterCompleted.status, 200);
            assert.equal(duplicateAfterCompleted.body.finalBillPaise, completedSnapshot.finalTotalPaise);
            assert.equal(restartCompleted.status, 409);
            assert.equal((await Booking.findById(completedBooking._id)).finalBillPaise, completedSnapshot.finalTotalPaise);
        });

        const legacyStartedAt = new Date(Date.now() - 3 * 60000);
        const legacyBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'STARTED',
            startedAt: legacyStartedAt,
            actualWorkStartedAt: null,
        });
        const legacyCompletion = await request(app)
            .post(`/api/v1/bookings/${legacyBooking._id}/request-completion`)
            .set(authHeaderFor(worker));
        assert.equal(legacyCompletion.status, 200, JSON.stringify(legacyCompletion.body));
        const legacySaved = await Booking.findById(legacyBooking._id);
        const duplicateLegacyCompletion = await request(app)
            .post(`/api/v1/bookings/${legacyBooking._id}/request-completion`)
            .set(authHeaderFor(worker));
        await runTest('legacy request-completion path also finalizes once and is idempotent', async () => {
            assert.ok(legacySaved.finalBillingSnapshot.actualWorkCompletedAt);
            assert.equal(legacySaved.finalBillPaise, legacySaved.finalBillingSnapshot.finalTotalPaise);
            assert.equal(duplicateLegacyCompletion.status, 200);
            assert.equal(duplicateLegacyCompletion.body.duplicate, true);
            assert.equal((await Booking.findById(legacyBooking._id)).finalBillPaise, legacySaved.finalBillPaise);
        });

        const cancelledBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'CANCELLED',
            startedAt: null,
            actualWorkStartedAt: null,
            paymentStatus: 'PENDING',
            extra: { cancelledAt: new Date() },
        });
        const cancelledStatus = await request(app)
            .get(`/api/v1/bookings/${cancelledBooking._id}/work-status`)
            .set(authHeaderFor(customer));
        await runTest('cancelled bookings do not enter completed billing logic', async () => {
            assert.equal(cancelledStatus.status, 200);
            assert.equal(cancelledStatus.body.finalBillingSnapshot, null);
            assert.equal(cancelledStatus.body.isFinalized, false);
            assert.equal(cancelledStatus.body.estimate, null);
            assert.equal((await Booking.findById(cancelledBooking._id)).finalBillPaise, undefined);
        });

        const additionalCharge = 4917;
        const finalTotal = 17700 + additionalCharge;
        const outstandingBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'COMPLETION_REQUESTED',
            extra: {
                actualWorkCompletedAt: new Date(),
                completionRequestedAt: new Date(),
                finalBillPaise: finalTotal,
                outstandingBalancePaise: additionalCharge,
                outstandingPaymentStatus: 'PENDING',
                finalBillStatus: 'CONFIRMED',
                overtimeBillBreakdown: {
                    bookedDurationMinutes: 60,
                    graceMinutes: 5,
                    activeDurationSeconds: 90 * 60,
                    activeWorkingMinutes: 90,
                    billableMinutes: 85,
                    overtimeMinutes: 25,
                    overtimeChargePaise: 4167,
                    baseChargePaise: 10000,
                    finalChargePaise: 14167,
                    hourlyRatePaise: 10000,
                    calculatedAt: new Date(),
                },
                finalBillingSnapshot: {
                    actualWorkStartedAt: new Date(Date.now() - 90 * 60000),
                    actualWorkCompletedAt: new Date(),
                    actualDurationSeconds: 90 * 60,
                    activeWorkingMinutes: 90,
                    reservedLotDurationMinutes: 60,
                    billableDurationMinutes: 85,
                    baseChargePaise: 10000,
                    additionalChargePaise: 4167,
                    additionalTaxPaise: 750,
                    gracePeriodMinutes: 5,
                    finalServiceChargePaise: 14167,
                    initialCustomerTotalPaise: 17700,
                    finalTotalPaise: finalTotal,
                    additionalAmountDuePaise: additionalCharge,
                    hourlyRatePaise: 10000,
                    currency: 'INR',
                    calculatedAt: new Date(),
                },
            },
        });
        const outstandingResponse = await request(app)
            .post('/api/v1/payments/outstanding-order')
            .set(authHeaderFor(customer))
            .set('Idempotency-Key', 'frozen-final-bill-order')
            .send({ bookingId: String(outstandingBooking._id) });
        assert.equal(outstandingResponse.status, 201, JSON.stringify(outstandingResponse.body));
        const outstandingOrder = await PaymentOrder.findById(outstandingResponse.body.data.internalPaymentOrderId);
        await runTest('outstanding payment order uses the persisted final billing snapshot', async () => {
            assert.equal(outstandingOrder.amountPaise, additionalCharge);
            assert.equal(outstandingOrder.bookingAmountSnapshot.finalBillPaise, finalTotal);
            assert.equal(outstandingOrder.bookingAmountSnapshot.outstandingBalancePaise, additionalCharge);
            assert.equal((await Booking.findById(outstandingBooking._id)).finalBillPaise, finalTotal);
        });

        console.log('bookingBillingFinalization.test.js: PASS');
    } finally {
        resetRazorpayInstance();
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
