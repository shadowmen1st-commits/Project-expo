process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
delete process.env.SERVICE_AREA_MODE;

import assert from 'node:assert/strict';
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
import WorkerProfile from '../src/models/WorkerProfile.js';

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
        const category = await createServiceCategory();

        const now = new Date();
        const start = new Date(now.getTime() + 2 * 60 * 60 * 1000);
        const end = new Date(start.getTime() + 60 * 60 * 1000);

        const worker10Km = await createApprovedWorker({
            category,
            profile: {
                isOnline: true,
                serviceRadiusKm: 10,
                hourlyRate: 20000,
                location: { type: 'Point', coordinates: [77.1160, 28.6423] },
            },
        });

        const workerNoGps = await createApprovedWorker({
            category,
            profile: {
                isOnline: true,
                serviceRadiusKm: 10,
                hourlyRate: 20000,
            },
        });
        await WorkerProfile.updateOne(
            { userId: workerNoGps._id },
            { $unset: { location: '' } }
        );

        const offlineWorker = await createApprovedWorker({
            category,
            profile: {
                isOnline: false,
                serviceRadiusKm: 40,
                hourlyRate: 20000,
                location: { type: 'Point', coordinates: [77.1160, 28.6423] },
            },
        });

        const unapprovedWorker = await createApprovedWorker({
            category,
            profile: {
                isOnline: true,
                serviceRadiusKm: 40,
                hourlyRate: 20000,
                location: { type: 'Point', coordinates: [77.1160, 28.6423] },
            },
        });
        await WorkerProfile.updateOne(
            { userId: unapprovedWorker._id },
            { $set: { verificationStatus: 'PENDING' } }
        );

        const checkLocation = (workerId, serviceLocation) =>
            request(app)
                .post('/api/v1/bookings/availability/check')
                .set(authHeaderFor(customer))
                .send({
                    workerId: String(workerId),
                    serviceCategoryId: String(category._id),
                    bookingType: 'INSTANT',
                    pricingType: 'HOURLY',
                    scheduledStart: start.toISOString(),
                    scheduledEnd: end.toISOString(),
                    serviceLocation,
                });

        await runTest('1. Rajouri Garden passes 40 KM platform check', async () => {
            const res = await checkLocation(worker10Km._id, {
                latitude: 28.6423,
                longitude: 77.1160,
                city: 'New Delhi',
                state: 'Delhi',
                postalCode: '110027',
            });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.available, true);
        });

        await runTest('2. Punjabi Bagh passes 40 KM platform check even with worker 10 KM default', async () => {
            const res = await checkLocation(worker10Km._id, {
                latitude: 28.6689,
                longitude: 77.1319,
                city: 'New Delhi',
                state: 'Delhi',
                postalCode: '110026',
            });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.available, true);
        });

        await runTest('3. Other location within 40 KM (Noida ~29 km) passes despite worker 10 KM default', async () => {
            const res = await checkLocation(worker10Km._id, {
                latitude: 28.5355,
                longitude: 77.3910,
                city: 'Noida',
                state: 'Uttar Pradesh',
                postalCode: '201301',
            });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.available, true);
        });

        await runTest('4. Location just outside 40 KM (~41 km) is rejected with 409 WORKER_OUT_OF_SERVICE_AREA', async () => {
            const res = await checkLocation(worker10Km._id, {
                latitude: 29.0110,
                longitude: 77.1160,
                city: 'Sonipat',
                state: 'Haryana',
                postalCode: '131001',
            });
            assert.equal(res.status, 409, JSON.stringify(res.body));
            assert.equal(res.body.errorCode, 'WORKER_OUT_OF_SERVICE_AREA');
        });

        await runTest('5. Worker without valid GPS coordinates passes when customer is in Punjabi Bagh (within 40 KM)', async () => {
            const res = await checkLocation(workerNoGps._id, {
                latitude: 28.6689,
                longitude: 77.1319,
                city: 'New Delhi',
                state: 'Delhi',
                postalCode: '110026',
            });
            assert.equal(res.status, 200, JSON.stringify(res.body));
            assert.equal(res.body.available, true);
        });

        await runTest('6. Offline worker is still rejected with 409 WORKER_OFFLINE inside 40 KM', async () => {
            const res = await checkLocation(offlineWorker._id, {
                latitude: 28.6423,
                longitude: 77.1160,
                city: 'New Delhi',
                state: 'Delhi',
                postalCode: '110027',
            });
            assert.equal(res.status, 409, JSON.stringify(res.body));
            assert.equal(res.body.errorCode, 'WORKER_OFFLINE');
        });

        await runTest('7. Unapproved worker is still rejected inside 40 KM', async () => {
            const res = await checkLocation(unapprovedWorker._id, {
                latitude: 28.6423,
                longitude: 77.1160,
                city: 'New Delhi',
                state: 'Delhi',
                postalCode: '110027',
            });
            assert.equal(res.status, 409, JSON.stringify(res.body));
            assert.equal(res.body.errorCode, 'WORKER_NOT_APPROVED');
        });

        console.log(`SERVICE_AREA_40KM_BOOKING_TESTS_EXECUTED=${passed} PASSED=${passed} FAILED=0`);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
