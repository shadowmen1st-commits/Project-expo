process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';
process.env.LOG_LEVEL = 'silent';

import assert from 'node:assert/strict';
import request from 'supertest';
import WorkerProfile from '../src/models/WorkerProfile.js';
import {
    startReplicaSetTestEnvironment,
    stopTestEnvironment,
    createTestApp,
} from './helpers/testEnvironment.js';
import {
    createPaidBooking,
    createServiceCategory,
} from './helpers/testFixtures.js';

const credentials = {
    customer: {
        name: 'Customer Portal Test',
        email: 'customer.portal@example.test',
        phone: '8000000001',
        password: 'StrongPass123',
        role: 'CUSTOMER',
    },
    worker: {
        name: 'Worker Portal Test',
        email: 'worker.portal@example.test',
        phone: '8000000002',
        password: 'StrongPass123',
        role: 'WORKER',
    },
};

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    const failures = [];

    async function check(name, run) {
        try {
            await run();
            console.log(`PASS ${name}`);
        } catch (error) {
            failures.push(`${name}: ${error.message}`);
            console.error(`FAIL ${name}: ${error.message}`);
        }
    }

    try {
        const [customerRegistration, workerRegistration] = await Promise.all([
            request(app).post('/api/auth/register').send(credentials.customer),
            request(app).post('/api/auth/register').send(credentials.worker),
        ]);
        assert.equal(customerRegistration.status, 201);
        assert.equal(workerRegistration.status, 201);

        const customer = customerRegistration.body.user;
        const worker = workerRegistration.body.user;
        const category = await createServiceCategory();
        await WorkerProfile.updateOne(
            { userId: worker.id },
            {
                $set: {
                    verificationStatus: 'APPROVED',
                    isPubliclyVisible: true,
                    serviceCategoryIds: [category._id],
                },
            },
        );
        const booking = await createPaidBooking({
            customer: { _id: customer.id },
            worker: { _id: worker.id },
            category,
        });

        const workerSession = request.agent(app);
        const [customerLogin, workerLogin] = await Promise.all([
            request(app).post('/api/auth/login').send({
                email: credentials.customer.email,
                password: credentials.customer.password,
                requiredRole: 'CUSTOMER',
            }),
            workerSession.post('/api/auth/login').send({
                phone: credentials.worker.phone,
                password: credentials.worker.password,
                requiredRole: 'WORKER',
            }),
        ]);
        assert.equal(customerLogin.status, 200);
        assert.equal(workerLogin.status, 200);
        const customerAuth = { Authorization: `Bearer ${customerLogin.body.accessToken}` };
        const workerAuth = { Authorization: `Bearer ${workerLogin.body.accessToken}` };

        await check('customer credentials authenticate against the backend', async () => {
            assert.equal(customerLogin.body.user.role, 'CUSTOMER');
        });
        await check('worker phone credentials authenticate against the backend', async () => {
            assert.equal(workerLogin.body.user.role, 'WORKER');
        });
        await check('customer dashboard categories load', async () => {
            const response = await request(app).get('/api/categories').set(customerAuth);
            assert.equal(response.status, 200);
            assert.ok(Array.isArray(response.body.categories));
        });
        await check('customer dashboard bookings load', async () => {
            const response = await request(app).get('/api/v1/bookings/customer').set(customerAuth);
            assert.equal(response.status, 200);
            assert.ok(response.body.bookings.some((item) => item.id === booking.id));
        });
        await check('customer wallet dashboard data loads', async () => {
            const response = await request(app).get('/api/wallet/details').set(customerAuth);
            assert.equal(response.status, 200);
            assert.equal(response.body.success, true);
        });
        await check('worker verification profile loads with approved KYC state', async () => {
            const response = await request(app).get('/api/v1/worker/verification').set(workerAuth);
            assert.equal(response.status, 200);
            assert.equal(response.body.data.profile.verificationStatus, 'APPROVED');
        });
        await check('worker assigned jobs load', async () => {
            const response = await request(app).get('/api/v1/bookings/worker').set(workerAuth);
            assert.equal(response.status, 200);
            assert.ok(response.body.bookings.some((item) => item.id === booking.id));
        });
        await check('worker payout dashboard data loads', async () => {
            const [accounts, payouts] = await Promise.all([
                request(app).get('/api/workers/payout-accounts').set(workerAuth),
                request(app).get('/api/workers/payouts').set(workerAuth),
            ]);
            assert.equal(accounts.status, 200);
            assert.equal(payouts.status, 200);
        });
        await check('worker can open assigned booking details', async () => {
            const response = await request(app).get(`/api/v1/bookings/${booking.id}`).set(workerAuth);
            assert.equal(response.status, 200);
            assert.equal(response.body.booking.id, booking.id);
        });
        await check('worker can accept an eligible paid booking', async () => {
            const response = await request(app)
                .post(`/api/v1/bookings/${booking.id}/accept`)
                .set(workerAuth);
            assert.equal(response.status, 200);
            assert.equal(response.body.booking.bookingStatus, 'CONFIRMED');
        });
        await check('customer is blocked from worker APIs', async () => {
            const [profile, jobs, bookings] = await Promise.all([
                request(app).get('/api/v1/worker/verification').set(customerAuth),
                request(app).get('/api/v1/worker/jobs').set(customerAuth),
                request(app).get('/api/v1/bookings/worker').set(customerAuth),
            ]);
            assert.deepEqual([profile.status, jobs.status, bookings.status], [403, 403, 403]);
        });
        await check('worker is blocked from customer and admin APIs', async () => {
            const [customerBookings, adminBookings, adminPayouts] = await Promise.all([
                request(app).get('/api/v1/bookings/customer').set(workerAuth),
                request(app).get('/api/v1/bookings/admin').set(workerAuth),
                request(app).get('/api/admin/payouts').set(workerAuth),
            ]);
            assert.deepEqual(
                [customerBookings.status, adminBookings.status, adminPayouts.status],
                [403, 403, 403],
            );
        });
        await check('worker session logout invalidates the session', async () => {
            const logout = await workerSession.post('/api/auth/logout').send({});
            assert.equal(logout.status, 200);
            assert.equal((await workerSession.get('/api/auth/me')).status, 401);
        });

        console.log(`PORTAL_TEST_CREDENTIALS customer=${credentials.customer.email} worker=${credentials.worker.phone}`);
        if (failures.length) {
            throw new Error(failures.join('\n'));
        }
        console.log('PORTAL_TESTS_FAILED=0');
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
