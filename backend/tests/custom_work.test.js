process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import request from 'supertest';
import mongoose from 'mongoose';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import {
  createCustomer,
  createAdmin,
  createServiceCategory,
  createApprovedWorker,
  authHeaderFor,
} from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import ServiceCategory from '../src/models/ServiceCategory.js';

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
    const govCategory = await createServiceCategory({
      name: 'Government Works',
      slug: 'government-works',
      isActive: true,
    });
    const personalCategory = await createServiceCategory({
      name: 'Personal Works',
      slug: 'personal-works',
      isActive: true,
    });
    const medicalCategory = await createServiceCategory({
      name: 'Medical Works',
      slug: 'medical-works',
      isActive: true,
    });
    const inactiveCategory = await ServiceCategory.create({
      name: 'Inactive Category',
      slug: 'inactive-category',
      description: 'Disabled category',
      baseHourlyRate: 200,
      isActive: false,
    });

    const customer = await createCustomer();
    const otherCustomer = await createCustomer();
    const govWorker1 = await createApprovedWorker({ category: govCategory });
    const govWorker2 = await createApprovedWorker({ category: govCategory });
    const personalWorker = await createApprovedWorker({ category: personalCategory });

    // 1. Post custom work in Government Works
    const govRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: govCategory._id.toString(),
        subcategoryName: 'RTO Office Work',
        customWorkTitle: 'Driving License Address Change at RTO',
        customWorkDescription: 'Need assistance submitting Form 33 and verifying address documents at the regional RTO office.',
        serviceAddress: '45 MG Road, Sector 14, Gurgaon',
        preferredDate: '2026-12-20',
        preferredTime: '10:30 AM',
        budget: 750,
      });

    await test('customer posts custom work in Government Works (201)', () => {
      assert.equal(govRes.status, 201);
      assert.equal(govRes.body.success, true);
      assert.equal(govRes.body.booking.isCustomWork, true);
      assert.equal(govRes.body.booking.bookingStatus, 'REQUESTED');
      assert.equal(govRes.body.booking.worker ?? null, null);
      assert.equal(govRes.body.booking.customWorkTitle, 'Driving License Address Change at RTO');
      assert.equal(govRes.body.booking.customerBudgetPaise, 75000);
    });

    const govCustomBookingId = govRes.body.booking?.id;

    // 2. Post custom work in Personal Works and Medical Works (all categories)
    const personalRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: personalCategory._id.toString(),
        customWorkTitle: 'Bank Passbook Update & Cheque Deposit',
        customWorkDescription: 'Stand in queue and update passbook plus drop KYC form at SBI branch.',
        serviceAddress: '12 Nehru Place, New Delhi',
      });

    await test('customer posts custom work in Personal Works without optional budget (201)', () => {
      assert.equal(personalRes.status, 201);
      assert.equal(personalRes.body.booking.isCustomWork, true);
      assert.equal(personalRes.body.booking.customerBudgetPaise ?? 0, 0);
    });

    const medicalRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: medicalCategory._id.toString(),
        customWorkTitle: 'Collect Lab Reports from AIIMS',
        customWorkDescription: 'Pick up signed pathology report and deliver to residence before evening.',
        serviceAddress: '88 Green Park, New Delhi',
        budget: 400,
      });

    await test('customer posts custom work in Medical Works (201)', () => {
      assert.equal(medicalRes.status, 201);
      assert.equal(medicalRes.body.booking.isCustomWork, true);
    });

    // 3. Validation failures
    const badTitleRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: govCategory._id.toString(),
        customWorkTitle: 'Hi',
        customWorkDescription: 'Valid description with more than ten characters.',
        serviceAddress: '45 MG Road, Sector 14',
      });

    await test('short customWorkTitle returns 400', () => {
      assert.equal(badTitleRes.status, 400);
    });

    const badDescRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: govCategory._id.toString(),
        customWorkTitle: 'Valid Title Here',
        customWorkDescription: 'Too short',
        serviceAddress: '45 MG Road, Sector 14',
      });

    await test('short customWorkDescription returns 400', () => {
      assert.equal(badDescRes.status, 400);
    });

    // 4. Inactive / non-existent category
    const inactiveCatRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: inactiveCategory._id.toString(),
        customWorkTitle: 'Valid Title Here',
        customWorkDescription: 'Valid description with enough details.',
        serviceAddress: '45 MG Road, Sector 14',
      });

    await test('inactive category returns 400', () => {
      assert.equal(inactiveCatRes.status, 400);
    });

    const missingCatRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(customer))
      .send({
        serviceCategoryId: new mongoose.Types.ObjectId().toString(),
        customWorkTitle: 'Valid Title Here',
        customWorkDescription: 'Valid description with enough details.',
        serviceAddress: '45 MG Road, Sector 14',
      });

    await test('non-existent category returns 400', () => {
      assert.equal(missingCatRes.status, 400);
    });

    // 5. Role guard: worker cannot post custom work
    const workerPostRes = await request(app)
      .post('/api/v1/bookings/custom-work')
      .set(authHeaderFor(govWorker1))
      .send({
        serviceCategoryId: govCategory._id.toString(),
        customWorkTitle: 'Worker Trying To Post',
        customWorkDescription: 'Worker should not be allowed to post customer custom work.',
        serviceAddress: '45 MG Road, Sector 14',
      });

    await test('worker role cannot post custom work (403)', () => {
      assert.equal(workerPostRes.status, 403);
    });

    // 6. Customer visibility
    const custListRes = await request(app)
      .get('/api/v1/bookings/customer')
      .set(authHeaderFor(customer));

    await test('customer sees custom work in GET /bookings/customer', () => {
      assert.equal(custListRes.status, 200);
      const found = (custListRes.body.bookings || []).find((b) => String(b.id) === String(govCustomBookingId));
      assert.ok(found, 'Government custom work should appear in customer bookings');
      assert.equal(found.isCustomWork, true);
      assert.equal(found.customWorkTitle, 'Driving License Address Change at RTO');
    });

    const otherCustDetailRes = await request(app)
      .get(`/api/v1/bookings/${govCustomBookingId}`)
      .set(authHeaderFor(otherCustomer));

    await test('other customer cannot view someone else custom work (403)', () => {
      assert.equal(otherCustDetailRes.status, 403);
    });

    // 7. Worker category matching visibility
    const govWorkerListRes = await request(app)
      .get('/api/v1/bookings/worker')
      .set(authHeaderFor(govWorker1));

    await test('matching Government Works worker sees open custom work', () => {
      assert.equal(govWorkerListRes.status, 200);
      const found = (govWorkerListRes.body.bookings || []).find((b) => String(b.id) === String(govCustomBookingId));
      assert.ok(found, 'Matching worker should see open custom work');
      assert.equal(found.bookingStatus, 'REQUESTED');
    });

    const personalWorkerListRes = await request(app)
      .get('/api/v1/bookings/worker')
      .set(authHeaderFor(personalWorker));

    await test('non-matching Personal Works worker does not see Government custom work', () => {
      assert.equal(personalWorkerListRes.status, 200);
      const found = (personalWorkerListRes.body.bookings || []).find((b) => String(b.id) === String(govCustomBookingId));
      assert.equal(found, undefined);
    });

    // 8. Worker claims open custom work atomically
    const unpaidAcceptRes = await request(app)
      .post(`/api/v1/bookings/${govCustomBookingId}/accept`)
      .set(authHeaderFor(govWorker1));

    await test('worker cannot claim custom work before customer payment (402)', async () => {
      assert.equal(unpaidAcceptRes.status, 402);
      const unchanged = await Booking.findById(govCustomBookingId);
      assert.equal(unchanged.workerId, null);
    });

    await Booking.updateOne({ _id: govCustomBookingId }, { $set: { paymentStatus: 'PAID' } });
    const acceptRes = await request(app)
      .post(`/api/v1/bookings/${govCustomBookingId}/accept`)
      .set(authHeaderFor(govWorker1));

    await test('matching worker accepts open custom work (200 -> CONFIRMED)', () => {
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.body.booking.bookingStatus, 'CONFIRMED');
      assert.equal(String(acceptRes.body.booking.worker?.id || acceptRes.body.booking.worker), String(govWorker1._id));
    });

    // 9. Duplicate claim rejected (409)
    const duplicateAcceptRes = await request(app)
      .post(`/api/v1/bookings/${govCustomBookingId}/accept`)
      .set(authHeaderFor(govWorker2));

    await test('second worker cannot claim already-claimed custom work (409)', () => {
      assert.equal(duplicateAcceptRes.status, 409);
    });

    // 10. Admin visibility
    const adminListRes = await request(app)
      .get('/api/v1/bookings/admin')
      .set(authHeaderFor(admin));

    await test('admin sees custom work in GET /bookings/admin', () => {
      assert.equal(adminListRes.status, 200);
      const found = (adminListRes.body.bookings || []).find((b) => String(b.id) === String(govCustomBookingId));
      assert.ok(found, 'Admin should see custom work booking');
      assert.equal(found.isCustomWork, true);
      assert.equal(found.customWorkTitle, 'Driving License Address Change at RTO');
    });

    console.log(`CUSTOM_WORK_TESTS_EXECUTED=${passed + failed} CUSTOM_WORK_TESTS_PASSED=${passed} CUSTOM_WORK_TESTS_FAILED=${failed}`);
    if (failed > 0) {
      console.error('FAILURES:', failures);
      process.exitCode = 1;
    }
  } finally {
    await stopTestEnvironment();
  }
}

main();
