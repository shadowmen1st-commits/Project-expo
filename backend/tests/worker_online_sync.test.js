process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import {
    createCustomer,
    createServiceCategory,
    createApprovedWorker,
    authHeaderFor,
} from './helpers/testFixtures.js';
import WorkerProfile from '../src/models/WorkerProfile.js';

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
        const customer = await createCustomer();
        const cat = await createServiceCategory({ name: 'Online Sync Test Category' });
        const worker = await createApprovedWorker({
            category: cat,
            profile: {
                isOnline: false,
                location: { type: 'Point', coordinates: [77.1167, 28.6423] },
                serviceRadiusKm: 40,
            },
        });
        const workerAuth = authHeaderFor(worker);
        const customerAuth = authHeaderFor(customer);

        const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
        start.setUTCHours(4, 30, 0, 0); // 10:00 IST
        const end = new Date(start.getTime() + 2 * 60 * 60 * 1000); // 12:00 IST

        await test('Worker goes Online and backend persists isOnline=true', async () => {
            const res = await request(app)
                .patch('/api/v1/worker/online-status')
                .set(workerAuth)
                .send({ isOnline: true });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.isOnline, true);
            const profile = await WorkerProfile.findOne({ userId: worker._id }).lean();
            assert.equal(profile.isOnline, true);
        });

        await test('Customer instant availability reflects Online worker', async () => {
            const res = await request(app)
                .post('/api/v1/bookings/availability/check')
                .set(customerAuth)
                .send({
                    workerId: String(worker._id),
                    serviceCategoryId: String(cat._id),
                    bookingType: 'INSTANT',
                    pricingType: 'HOURLY',
                    scheduledStart: start.toISOString(),
                    scheduledEnd: end.toISOString(),
                    serviceLocation: {
                        latitude: 28.6423,
                        longitude: 77.1167,
                        city: 'New Delhi',
                        state: 'Delhi',
                        postalCode: '110027',
                    },
                });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.available, true);
        });

        await test('Worker goes Offline and backend persists isOnline=false', async () => {
            const res = await request(app)
                .patch('/api/v1/worker/online-status')
                .set(workerAuth)
                .send({ isOnline: false });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.isOnline, false);
            const profile = await WorkerProfile.findOne({ userId: worker._id }).lean();
            assert.equal(profile.isOnline, false);
        });

        await test('Customer instant availability reflects WORKER_OFFLINE', async () => {
            const res = await request(app)
                .post('/api/v1/bookings/availability/check')
                .set(customerAuth)
                .send({
                    workerId: String(worker._id),
                    serviceCategoryId: String(cat._id),
                    bookingType: 'INSTANT',
                    pricingType: 'HOURLY',
                    scheduledStart: start.toISOString(),
                    scheduledEnd: end.toISOString(),
                    serviceLocation: {
                        latitude: 28.6423,
                        longitude: 77.1167,
                        city: 'New Delhi',
                        state: 'Delhi',
                        postalCode: '110027',
                    },
                });
            assert.equal(res.status, 409, JSON.stringify(res.body));
            assert.equal(res.body.errorCode, 'WORKER_OFFLINE');
        });

        await test('Invalid isOnline payload returns 400 and preserves persisted state', async () => {
            const res = await request(app)
                .patch('/api/v1/worker/online-status')
                .set(workerAuth)
                .send({ isOnline: 'yes' });
            assert.equal(res.status, 400);
            const profile = await WorkerProfile.findOne({ userId: worker._id }).lean();
            assert.equal(profile.isOnline, false);
        });

        await test('Customer outside global 40km Delhi boundary is rejected even when worker is Online', async () => {
            await request(app).patch('/api/v1/worker/online-status').set(workerAuth).send({ isOnline: true });
            const res = await request(app)
                .post('/api/v1/bookings/availability/check')
                .set(customerAuth)
                .send({
                    workerId: String(worker._id),
                    serviceCategoryId: String(cat._id),
                    bookingType: 'INSTANT',
                    pricingType: 'HOURLY',
                    scheduledStart: start.toISOString(),
                    scheduledEnd: end.toISOString(),
                    serviceLocation: {
                        latitude: 19.0760,
                        longitude: 72.8777,
                        city: 'Mumbai',
                        state: 'Maharashtra',
                        postalCode: '400001',
                    },
                });
            assert.equal(res.status, 409, JSON.stringify(res.body));
        });

        await test('CUSTOMER_CENTERED mode allows Prayagraj customer within 40km and rejects 41km+', async () => {
            const prevMode = process.env.SERVICE_AREA_MODE;
            process.env.SERVICE_AREA_MODE = 'CUSTOMER_CENTERED';
            try {
                await WorkerProfile.updateOne(
                    { userId: worker._id },
                    { $set: { location: { type: 'Point', coordinates: [81.8463, 25.4358] }, serviceRadiusKm: 40, isOnline: true } }
                );
                const okRes = await request(app)
                    .post('/api/v1/bookings/availability/check')
                    .set(customerAuth)
                    .send({
                        workerId: String(worker._id),
                        serviceCategoryId: String(cat._id),
                        bookingType: 'INSTANT',
                        pricingType: 'HOURLY',
                        scheduledStart: start.toISOString(),
                        scheduledEnd: end.toISOString(),
                        serviceLocation: { latitude: 25.4358, longitude: 81.8463, city: 'Prayagraj', state: 'Uttar Pradesh', postalCode: '211001' },
                    });
                assert.equal(okRes.status, 200, JSON.stringify(okRes.body));

                const farRes = await request(app)
                    .post('/api/v1/bookings/availability/check')
                    .set(customerAuth)
                    .send({
                        workerId: String(worker._id),
                        serviceCategoryId: String(cat._id),
                        bookingType: 'INSTANT',
                        pricingType: 'HOURLY',
                        scheduledStart: start.toISOString(),
                        scheduledEnd: end.toISOString(),
                        serviceLocation: { latitude: 25.8050, longitude: 81.8463, city: 'Prayagraj', state: 'Uttar Pradesh', postalCode: '211001' },
                    });
                assert.equal(farRes.status, 409, JSON.stringify(farRes.body));
            } finally {
                if (prevMode === undefined) delete process.env.SERVICE_AREA_MODE;
                else process.env.SERVICE_AREA_MODE = prevMode;
            }
        });

        console.log(`WORKER_ONLINE_SYNC_TESTS_EXECUTED=${executed} PASSED=${passed} FAILED=${executed - passed}`);
    } finally {
        await stopTestEnvironment();
    }
};

run();
