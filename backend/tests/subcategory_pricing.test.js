process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_mock';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'mock_secret';

import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import {
    createCustomer,
    createServiceCategory,
    createApprovedWorker,
    createPricingConfiguration,
    createCommissionRule,
    authHeaderFor,
} from './helpers/testFixtures.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import ServiceSubcategory from '../src/models/ServiceSubcategory.js';
import Booking from '../src/models/Booking.js';
import PaymentOrder from '../src/models/PaymentOrder.js';
import PlatformPricingConfig from '../src/models/PlatformPricingConfig.js';
import { setRazorpayInstance, resetRazorpayInstance } from '../src/services/payments/RazorpayProvider.js';

let passed = 0;
let executed = 0;
const test = async (name, fn) => {
    executed += 1;
    try {
        await fn();
        passed += 1;
        console.log(`PASS ${name}`);
    } catch (err) {
        console.error(`FAIL ${name}: ${err.message}`);
        process.exitCode = 1;
    }
};

const run = async () => {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    try {
        await createPricingConfiguration();
        await createCommissionRule();
        const customer = await createCustomer();
        const customerAuth = authHeaderFor(customer);

        const cat = await createServiceCategory({ name: 'Government Works' });
        const otherCat = await createServiceCategory({ name: 'Other Works' });

        const fixedSub = await ServiceSubcategory.create({
            categoryId: cat._id,
            name: 'RTO Office Assistance',
            normalizedName: 'rto office assistance',
            slug: 'rto-office-assistance',
            basePrice: 249,
            pricingType: 'FIXED',
            currency: 'INR',
            minimumDuration: 1,
            status: 'ACTIVE',
            isActive: true,
        });
        const hourlySub = await ServiceSubcategory.create({
            categoryId: cat._id,
            name: 'Banking Assistance',
            normalizedName: 'banking assistance',
            slug: 'banking-assistance',
            basePrice: 199,
            pricingType: 'HOURLY',
            currency: 'INR',
            minimumDuration: 2,
            status: 'ACTIVE',
            isActive: true,
        });
        const dailySub = await ServiceSubcategory.create({
            categoryId: cat._id,
            name: 'Full Day Escort',
            normalizedName: 'full day escort',
            slug: 'full-day-escort',
            basePrice: 999,
            pricingType: 'DAILY',
            currency: 'INR',
            minimumDuration: 1,
            status: 'ACTIVE',
            isActive: true,
        });
        const inactiveSub = await ServiceSubcategory.create({
            categoryId: cat._id,
            name: 'Inactive Sub',
            normalizedName: 'inactive sub',
            slug: 'inactive-sub',
            basePrice: 100,
            pricingType: 'FIXED',
            currency: 'INR',
            minimumDuration: 1,
            status: 'INACTIVE',
            isActive: false,
        });
        const unmatchedSub = await ServiceSubcategory.create({
            categoryId: cat._id,
            name: 'Unmatched Sub',
            normalizedName: 'unmatched sub',
            slug: 'unmatched-sub',
            basePrice: 150,
            pricingType: 'FIXED',
            currency: 'INR',
            minimumDuration: 1,
            status: 'ACTIVE',
            isActive: true,
        });

        const worker = await createApprovedWorker({
            category: cat,
            user: {
                location: { type: 'Point', coordinates: [77.12, 28.64] },
            },
            profile: {
                hourlyRate: 10000,
                dailyRate: 80000,
                currentLocation: { type: 'Point', coordinates: [77.12, 28.64] },
                serviceRadiusKm: 40,
                serviceSubcategoryIds: [fixedSub._id, hourlySub._id, dailySub._id],
            },
        });

        const basePayload = (subcategoryId, hours = 1, dayOffset = 1) => {
            const start = new Date(Date.now() + dayOffset * 24 * 60 * 60 * 1000);
            start.setUTCHours(4, 30, 0, 0); // 10:00 IST
            const end = new Date(start.getTime() + hours * 60 * 60 * 1000);
            return {
                workerId: String(worker._id),
                serviceCategoryId: String(cat._id),
                subcategoryId: String(subcategoryId),
                scheduledStart: start.toISOString(),
                scheduledEnd: end.toISOString(),
                serviceAddress: 'Rajouri Garden, New Delhi',
                paymentMethod: 'CASH',
            };
        };

        await test('FIXED subcategory pricing ignores client price and saves snapshot', async () => {
            const res = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send({ ...basePayload(fixedSub._id, 2, 2), baseAmount: 1, totalAmount: 1 });
            assert.equal(res.status, 201, res.body?.message);
            const b = await Booking.findById(res.body.booking._id || res.body.booking.id).lean();
            assert.equal(b.pricingSnapshot.pricingType, 'FIXED');
            assert.equal(b.pricingSnapshot.baseAmountPaise, 24900);
            assert.equal(b.pricingSnapshot.basePricePaise, 24900);
            assert.equal(b.pricingSnapshot.subcategoryName, 'RTO Office Assistance');
            assert.equal(String(b.pricingSnapshot.subcategoryId), String(fixedSub._id));
        });

        await test('HOURLY subcategory pricing enforces minimumDuration', async () => {
            const resFail = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(basePayload(hourlySub._id, 1, 3));
            assert.equal(resFail.status, 400, resFail.body?.message);

            const resOk = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(basePayload(hourlySub._id, 2, 4));
            assert.equal(resOk.status, 201, resOk.body?.message);
            const bOk = await Booking.findById(resOk.body.booking._id || resOk.body.booking.id).lean();
            assert.equal(bOk.pricingSnapshot.baseAmountPaise, 19900 * 2);
            assert.equal(bOk.pricingSnapshot.quantity, 2);
        });

        await test('DAILY subcategory pricing calculates daily rate', async () => {
            const payload = basePayload(dailySub._id, 8, 5);
            const day = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
            day.setUTCHours(4, 30, 0, 0); // 10:00 IST
            payload.scheduledStart = day.toISOString();
            payload.scheduledEnd = new Date(day.getTime() + 8 * 60 * 60 * 1000).toISOString();
            const res = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(payload);
            assert.equal(res.status, 201, res.body?.message);
            const bDaily = await Booking.findById(res.body.booking._id || res.body.booking.id).lean();
            assert.equal(bDaily.pricingSnapshot.pricingType, 'DAILY');
            assert.equal(bDaily.pricingSnapshot.baseAmountPaise, 99900);
            assert.equal(bDaily.pricingSnapshot.quantity, 1);
        });

        await test('Inactive subcategory is rejected', async () => {
            const res = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(basePayload(inactiveSub._id, 1, 6));
            assert.equal(res.status, 400);
        });

        await test('Wrong category/subcategory combination is rejected', async () => {
            const payload = basePayload(fixedSub._id, 1, 7);
            payload.serviceCategoryId = String(otherCat._id);
            const res = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(payload);
            assert.equal(res.status, 400);
        });

        await test('Worker without requested subcategory is rejected', async () => {
            const res = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(basePayload(unmatchedSub._id, 1, 8));
            assert.equal(res.status, 400);
        });

        await test('Payment order uses saved subcategory booking totalAmount and blocks other customers', async () => {
            const otherCustomer = await createCustomer();
            const onlinePayload = { ...basePayload(fixedSub._id, 2, 9), paymentMethod: 'ONLINE' };
            const createRes = await request(app)
                .post('/api/v1/bookings')
                .set(customerAuth)
                .send(onlinePayload);
            assert.equal(createRes.status, 201, createRes.body?.message);
            const bookingId = String(createRes.body.booking._id || createRes.body.booking.id);
            const savedBooking = await Booking.findById(bookingId).lean();
            assert.ok(savedBooking.totalAmount > 24900, 'Expected totalAmount to include platform fee/tax');

            setRazorpayInstance({
                orders: {
                    create: async (params) => ({
                        id: 'order_subcat_test',
                        amount: params.amount,
                        currency: params.currency,
                        status: 'created',
                    }),
                },
            });
            try {
                const orderRes = await request(app)
                    .post('/api/v1/payments/orders')
                    .set(customerAuth)
                    .set('Idempotency-Key', `subcat-pay-${bookingId}`)
                    .send({ bookingId, amount: 1, totalAmount: 1 });
                assert.equal(orderRes.status, 201, orderRes.body?.message);
                const savedOrder = await PaymentOrder.findOne({ bookingId }).lean();
                assert.ok(savedOrder, 'PaymentOrder should be persisted');
                assert.equal(savedOrder.amountPaise, savedBooking.totalAmount);

                const hijackRes = await request(app)
                    .post('/api/v1/payments/orders')
                    .set(authHeaderFor(otherCustomer))
                    .set('Idempotency-Key', `subcat-hijack-${bookingId}`)
                    .send({ bookingId });
                assert.ok(hijackRes.status === 403 || hijackRes.status === 404, `Expected 403/404, got ${hijackRes.status}`);
            } finally {
                resetRazorpayInstance();
            }
        });

        await test('Without PlatformPricingConfig, ₹10/hr x 1hr = ₹10 and ₹100/hr x 2hr = ₹200 customer payable', async () => {
            await PlatformPricingConfig.deleteMany({});
            const tenSub = await ServiceSubcategory.create({
                categoryId: cat._id,
                name: 'Ten Rupee Hourly',
                normalizedName: 'ten rupee hourly',
                slug: 'ten-rupee-hourly',
                basePrice: 10,
                pricingType: 'HOURLY',
                currency: 'INR',
                minimumDuration: 1,
                status: 'ACTIVE',
                isActive: true,
            });
            const hundredSub = await ServiceSubcategory.create({
                categoryId: cat._id,
                name: 'Hundred Rupee Hourly',
                normalizedName: 'hundred rupee hourly',
                slug: 'hundred-rupee-hourly',
                basePrice: 100,
                pricingType: 'HOURLY',
                currency: 'INR',
                minimumDuration: 1,
                status: 'ACTIVE',
                isActive: true,
            });
            await WorkerProfile.updateOne(
                { userId: worker._id },
                { $addToSet: { serviceSubcategoryIds: { $each: [tenSub._id, hundredSub._id] } } }
            );

            const q10 = await request(app)
                .post('/api/v1/pricing/quote')
                .set(customerAuth)
                .send({
                    workerId: String(worker._id),
                    serviceCategoryId: String(cat._id),
                    subcategoryId: String(tenSub._id),
                    scheduledStart: basePayload(tenSub._id, 1, 10).scheduledStart,
                    scheduledEnd: basePayload(tenSub._id, 1, 10).scheduledEnd,
                    pricingType: 'HOURLY',
                    bookingType: 'SCHEDULED',
                });
            assert.equal(q10.status, 201, JSON.stringify(q10.body));
            assert.equal(q10.body.breakdown.baseAmountPaise, 1000);
            assert.equal(q10.body.breakdown.platformFeePaise, 0);
            assert.equal(q10.body.breakdown.taxAmountPaise, 0);
            assert.equal(q10.body.breakdown.totalAmountPaise, 1000);

            const q200 = await request(app)
                .post('/api/v1/pricing/quote')
                .set(customerAuth)
                .send({
                    workerId: String(worker._id),
                    serviceCategoryId: String(cat._id),
                    subcategoryId: String(hundredSub._id),
                    scheduledStart: basePayload(hundredSub._id, 2, 11).scheduledStart,
                    scheduledEnd: basePayload(hundredSub._id, 2, 11).scheduledEnd,
                    pricingType: 'HOURLY',
                    bookingType: 'SCHEDULED',
                });
            assert.equal(q200.status, 201, JSON.stringify(q200.body));
            assert.equal(q200.body.breakdown.totalAmountPaise, 20000);
        });

        console.log(`SUBCATEGORY_PRICING_TESTS_EXECUTED=${executed} PASSED=${passed} FAILED=${executed - passed}`);
    } catch (err) {
        console.error('TEST_RUN_ERROR:', err);
        process.exitCode = 1;
    } finally {
        await stopTestEnvironment();
    }
};

run();
