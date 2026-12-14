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
import PaymentOrder from '../src/models/PaymentOrder.js';
import { setRazorpayInstance } from '../src/services/payments/RazorpayProvider.js';

const run = async (name, action) => {
    await action();
    console.log(`PASS ${name}`);
};

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    try {
        setRazorpayInstance({
            orders: {
                create: async (params) => ({
                    id: `order_mock_${Date.now()}`,
                    amount: params.amount,
                    currency: params.currency,
                    status: 'created',
                    receipt: params.receipt,
                    notes: params.notes,
                }),
            },
            payments: {
                fetch: async () => ({
                    amount: 6250,
                    currency: 'INR',
                    method: 'upi',
                    captured: true,
                    status: 'captured',
                }),
            },
        });
        const customer = await createCustomer();
        const otherCustomer = await createCustomer();
        const category = await createServiceCategory();
        const worker = await createApprovedWorker({ category, profile: { hourlyRate: 25000 } });

        const alreadyPaidBooking = await Booking.create({
            bookingNumber: `OT-NONE-${new mongoose.Types.ObjectId()}`,
            customerId: customer._id,
            workerId: worker._id,
            serviceCategoryId: category._id,
            serviceAddress: 'No overtime test address',
            scheduledStart: new Date(),
            scheduledEnd: new Date(Date.now() + 3600000),
            durationMinutes: 60,
            pricingType: 'HOURLY',
            paymentMethod: 'ONLINE',
            paymentMethodSelected: true,
            baseAmount: 25000,
            platformFee: 0,
            taxAmount: 0,
            totalAmount: 25000,
            commissionPercentage: 10,
            commissionAmount: 2500,
            workerEarning: 22500,
            pricingSnapshot: { hourlyRatePaise: 25000, customerTotalPaise: 25000 },
            bookingStatus: 'COMPLETION_REQUESTED',
            paymentStatus: 'CAPTURED',
            finalBillStatus: 'CONFIRMED',
            finalBillPaise: 25000,
            outstandingBalancePaise: 25000,
            outstandingPaymentStatus: 'PENDING',
        });
        const noOvertimeOrder = await request(app)
            .post('/api/v1/payments/outstanding-order')
            .set(authHeaderFor(customer))
            .set('Idempotency-Key', 'overtime-none-order-1')
            .send({ bookingId: alreadyPaidBooking._id.toString() });
        await run('no additional charge cannot create an outstanding Razorpay order', async () => {
            assert.equal(noOvertimeOrder.status, 409);
            assert.equal(noOvertimeOrder.body.errorCode, 'OUTSTANDING_BALANCE_ALREADY_PAID');
            assert.equal(await PaymentOrder.countDocuments({ bookingId: alreadyPaidBooking._id }), 0);
            const reconciled = await Booking.findById(alreadyPaidBooking._id);
            assert.equal(reconciled.outstandingBalancePaise, 0);
            assert.equal(reconciled.outstandingPaymentStatus, 'NOT_REQUIRED');
        });

        const incrementalBooking = await Booking.create({
            bookingNumber: `OT-INCREMENT-${new mongoose.Types.ObjectId()}`,
            customerId: customer._id,
            workerId: worker._id,
            serviceCategoryId: category._id,
            serviceAddress: 'Incremental charge test address',
            scheduledStart: new Date(),
            scheduledEnd: new Date(Date.now() + 3600000),
            durationMinutes: 60,
            pricingType: 'HOURLY',
            paymentMethod: 'ONLINE',
            paymentMethodSelected: true,
            baseAmount: 10000,
            platformFee: 5000,
            taxAmount: 2700,
            totalAmount: 17700,
            commissionPercentage: 10,
            commissionAmount: 1000,
            workerEarning: 9000,
            pricingSnapshot: { hourlyRatePaise: 10000, customerTotalPaise: 17700 },
            bookingStatus: 'COMPLETION_REQUESTED',
            paymentStatus: 'PAID',
            finalBillStatus: 'CONFIRMED',
            finalBillPaise: 22700,
            outstandingBalancePaise: 5000,
            outstandingPaymentStatus: 'PENDING',
        });
        const incrementalOrder = await request(app)
            .post('/api/v1/payments/outstanding-order')
            .set(authHeaderFor(customer))
            .set('Idempotency-Key', 'overtime-increment-order-1')
            .send({ bookingId: incrementalBooking._id.toString() });
        await run('₹227 final bill creates an outstanding order only for the ₹50 increment over ₹177 paid', async () => {
            assert.equal(incrementalOrder.status, 201);
            assert.equal(incrementalOrder.body.data.amount, 5000);
        });

        const booking = await Booking.create({
            bookingNumber: `OT-${new mongoose.Types.ObjectId()}`,
            customerId: customer._id,
            workerId: worker._id,
            serviceCategoryId: category._id,
            serviceAddress: 'Overtime test address',
            scheduledStart: new Date(),
            scheduledEnd: new Date(Date.now() + 3600000),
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
            bookingStatus: 'COMPLETION_REQUESTED',
            paymentStatus: 'PAID',
            escrowStatus: 'HELD',
            finalBillStatus: 'CONFIRMED',
            finalBillPaise: 31250,
            outstandingBalancePaise: 6250,
            outstandingBalancePaidPaise: 0,
            outstandingPaymentStatus: 'PENDING',
        });

        const createUrl = `/api/v1/payments/outstanding-order`;
        const first = await request(app)
            .post(createUrl)
            .set(authHeaderFor(customer))
            .set('Idempotency-Key', 'overtime-order-key-1')
            .send({ bookingId: booking._id.toString(), amountPaise: 1 });
        await run('creates server-calculated outstanding order and ignores client amount', async () => {
            assert.equal(first.status, 201);
            assert.equal(first.body.data.amount, 6250);
            assert.equal(first.body.data.paymentPurpose, 'OUTSTANDING_BALANCE');
        });

        await run('duplicate order creation returns the same provider order', async () => {
            const duplicate = await request(app)
                .post(createUrl)
                .set(authHeaderFor(customer))
                .set('Idempotency-Key', 'overtime-order-key-1')
                .send({ bookingId: booking._id.toString(), amountPaise: 999999 });
            assert.equal(duplicate.status, 201);
            assert.equal(duplicate.body.data.internalPaymentOrderId, first.body.data.internalPaymentOrderId);
            assert.equal(duplicate.body.data.amount, 6250);
        });

        await run('concurrent order requests produce one active provider order', async () => {
            const concurrent = await Promise.all([
                request(app).post(createUrl).set(authHeaderFor(customer)).set('Idempotency-Key', 'overtime-concurrent-1').send({ bookingId: booking._id.toString() }),
                request(app).post(createUrl).set(authHeaderFor(customer)).set('Idempotency-Key', 'overtime-concurrent-2').send({ bookingId: booking._id.toString() }),
            ]);
            assert.equal(concurrent.every((response) => response.status === 201), true);
            assert.equal(concurrent[0].body.data.internalPaymentOrderId, concurrent[1].body.data.internalPaymentOrderId);
        });

        await run('wrong customer cannot create outstanding order', async () => {
            const wrong = await request(app)
                .post(createUrl)
                .set(authHeaderFor(otherCustomer))
                .set('Idempotency-Key', 'overtime-order-key-2')
                .send({ bookingId: booking._id.toString() });
            assert.equal(wrong.status, 403);
        });

        await run('invalid signature is rejected', async () => {
            const invalid = await request(app)
                .post('/api/v1/payments/verify')
                .set(authHeaderFor(customer))
                .send({
                    internalPaymentOrderId: first.body.data.internalPaymentOrderId,
                    razorpay_order_id: first.body.data.razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_invalid',
                    razorpay_signature: 'definitely_invalid',
                });
            assert.equal(invalid.status, 400);
            assert.equal(invalid.body.errorCode, 'PAYMENT_SIGNATURE_INVALID');
        });

        await run('valid signature marks only the outstanding balance paid', async () => {
            const verified = await request(app)
                .post('/api/v1/payments/verify')
                .set(authHeaderFor(customer))
                .send({
                    internalPaymentOrderId: first.body.data.internalPaymentOrderId,
                    razorpay_order_id: first.body.data.razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_overtime_1',
                    razorpay_signature: 'SANDBOX_MOCK_SIGNATURE',
                });
            assert.equal(verified.status, 200, JSON.stringify(verified.body));
            assert.equal(verified.body.data.paymentPurpose, 'OUTSTANDING_BALANCE');
            const fresh = await Booking.findById(booking._id);
            assert.equal(fresh.outstandingBalancePaidPaise, 6250);
            assert.equal(fresh.outstandingPaymentStatus, 'PAID');
        });

        await run('already-paid balance cannot create another order', async () => {
            const paid = await request(app)
                .post(createUrl)
                .set(authHeaderFor(customer))
                .set('Idempotency-Key', 'overtime-order-key-3')
                .send({ bookingId: booking._id.toString() });
            assert.equal(paid.status, 409);
            assert.equal(paid.body.errorCode, 'OUTSTANDING_BALANCE_ALREADY_PAID');
        });

        await run('unapproved final bill is rejected', async () => {
            const pending = await Booking.findByIdAndUpdate(
                booking._id,
                { $set: { finalBillStatus: 'PENDING', outstandingBalancePaidPaise: 0, outstandingBalancePaise: 6250, outstandingPaymentStatus: 'PENDING' } },
                { new: true }
            );
            const result = await request(app)
                .post(createUrl)
                .set(authHeaderFor(customer))
                .set('Idempotency-Key', 'overtime-order-key-4')
                .send({ bookingId: pending._id.toString() });
            assert.equal(result.status, 409);
            assert.equal(result.body.errorCode, 'FINAL_BILL_NOT_APPROVED');
        });

        await run('wrong booking and cash booking are rejected', async () => {
            const wrongId = await request(app)
                .post(createUrl)
                .set(authHeaderFor(customer))
                .set('Idempotency-Key', 'overtime-order-key-5')
                .send({ bookingId: new mongoose.Types.ObjectId().toString() });
            assert.equal(wrongId.status, 404);

            await Booking.findByIdAndUpdate(booking._id, {
                $set: { finalBillStatus: 'CONFIRMED', paymentMethod: 'CASH' },
            });
            const cash = await request(app)
                .post(createUrl)
                .set(authHeaderFor(customer))
                .set('Idempotency-Key', 'overtime-order-key-6')
                .send({ bookingId: booking._id.toString() });
            assert.equal(cash.status, 409);
            assert.equal(cash.body.errorCode, 'CASH_BOOKING_OUTSTANDING_NOT_APPLICABLE');
        });

        assert.equal(await PaymentOrder.countDocuments({ bookingId: booking._id }), 1);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
