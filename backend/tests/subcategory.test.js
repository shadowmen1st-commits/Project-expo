process.env.NODE_ENV = 'test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import {
    authHeaderFor,
    createAdmin,
    createApprovedWorker,
    createCustomer,
    createPaidBooking,
    createPricingConfiguration,
    createServiceCategory,
    createCommissionRule,
} from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import ServiceSubcategory from '../src/models/ServiceSubcategory.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import { migrateServiceSubcategories } from '../src/scripts/migrateServiceSubcategories.js';

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`PASS ${name}`);
    } catch (error) {
        failed++;
        failures.push(`${name}: ${error.message}`);
        console.error(`FAIL ${name}: ${error.message}`);
    }
}

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();

    try {
        const admin = await createAdmin();
        const customer = await createCustomer();
        const category = await createServiceCategory();
        const secondOfferedCategory = await createServiceCategory();
        const otherCategory = await createServiceCategory();
        const worker = await createApprovedWorker({
            profile: {
                serviceCategoryIds: [category._id, secondOfferedCategory._id],
                city: 'Test City',
                state: 'Test State',
                postalCode: '123456',
            },
        });
        const otherWorker = await createApprovedWorker({ category: otherCategory });
        const noServicesWorker = await createApprovedWorker({
            profile: {
                serviceCategoryIds: [],
                serviceIds: [category._id],
                primaryServiceCategoryId: category._id,
            },
        });
        await createPricingConfiguration(admin._id);
        await createCommissionRule({ adminId: admin._id, categoryId: category._id });

        const createSubcategory = async (data) => request(app)
            .post('/api/v1/admin/subcategories')
            .set(authHeaderFor(admin))
            .send(data);

        const createdResponse = await createSubcategory({
            categoryId: category._id.toString(),
            name: 'Gas Filling',
            description: 'AC refrigerant gas service',
        });
        assert.equal(createdResponse.status, 201, JSON.stringify(createdResponse.body));
        const gasFilling = createdResponse.body.subcategory;

        await test('admin creates, edits, and deactivates a subcategory', async () => {
            const duplicate = await createSubcategory({
                categoryId: category._id.toString(),
                name: ' gas FILLING ',
            });
            assert.equal(duplicate.status, 409);
            assert.equal(duplicate.body.errorCode, 'DUPLICATE_SUBCATEGORY');

            const edit = await request(app)
                .patch(`/api/v1/admin/subcategories/${gasFilling._id}`)
                .set(authHeaderFor(admin))
                .send({ name: 'AC Gas Filling', description: 'Updated service description' });
            assert.equal(edit.status, 200);
            assert.equal(edit.body.subcategory.name, 'AC Gas Filling');
            assert.equal(edit.body.subcategory.description, 'Updated service description');

            const inactive = await request(app)
                .patch(`/api/v1/admin/subcategories/${gasFilling._id}/status`)
                .set(authHeaderFor(admin))
                .send({ status: 'INACTIVE' });
            assert.equal(inactive.status, 200);
            assert.equal(inactive.body.subcategory.isActive, false);

            const active = await request(app)
                .patch(`/api/v1/admin/subcategories/${gasFilling._id}/status`)
                .set(authHeaderFor(admin))
                .send({ status: 'ACTIVE' });
            assert.equal(active.status, 200);
            assert.equal(active.body.subcategory.isActive, true);

            await request(app)
                .patch(`/api/v1/admin/subcategories/${gasFilling._id}/status`)
                .set(authHeaderFor(admin))
                .send({ status: 'INACTIVE' });
        });

        const activeResponse = await createSubcategory({
            categoryId: category._id.toString(),
            name: 'AC Servicing',
            description: 'Routine service',
        });
        const unselectedServiceResponse = await createSubcategory({
            categoryId: category._id.toString(),
            name: 'Filter Replacement',
        });
        const otherCategorySubcategory = await createSubcategory({
            categoryId: otherCategory._id.toString(),
            name: 'Other Service',
        });

        await test('worker service endpoint returns only that worker’s active offered categories', async () => {
            const response = await request(app)
                .get(`/api/v1/workers/${worker._id}/service-categories`);
            assert.equal(response.status, 200);
            assert.deepEqual(
                response.body.categories.map(item => String(item._id)).sort(),
                [String(category._id), String(secondOfferedCategory._id)].sort()
            );
            assert.ok(!response.body.categories.some(item => String(item._id) === String(otherCategory._id)));
        });

        await test('worker with no saved categories has no customer offerings', async () => {
            const response = await request(app)
                .get(`/api/v1/workers/${noServicesWorker._id}/service-categories`);
            assert.equal(response.status, 200);
            assert.deepEqual(response.body.categories, []);
        });

        await test('customer subcategory endpoint excludes inactive options', async () => {
            const response = await request(app).get(`/api/v1/categories/${category._id}/subcategories`);
            assert.equal(response.status, 200);
            assert.deepEqual(response.body.subcategories.map(item => item.name), ['AC Servicing', 'Filter Replacement']);
            assert.ok(!response.body.subcategories.some(item => String(item._id) === String(gasFilling._id)));
        });

        await test('worker can save only active subcategories under selected parent categories', async () => {
            const response = await request(app)
                .put('/api/v1/worker/verification/professional-details')
                .set(authHeaderFor(worker))
                .send({
                    serviceCategoryIds: [String(category._id), String(secondOfferedCategory._id)],
                    serviceSubcategoryIds: [String(activeResponse.body.subcategory._id)],
                });
            assert.equal(response.status, 200, JSON.stringify(response.body));
            const savedProfile = await WorkerProfile.findOne({ userId: worker._id });
            assert.deepEqual(savedProfile.serviceSubcategoryIds.map(String), [String(activeResponse.body.subcategory._id)]);
            const offerings = await request(app).get(`/api/v1/workers/${worker._id}/service-categories`);
            assert.deepEqual(offerings.body.subcategoryIds, [String(activeResponse.body.subcategory._id)]);

            const invalid = await request(app)
                .put('/api/v1/worker/verification/professional-details')
                .set(authHeaderFor(worker))
                .send({
                    serviceCategoryIds: [String(category._id)],
                    serviceSubcategoryIds: [String(otherCategorySubcategory.body.subcategory._id)],
                });
            assert.equal(invalid.status, 400);
            assert.equal(invalid.body.errorCode, 'SERVICE_SUBCATEGORY_NOT_ALLOWED');

            const inactive = await request(app)
                .put('/api/v1/worker/verification/professional-details')
                .set(authHeaderFor(worker))
                .send({
                    serviceCategoryIds: [String(category._id)],
                    serviceSubcategoryIds: [String(gasFilling._id)],
                });
            assert.equal(inactive.status, 400);
            assert.equal(inactive.body.errorCode, 'SERVICE_SUBCATEGORY_NOT_ALLOWED');
        });

        const oldCategory = await ServiceCategory.create({
            name: 'Legacy Service',
            slug: 'legacy-service',
            description: 'Existing embedded subcategory data',
            subcategories: [{ name: 'Legacy Task', slug: 'legacy-task', description: 'Existing task' }],
        });
        await test('legacy embedded subcategories migrate idempotently without deleting source data', async () => {
            const first = await migrateServiceSubcategories();
            const second = await migrateServiceSubcategories();
            const migrated = await ServiceSubcategory.findOne({ categoryId: oldCategory._id, normalizedName: 'legacy task' });
            const retainedCategory = await ServiceCategory.findById(oldCategory._id);
            assert.ok(first.migrated >= 1);
            assert.equal(second.migrated, 0);
            assert.ok(migrated);
            assert.equal(migrated.status, 'ACTIVE');
            assert.equal(retainedCategory.subcategories[0].name, 'Legacy Task');
        });

        const start = new Date(Date.now() + 5 * 86400000);
        const end = new Date(start.getTime() + 2 * 3600000);
        const makeBookingPayload = (overrides = {}) => ({
            workerId: String(worker._id),
            serviceCategoryId: String(category._id),
            serviceAddress: '123 Subcategory Test Street',
            addressSnapshot: {
                houseNumber: '123',
                street: 'Subcategory Test Street',
                city: 'Test City',
                state: 'Test State',
                pincode: '123456',
            },
            scheduledStart: start.toISOString(),
            scheduledEnd: end.toISOString(),
            pricingType: 'HOURLY',
            bookingType: 'SCHEDULED',
            ...overrides,
        });

        await test('booking rejects subcategories from a different parent category', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({ subcategoryId: otherCategorySubcategory.body.subcategory._id }));
            assert.equal(response.status, 400);
            assert.equal(response.body.errorCode, 'SUBCATEGORY_NOT_AVAILABLE');
        });

        await test('booking rejects a category the assigned worker does not offer', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({
                    workerId: String(otherWorker._id),
                    subcategoryId: activeResponse.body.subcategory._id,
                    scheduledStart: new Date(start.getTime() + 86400000).toISOString(),
                    scheduledEnd: new Date(end.getTime() + 86400000).toISOString(),
                }));
            assert.equal(response.status, 400);
            assert.equal(response.body.errorCode, 'WORKER_SERVICE_MISMATCH');
        });

        await test('booking rejects an active subcategory the worker has not selected', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({
                    subcategoryId: unselectedServiceResponse.body.subcategory._id,
                    scheduledStart: new Date(start.getTime() + 6 * 86400000).toISOString(),
                    scheduledEnd: new Date(end.getTime() + 6 * 86400000).toISOString(),
                }));
            assert.equal(response.status, 400);
            assert.equal(response.body.errorCode, 'WORKER_SUBCATEGORY_MISMATCH');
        });

        await test('admin can archive a subcategory without deleting its record', async () => {
            const response = await request(app)
                .patch(`/api/v1/admin/subcategories/${unselectedServiceResponse.body.subcategory._id}/archive`)
                .set(authHeaderFor(admin));
            assert.equal(response.status, 200);
            assert.equal(response.body.subcategory.status, 'ARCHIVED');
            assert.equal(response.body.subcategory.isActive, false);
            assert.ok(await ServiceSubcategory.findById(unselectedServiceResponse.body.subcategory._id));
            const publicOptions = await request(app).get(`/api/v1/categories/${category._id}/subcategories`);
            assert.deepEqual(publicOptions.body.subcategories.map(item => item.name), ['AC Servicing']);
        });

        await test('booking rejects an offered category when worker has explicitly saved no categories', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({
                    workerId: String(noServicesWorker._id),
                    subcategoryId: activeResponse.body.subcategory._id,
                    scheduledStart: new Date(start.getTime() + 4 * 86400000).toISOString(),
                    scheduledEnd: new Date(end.getTime() + 4 * 86400000).toISOString(),
                }));
            assert.equal(response.status, 400);
            assert.equal(response.body.errorCode, 'WORKER_SERVICE_MISMATCH');
        });

        await test('booking succeeds with only a valid main category and no subcategory ID', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({
                    scheduledStart: new Date(start.getTime() + 2 * 86400000).toISOString(),
                    scheduledEnd: new Date(end.getTime() + 2 * 86400000).toISOString(),
                }));
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(response.body.booking?.subcategoryId, undefined);
        });

        await test('booking rejects an inactive subcategory', async () => {
            const response = await request(app)
                .post('/api/v1/bookings')
                .set(authHeaderFor(customer))
                .send(makeBookingPayload({
                    subcategoryId: gasFilling._id,
                    scheduledStart: new Date(start.getTime() + 3 * 86400000).toISOString(),
                    scheduledEnd: new Date(end.getTime() + 3 * 86400000).toISOString(),
                }));
            assert.equal(response.status, 400);
            assert.equal(response.body.errorCode, 'SUBCATEGORY_NOT_AVAILABLE');
        });

        const bookingResponse = await request(app)
            .post('/api/v1/bookings')
            .set(authHeaderFor(customer))
            .send(makeBookingPayload({
                subcategoryId: activeResponse.body.subcategory._id,
                workDescription: '  Please inspect the unit before service.  ',
            }));
        await test('booking stores category ID, subcategory ID, and work description', async () => {
            assert.equal(bookingResponse.status, 201, JSON.stringify(bookingResponse.body));
            const booking = await Booking.findById(bookingResponse.body.booking.id);
            assert.equal(String(booking.serviceCategoryId), String(category._id));
            assert.equal(String(booking.subcategoryId), String(activeResponse.body.subcategory._id));
            assert.equal(booking.workDescription, 'Please inspect the unit before service.');
        });

        const existingBooking = await createPaidBooking({ customer, worker, category });
        await test('existing booking without subcategory remains readable', async () => {
            const response = await request(app)
                .get(`/api/v1/bookings/${existingBooking._id}`)
                .set(authHeaderFor(customer));
            assert.equal(response.status, 200);
            assert.equal(response.body.booking.id, String(existingBooking._id));
            assert.equal(response.body.booking.subcategoryId, undefined);
        });

        console.log(`\nSUBCATEGORY_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
        if (failed > 0) throw new Error(failures.join('\n'));
    } finally {
        await stopTestEnvironment();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
