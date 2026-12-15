process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createCustomer, createApprovedWorker, createAdmin, createPricingConfiguration, createCommissionRule, authHeaderFor } from './helpers/testFixtures.js';
import { seedClientCategories, CLIENT_SERVICE_CATEGORIES } from '../src/seed/seedClientCategories.js';
import { seedEmergencyContacts, OFFICIAL_EMERGENCY_CONTACTS } from '../src/seed/seedEmergencyContacts.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import ServiceSubcategory from '../src/models/ServiceSubcategory.js';
import Booking from '../src/models/Booking.js';

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`PASS ${name}`);
    } catch (e) {
        failed++;
        failures.push(`${name}: ${e.message}`);
        console.error(`FAIL ${name}: ${e.message}`);
    }
}

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        const admin = await createAdmin();
        const customer = await createCustomer();
        await createPricingConfiguration(admin._id);
        await createCommissionRule({ adminId: admin._id });

        await seedClientCategories();
        await seedEmergencyContacts();

        const seededCats = await ServiceCategory.find({ slug: { $in: CLIENT_SERVICE_CATEGORIES.map((c) => c.slug) } });
        const seededSubcategories = await ServiceSubcategory.find({
            categoryId: { $in: seededCats.map(category => category._id) },
            status: 'ACTIVE',
            isActive: true,
        });
        const workerUser = await createApprovedWorker({ category: seededCats[0] });
        await WorkerProfile.findOneAndUpdate(
            { userId: workerUser._id },
            {
                serviceCategoryIds: seededCats.map((c) => c._id),
                serviceSubcategoryIds: seededSubcategories.map(subcategory => subcategory._id),
                isOnline: true,
                isAvailable: true,
            }
        );

        let publicCats = [];

        await test('GET /api/v1/categories returns all 6 required client categories with subcategories', async () => {
            const res = await request(app).get('/api/v1/categories');
            assert.equal(res.status, 200);
            publicCats = res.body.categories || [];
            for (const reqCat of CLIENT_SERVICE_CATEGORIES) {
                const found = publicCats.find((c) => c.slug === reqCat.slug);
                assert.ok(found, `Missing category ${reqCat.name}`);
                assert.equal(found.isActive, true);
                assert.ok(Array.isArray(found.subcategories) && found.subcategories.length === reqCat.subcategories.length);
            }
        });

        await test('GET /api/v1/categories excludes inactive categories', async () => {
            const inactive = await ServiceCategory.create({
                name: 'Inactive Audit Category',
                slug: 'inactive-audit-category',
                description: 'Must not appear in public results.',
                status: 'INACTIVE',
                isActive: false,
            });
            const response = await request(app).get('/api/v1/categories');
            assert.equal(response.status, 200);
            assert.ok(!response.body.categories.some(category => String(category._id) === String(inactive._id)));
        });

        await test('GET /api/v1/categories/:categoryId/subcategories returns seeded active subcategories', async () => {
            const category = publicCats.find(item => item.slug === CLIENT_SERVICE_CATEGORIES[0].slug);
            const response = await request(app).get(`/api/v1/categories/${category._id}/subcategories`);
            assert.equal(response.status, 200);
            assert.deepEqual(
                response.body.subcategories.map(subcategory => subcategory.name).sort(),
                CLIENT_SERVICE_CATEGORIES[0].subcategories.map(subcategory => subcategory.name).sort()
            );
        });

        await test('GET /api/v1/emergency-contacts returns all 4 required emergency categories', async () => {
            const res = await request(app).get('/api/v1/emergency-contacts');
            assert.equal(res.status, 200);
            const list = res.body.contacts || [];
            for (const ec of OFFICIAL_EMERGENCY_CONTACTS) {
                const found = list.find((c) => c.category === ec.category);
                assert.ok(found, `Missing emergency category ${ec.category}`);
                assert.equal(found.isActive, true);
            }
        });

        let createdCatId = null;
        await test('Admin can create a category', async () => {
            const res = await request(app)
                .post('/api/v1/admin/categories')
                .set(authHeaderFor(admin))
                .send({
                    name: 'Audit Test Category',
                    description: 'Temporary audit test category',
                    price: 499,
                    durationHours: 2,
                    isActive: true,
                });
            assert.equal(res.status, 201);
            createdCatId = res.body.category?._id;
            assert.ok(createdCatId);
        });

        await test('Admin can edit a category', async () => {
            const res = await request(app)
                .put(`/api/v1/admin/categories/${createdCatId}`)
                .set(authHeaderFor(admin))
                .send({ name: 'Audit Test Category Updated', price: 599 });
            assert.equal(res.status, 200);
            assert.equal(res.body.category?.name, 'Audit Test Category Updated');
        });

        await test('Admin can deactivate a category and public API excludes it', async () => {
            const patchRes = await request(app)
                .patch(`/api/v1/admin/categories/${createdCatId}/status`)
                .set(authHeaderFor(admin))
                .send({ status: 'INACTIVE' });
            assert.equal(patchRes.status, 200);
            assert.equal(patchRes.body.category?.isActive, false);

            const pubRes = await request(app).get('/api/v1/categories');
            assert.equal(pubRes.status, 200);
            assert.ok(!pubRes.body.categories.some((c) => String(c._id) === String(createdCatId)));
        });

        await test('Admin can reactivate a category and public API restores it', async () => {
            const patchRes = await request(app)
                .patch(`/api/v1/admin/categories/${createdCatId}/status`)
                .set(authHeaderFor(admin))
                .send({ status: 'ACTIVE' });
            assert.equal(patchRes.status, 200);
            assert.equal(patchRes.body.category?.isActive, true);

            const pubRes = await request(app).get('/api/v1/categories');
            assert.equal(pubRes.status, 200);
            assert.ok(pubRes.body.categories.some((c) => String(c._id) === String(createdCatId)));
        });

        for (let i = 0; i < CLIENT_SERVICE_CATEGORIES.length; i++) {
            const reqCat = CLIENT_SERVICE_CATEGORIES[i];
            await test(`Booking succeeds for category: ${reqCat.name}`, async () => {
                const catDoc = publicCats.find((c) => c.slug === reqCat.slug);
                const firstSub = catDoc.subcategories[0]?.name;
                const start = new Date(Date.now() + (i + 3) * 86400000);
                start.setUTCHours(5, 0, 0, 0);
                const end = new Date(start.getTime() + 2 * 3600000);
                const res = await request(app)
                    .post('/api/v1/bookings')
                    .set(authHeaderFor(customer))
                    .send({
                        workerId: String(workerUser._id),
                        serviceCategoryId: String(catDoc._id),
                        subcategoryId: String(catDoc.subcategories[0]._id),
                        subcategoryName: firstSub,
                        bookingType: 'SCHEDULED',
                        scheduledStart: start.toISOString(),
                        scheduledEnd: end.toISOString(),
                        pricingType: 'HOURLY',
                        serviceAddress: '123 Test Street, New Delhi',
                        notes: `Audit booking for ${catDoc.name}`,
                    });
                assert.equal(res.status, 201, `Expected 201 for ${reqCat.name}, got ${res.status}: ${JSON.stringify(res.body)}`);
                const bookingDoc = await Booking.findById(res.body.booking?.id);
                assert.ok(bookingDoc, 'Booking persisted in DB');
                assert.equal(String(bookingDoc.serviceCategoryId), String(catDoc._id));
            });
        }

        await test('GET /api/v1/categories does not seed an empty database', async () => {
            await ServiceCategory.deleteMany({});
            const response = await request(app).get('/api/v1/categories');
            assert.equal(response.status, 200);
            assert.deepEqual(response.body.categories, []);
            assert.equal(await ServiceCategory.countDocuments(), 0);
        });
    } finally {
        await stopTestEnvironment();
    }

    console.log(`CATEGORY_AUDIT_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
    if (failures.length > 0) {
        console.error('FAILURES:', failures);
        process.exit(1);
    }
    process.exit(0);
}

main();
