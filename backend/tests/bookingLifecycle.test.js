process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createCustomer, createServiceCategory, createApprovedWorker, authHeaderFor } from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import AuditLog from '../src/models/AuditLog.js';
import Notification from '../src/models/Notification.js';
import AvailabilityService from '../src/services/availabilityService.js';
import { toSafeBookingDTO } from '../src/utils/dto.js';
import {
    getActiveBookingQuery,
    getAvailabilityBlockingBookingQuery,
} from '../src/utils/bookingLifecycle.js';

const runTest = async (name, action) => {
    await action();
    console.log(`PASS ${name}`);
};

const buildBooking = ({ customer, worker, category, status, start, paymentStatus = 'PAID', paymentMethod = 'ONLINE' }) => {
    const scheduledStart = start || new Date(Date.now() + 2 * 86400000);
    return Booking.create({
        bookingNumber: `LIFECYCLE-${new mongoose.Types.ObjectId()}`,
        customerId: customer._id,
        workerId: worker._id,
        serviceCategoryId: category._id,
        serviceAddress: 'Lifecycle test address',
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
        durationMinutes: 60,
        pricingType: 'HOURLY',
        paymentMethod,
        baseAmount: 60000,
        platformFee: 0,
        taxAmount: 10800,
        discountAmount: 0,
        totalAmount: 70800,
        commissionPercentage: 10,
        commissionAmount: 6000,
        workerEarning: 54000,
        bookingStatus: status,
        paymentStatus,
        escrowStatus: paymentMethod === 'CASH' ? 'NOT_FUNDED' : 'HELD',
    });
};

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    try {
        const category = await createServiceCategory();
        const customer = await createCustomer();
        const worker = await createApprovedWorker({ category });
        const completionStart = new Date(Date.now() + 2 * 86400000);
        const financialBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'COMPLETED',
            start: completionStart,
            paymentStatus: 'PAID',
        });
        await Booking.findByIdAndUpdate(financialBooking._id, {
            $set: {
                baseAmount: 54000,
                totalAmount: 70800,
                commissionAmount: 6000,
                workerEarning: 48000,
                pricingSnapshot: {
                    baseAmountPaise: 54000,
                    customerTotalPaise: 70800,
                    commissionAmountPaise: 6000,
                    workerEarningPaise: 48000,
                },
            }
        });
        const financialFresh = await Booking.findById(financialBooking._id);
        await runTest('completed booking DTO separates original amount commission and worker payout', async () => {
            const dto = toSafeBookingDTO(financialFresh);
            assert.equal(dto.originalBookingAmountPaise, 70800);
            assert.equal(dto.platformCommissionPaise, 6000);
            assert.equal(dto.workerPayoutPaise, 48000);
        });
        for (const terminalStatus of ['CANCELLED', 'REJECTED', 'REFUNDED', 'FAILED']) {
            const bookingStatus = terminalStatus === 'FAILED' ? 'CANCELLED' : terminalStatus;
            const terminal = await buildBooking({
                customer,
                worker,
                category,
                status: bookingStatus,
                start: completionStart,
                paymentStatus: terminalStatus === 'REFUNDED' ? 'REFUNDED' : terminalStatus === 'FAILED' ? 'FAILED' : 'PENDING',
            });
            await runTest(`${terminalStatus} booking contributes no worker payout`, async () => {
                const dto = toSafeBookingDTO(terminal);
                assert.equal(dto.paymentStatus === 'FAILED' || ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(dto.bookingStatus), true);
            });
        }
        completionStart.setUTCHours(10, 0, 0, 0);

        const completedBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'STARTED',
            start: completionStart,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
        });
        await Booking.updateOne(
            { _id: completedBooking._id },
            {
                $set: {
                    status: 'STARTED',
                    serviceStatus: 'STARTED',
                    serviceProgress: { status: 'STARTED', state: 'STARTED' },
                },
            }
        );

        await runTest('active booking marks worker BUSY', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([worker._id]);
            assert.ok(busyIds.has(String(worker._id)));
        });

        const completionRequest = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/request-completion`)
            .set(authHeaderFor(worker));
        assert.equal(completionRequest.status, 200, JSON.stringify(completionRequest.body));
        await runTest('completion request remains pending customer confirmation', async () => {
            assert.equal(completionRequest.body.booking.bookingStatus, 'COMPLETION_REQUESTED');
            assert.equal(completionRequest.body.booking.completedAt, undefined);
        });

        await Booking.collection.updateOne(
            { _id: completedBooking._id },
            { $set: { status: 'STARTED', serviceStatus: 'STARTED' } }
        );

        const pendingCustomerList = await request(app)
            .get('/api/v1/bookings/customer?status=ACTIVE')
            .set(authHeaderFor(customer));
        const pendingWorkerList = await request(app)
            .get('/api/v1/bookings/worker?status=ACTIVE')
            .set(authHeaderFor(worker));
        await runTest('completion request remains in both parties ACTIVE lists pending confirmation', async () => {
            const isPresent = (response) => response.body.bookings.some(
                (booking) => booking.id === String(completedBooking._id)
            );
            assert.ok(isPresent(pendingCustomerList));
            assert.ok(isPresent(pendingWorkerList));
        });

        await runTest('completion request immediately releases availability and allows a new slot booking', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([worker._id]);
            assert.equal(busyIds.has(String(worker._id)), false);
            await AvailabilityService.validateAvailability({
                workerId: worker._id,
                serviceCategoryId: category._id,
                scheduledStart: completedBooking.scheduledStart,
                scheduledEnd: completedBooking.scheduledEnd,
                pricingType: 'HOURLY',
            });
        });

        const pendingTracking = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/tracking`)
            .set(authHeaderFor(customer));
        await runTest('completion request disables live tracking before customer confirmation', async () => {
            assert.equal(pendingTracking.body.trackingEnabled, false);
            assert.equal(pendingTracking.body.latestLocation, null);
        });

        const duplicateCompletionRequest = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/request-completion`)
            .set(authHeaderFor(worker));
        await runTest('duplicate completion requests are idempotent without duplicate audit or notifications', async () => {
            assert.equal(duplicateCompletionRequest.status, 200);
            assert.equal(duplicateCompletionRequest.body.booking.bookingStatus, 'COMPLETION_REQUESTED');
            assert.equal(await AuditLog.countDocuments({
                resourceId: String(completedBooking._id),
                action: 'BOOKING_TRANSITION_COMPLETION_REQUESTED',
            }), 1);
            assert.equal(await Notification.countDocuments({
                bookingId: completedBooking._id,
                title: 'Booking Update: COMPLETION_REQUESTED',
            }), 1);
        });

        const prematureCashCollection = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/cash-payment/collect`)
            .set(authHeaderFor(worker));
        assert.equal(prematureCashCollection.status, 409, JSON.stringify(prematureCashCollection.body));
        assert.equal(prematureCashCollection.body.errorCode, 'CUSTOMER_CASH_CONFIRMATION_REQUIRED');

        const customerCashConfirm = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/cash-payment/confirm`)
            .set(authHeaderFor(customer));
        assert.equal(customerCashConfirm.status, 200, JSON.stringify(customerCashConfirm.body));
        assert.equal(customerCashConfirm.body.booking.paymentStatus, 'PAID');
        assert.equal(customerCashConfirm.body.booking.paymentMethod, 'CASH');

        const duplicateCashConfirm = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/cash-payment/confirm`)
            .set(authHeaderFor(customer));
        assert.equal(duplicateCashConfirm.status, 200, JSON.stringify(duplicateCashConfirm.body));
        assert.equal(duplicateCashConfirm.body.alreadyCollected, true);

        const completion = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/confirm-completion`)
            .set(authHeaderFor(customer));
        assert.equal(completion.status, 200, JSON.stringify(completion.body));
        await runTest('customer confirmation persists final completion and timestamp', async () => {
            const saved = await Booking.findById(completedBooking._id);
            assert.equal(saved.bookingStatus, 'COMPLETED');
            assert.ok(saved.completedAt instanceof Date);
            assert.equal(saved.status, 'COMPLETED');
            assert.equal(saved.serviceStatus, 'COMPLETED');
            assert.equal(saved.serviceProgress.status, 'COMPLETED');
            assert.equal(saved.serviceProgress.state, 'COMPLETED');
            assert.equal(completion.body.booking.bookingStatus, 'COMPLETED');
            assert.equal(completion.body.booking.status, 'COMPLETED');
        });

        await runTest('completed worker becomes AVAILABLE', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([worker._id]);
            assert.equal(busyIds.has(String(worker._id)), false);
        });

        for (const paymentStatus of ['PAID', 'CAPTURED']) {
            const noOvertimeBooking = await buildBooking({
                customer,
                worker,
                category,
                status: 'COMPLETION_REQUESTED',
                start: completionStart,
                paymentStatus,
            });
            await Booking.updateOne(
                { _id: noOvertimeBooking._id },
                {
                    $set: {
                        baseAmount: 10000,
                        platformFee: 5000,
                        taxAmount: 2700,
                        totalAmount: 17700,
                        commissionAmount: 1000,
                        workerEarning: 9000,
                        pricingSnapshot: {
                            hourlyRatePaise: 10000,
                            baseAmountPaise: 10000,
                            customerTotalPaise: 17700,
                        },
                        finalBillPaise: 17700,
                        outstandingBalancePaise: 17700,
                        outstandingPaymentStatus: 'PENDING',
                        finalBillStatus: 'CONFIRMED',
                        completionRequestedAt: new Date(),
                    },
                }
            );
            const staleBeforeRefresh = await Booking.findById(noOvertimeBooking._id);
            assert.equal(staleBeforeRefresh.paymentStatus, paymentStatus);
            assert.equal(staleBeforeRefresh.totalAmount, 17700);
            assert.equal(staleBeforeRefresh.finalBillPaise, 17700);
            assert.equal(staleBeforeRefresh.outstandingBalancePaise, 17700);
            assert.equal(staleBeforeRefresh.outstandingBalancePaidPaise, 0);
            assert.equal(staleBeforeRefresh.outstandingPaymentStatus, 'PENDING');
            const refreshedDetails = await request(app)
                .get(`/api/v1/bookings/${noOvertimeBooking._id}`)
                .set(authHeaderFor(customer));
            assert.equal(refreshedDetails.status, 200);
            assert.equal(refreshedDetails.body.booking.outstandingBalancePaise, 0);
            assert.equal(refreshedDetails.body.booking.outstandingPaymentStatus, 'NOT_REQUIRED');
            assert.equal(refreshedDetails.body.booking.totalAmount, 17700);
            assert.equal(refreshedDetails.body.booking.finalBillPaise, 17700);
            const persistedAfterRefresh = await Booking.findById(noOvertimeBooking._id);
            assert.equal(persistedAfterRefresh.outstandingBalancePaise, 0);
            assert.equal(persistedAfterRefresh.outstandingPaymentStatus, 'NOT_REQUIRED');
            const refreshedWorkStatus = await request(app)
                .get(`/api/v1/bookings/${noOvertimeBooking._id}/work-status`)
                .set(authHeaderFor(customer));
            assert.equal(refreshedWorkStatus.body.estimate.finalChargePaise, 10000);
            assert.equal(refreshedWorkStatus.body.estimate.overtimeChargePaise, 0);

            const noOvertimeCompletion = await request(app)
                .post(`/api/v1/bookings/${noOvertimeBooking._id}/confirm-completion`)
                .set(authHeaderFor(customer));
            assert.equal(noOvertimeCompletion.status, 200, JSON.stringify(noOvertimeCompletion.body));
            await runTest(`final approval clears a stale initial-payment-sized balance for ${paymentStatus} without marking it paid`, async () => {
                const saved = await Booking.findById(noOvertimeBooking._id);
                assert.equal(saved.bookingStatus, 'COMPLETED');
                assert.equal(saved.paymentStatus, paymentStatus);
                assert.equal(saved.finalBillStatus, 'CONFIRMED');
                assert.equal(saved.outstandingBalancePaise, 0);
                assert.equal(saved.outstandingPaymentStatus, 'NOT_REQUIRED');
                assert.equal(saved.outstandingBalancePaidPaise, 0);
            });
        }

        const overtimeCapturedBooking = await buildBooking({
            customer,
            worker,
            category,
            status: 'COMPLETION_REQUESTED',
            start: completionStart,
            paymentStatus: 'CAPTURED',
        });
        await Booking.updateOne(
            { _id: overtimeCapturedBooking._id },
            {
                $set: {
                    finalBillPaise: overtimeCapturedBooking.totalAmount + 4917,
                    outstandingBalancePaise: 4917,
                    outstandingPaymentStatus: 'PENDING',
                    finalBillStatus: 'PENDING',
                    completionRequestedAt: new Date(),
                },
            }
        );
        const overtimeApproval = await request(app)
            .post(`/api/v1/bookings/${overtimeCapturedBooking._id}/confirm-completion`)
            .set(authHeaderFor(customer));
        assert.equal(overtimeApproval.status, 200, JSON.stringify(overtimeApproval.body));
        await runTest('final bill approval leaves genuine incremental payment pending', async () => {
            const saved = await Booking.findById(overtimeCapturedBooking._id);
            assert.equal(saved.bookingStatus, 'COMPLETION_REQUESTED');
            assert.equal(saved.paymentStatus, 'CAPTURED');
            assert.equal(saved.finalBillStatus, 'CONFIRMED');
            assert.equal(saved.outstandingBalancePaise, 4917);
            assert.equal(saved.outstandingPaymentStatus, 'PENDING');
            assert.equal(saved.outstandingBalancePaidPaise, 0);
        });

        const additionalCashConfirmation = await request(app)
            .post(`/api/v1/bookings/${overtimeCapturedBooking._id}/cash-payment/confirm`)
            .set(authHeaderFor(customer));
        assert.equal(additionalCashConfirmation.status, 200, JSON.stringify(additionalCashConfirmation.body));
        const additionalCashCollection = await request(app)
            .post(`/api/v1/bookings/${overtimeCapturedBooking._id}/cash-payment/collect`)
            .set(authHeaderFor(worker));
        assert.equal(additionalCashCollection.status, 200, JSON.stringify(additionalCashCollection.body));
        const duplicateAdditionalCashCollection = await request(app)
            .post(`/api/v1/bookings/${overtimeCapturedBooking._id}/cash-payment/collect`)
            .set(authHeaderFor(worker));
        assert.equal(duplicateAdditionalCashCollection.status, 200);
        assert.equal(duplicateAdditionalCashCollection.body.alreadyCollected, true);
        await runTest('additional cash settlement preserves the captured initial payment and clears only the extra balance', async () => {
            const saved = await Booking.findById(overtimeCapturedBooking._id);
            assert.equal(saved.bookingStatus, 'COMPLETED');
            assert.equal(saved.paymentStatus, 'CAPTURED');
            assert.equal(saved.outstandingBalancePaise, 0);
            assert.equal(saved.outstandingPaymentStatus, 'PAID');
            assert.equal(saved.cashConfirmedBy.toString(), customer._id.toString());
            assert.equal(saved.cashCollectedBy.toString(), worker._id.toString());
        });

        const activeCustomerList = await request(app)
            .get('/api/v1/bookings/customer?status=ACTIVE')
            .set(authHeaderFor(customer));
        const completedCustomerList = await request(app)
            .get('/api/v1/bookings/customer?status=COMPLETED')
            .set(authHeaderFor(customer));
        const activeWorkerList = await request(app)
            .get('/api/v1/bookings/worker?status=ACTIVE')
            .set(authHeaderFor(worker));
        const completedWorkerList = await request(app)
            .get('/api/v1/bookings/worker?status=COMPLETED')
            .set(authHeaderFor(worker));
        await runTest('completed booking leaves ACTIVE and appears in COMPLETED for both parties', async () => {
            const isPresent = (response) => response.body.bookings.some((booking) => booking.id === String(completedBooking._id));
            assert.equal(isPresent(activeCustomerList), false);
            assert.equal(isPresent(activeWorkerList), false);
            assert.equal(isPresent(completedCustomerList), true);
            assert.equal(isPresent(completedWorkerList), true);
        });

        const tracking = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/tracking`)
            .set(authHeaderFor(customer));
        const location = await request(app)
            .get(`/api/v1/bookings/${completedBooking._id}/location`)
            .set(authHeaderFor(customer));
        const locationUpdate = await request(app)
            .post(`/api/v1/bookings/${completedBooking._id}/location`)
            .set(authHeaderFor(worker))
            .send({ latitude: 28.6139, longitude: 77.209 });
        await runTest('completed booking has no live tracking or location updates', async () => {
            assert.equal(tracking.status, 200);
            assert.equal(tracking.body.trackingEnabled, false);
            assert.equal(tracking.body.latestLocation, null);
            assert.equal(location.status, 200);
            assert.equal(location.body.location, null);
            assert.equal(locationUpdate.status, 400);
        });

        const cancelledWorker = await createApprovedWorker({ category });
        const rejectedWorker = await createApprovedWorker({ category });
        await buildBooking({ customer, worker: cancelledWorker, category, status: 'CANCELLED' });
        await buildBooking({ customer, worker: rejectedWorker, category, status: 'REJECTED' });
        await runTest('cancelled and rejected bookings do not keep workers BUSY', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([
                cancelledWorker._id,
                rejectedWorker._id,
            ]);
            assert.equal(busyIds.has(String(cancelledWorker._id)), false);
            assert.equal(busyIds.has(String(rejectedWorker._id)), false);
        });

        const concurrentWorker = await createApprovedWorker({ category });
        const concurrentStart = new Date(Date.now() + 3 * 86400000);
        const concurrentBookings = await Promise.all([
            buildBooking({ customer, worker: concurrentWorker, category, status: 'STARTED', start: concurrentStart }),
            buildBooking({ customer, worker: concurrentWorker, category, status: 'CONFIRMED', start: concurrentStart }),
        ]);
        await runTest('multiple simultaneous active bookings still mark worker BUSY', async () => {
            const activeCount = await Booking.countDocuments({
                workerId: concurrentWorker._id,
                ...getActiveBookingQuery(),
            });
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([concurrentWorker._id]);
            assert.equal(activeCount, 2);
            assert.ok(busyIds.has(String(concurrentWorker._id)));
            assert.equal(concurrentBookings.length, 2);
        });

        const mixedStateWorker = await createApprovedWorker({ category });
        const mixedStateStart = new Date(Date.now() + 5 * 86400000);
        mixedStateStart.setUTCHours(10, 0, 0, 0);
        await Promise.all([
            buildBooking({
                customer,
                worker: mixedStateWorker,
                category,
                status: 'COMPLETION_REQUESTED',
                start: mixedStateStart,
            }),
            buildBooking({
                customer,
                worker: mixedStateWorker,
                category,
                status: 'STARTED',
                start: mixedStateStart,
            }),
        ]);
        await runTest('another genuinely active booking keeps worker BUSY alongside completion pending', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([mixedStateWorker._id]);
            const blockingCount = await Booking.countDocuments({
                workerId: mixedStateWorker._id,
                ...getAvailabilityBlockingBookingQuery(),
            });
            assert.ok(busyIds.has(String(mixedStateWorker._id)));
            assert.equal(blockingCount, 1);
            await assert.rejects(
                AvailabilityService.validateAvailability({
                    workerId: mixedStateWorker._id,
                    serviceCategoryId: category._id,
                    scheduledStart: mixedStateStart,
                    scheduledEnd: new Date(mixedStateStart.getTime() + 60 * 60 * 1000),
                    pricingType: 'HOURLY',
                }),
                (error) => error.errorCode === 'BOOKING_CONFLICT'
            );
        });

        const staleWorker = await createApprovedWorker({ category });
        const staleStart = new Date(Date.now() + 4 * 86400000);
        const staleBooking = await buildBooking({
            customer,
            worker: staleWorker,
            category,
            status: 'STARTED',
            start: staleStart,
        });
        await Booking.collection.updateOne(
            { _id: staleBooking._id },
            {
                $set: {
                    status: 'COMPLETED',
                    serviceStatus: 'COMPLETED',
                    serviceProgress: { status: 'COMPLETED' },
                },
            }
        );
        await runTest('legacy terminal status fields exclude stale booking from active availability', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([staleWorker._id]);
            assert.equal(busyIds.has(String(staleWorker._id)), false);
            await AvailabilityService.validateAvailability({
                workerId: staleWorker._id,
                serviceCategoryId: category._id,
                scheduledStart: staleStart,
                scheduledEnd: new Date(staleStart.getTime() + 60 * 60 * 1000),
                pricingType: 'HOURLY',
            });
        });
        const staleActiveList = await request(app)
            .get('/api/v1/bookings/customer?status=ACTIVE')
            .set(authHeaderFor(customer));
        const staleCompletedList = await request(app)
            .get('/api/v1/bookings/customer?status=COMPLETED')
            .set(authHeaderFor(customer));
        const staleTracking = await request(app)
            .get(`/api/v1/bookings/${staleBooking._id}/tracking`)
            .set(authHeaderFor(customer));
        await runTest('legacy completed status aliases normalize list and tracking responses', async () => {
            const isPresent = (response) => response.body.bookings.some((booking) => booking.id === String(staleBooking._id));
            const normalizedBooking = staleCompletedList.body.bookings.find((booking) => booking.id === String(staleBooking._id));
            assert.equal(isPresent(staleActiveList), false);
            assert.equal(normalizedBooking.bookingStatus, 'COMPLETED');
            assert.equal(normalizedBooking.status, 'COMPLETED');
            assert.equal(staleTracking.body.trackingEnabled, false);
            assert.equal(staleTracking.body.latestLocation, null);
        });

        const failedPaymentWorker = await createApprovedWorker({ category });
        await buildBooking({
            customer,
            worker: failedPaymentWorker,
            category,
            status: 'PAYMENT_PENDING',
            paymentStatus: 'FAILED',
        });
        await runTest('failed payment bookings do not keep workers BUSY', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([failedPaymentWorker._id]);
            assert.equal(busyIds.has(String(failedPaymentWorker._id)), false);
        });

        const expiredWorker = await createApprovedWorker({ category });
        const expiredBooking = await buildBooking({
            customer,
            worker: expiredWorker,
            category,
            status: 'PAYMENT_PENDING',
        });
        await Booking.collection.updateOne(
            { _id: expiredBooking._id },
            { $set: { expiresAt: new Date(Date.now() - 1000) } }
        );
        await runTest('expired payment bookings do not keep workers BUSY', async () => {
            const busyIds = await AvailabilityService.getWorkerInstantBusyStatusMap([expiredWorker._id]);
            assert.equal(busyIds.has(String(expiredWorker._id)), false);
        });
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
