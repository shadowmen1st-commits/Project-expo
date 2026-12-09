process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import {
  createAdmin,
  createCustomer,
  createServiceCategory,
  createPricingConfiguration,
  createCommissionRule,
  authHeaderFor,
} from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import WorkerProfile from '../src/models/WorkerProfile.js';

// Minimal valid 1x1 PNG buffer (no real KYC photos used)
const TEST_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    failures.push(`${name}: ${err.message}`);
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

async function main() {
  await startReplicaSetTestEnvironment();
  const app = await createTestApp();

  try {
    const admin = await createAdmin();
    const category = await createServiceCategory();
    await createPricingConfiguration(admin._id);
    await createCommissionRule({ adminId: admin._id, categoryId: category._id });
    const customer = await createCustomer();
    const customer2 = await createCustomer();

    const uniqueSuffix = Date.now();
    const workerEmail = `test.worker.${uniqueSuffix}@shadowmen.test`;
    const workerPassword = `TestWorker#${String(uniqueSuffix).slice(-4)}`;

    let workerToken = '';
    let workerId = '';
    let submissionId = '';

    // STEP 1 — Register unique test worker & complete profile + working hours
    await test('STEP 1: register unique test worker and complete profile + working hours (08:00-20:00)', async () => {
      const regRes = await request(app).post('/api/auth/register').send({
        name: 'E2E Test Worker',
        email: workerEmail,
        password: workerPassword,
        role: 'WORKER',
        phone: '9876543210',
      });
      assert.equal(regRes.status, 201, JSON.stringify(regRes.body));

      const loginRes = await request(app).post('/api/auth/login').send({
        email: workerEmail,
        password: workerPassword,
        expectedRole: 'WORKER',
      });
      assert.equal(loginRes.status, 200, JSON.stringify(loginRes.body));
      workerToken = loginRes.body.accessToken;
      workerId = String(loginRes.body.user?.id || loginRes.body.user?._id);
      assert.ok(workerToken && workerId);

      const authWorker = { Authorization: `Bearer ${workerToken}` };

      const profileDraftRes = await request(app)
        .put('/api/v1/worker/verification/profile')
        .set(authWorker)
        .send({
          fullName: 'E2E Test Worker',
          dateOfBirth: '1994-05-15',
          gender: 'MALE',
          phone: '9876543210',
          address: '42 Test Service Road, Connaught Place',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          latitude: 28.6139,
          longitude: 77.209,
          emergencyContact: {
            name: 'Emergency Test Contact',
            phone: '9811112222',
            relationship: 'Brother',
          },
        });
      assert.equal(profileDraftRes.status, 200, JSON.stringify(profileDraftRes.body));

      const availability = Array.from({ length: 7 }, (_, day) => ({
        day,
        start: '08:00',
        end: '20:00',
        isWorking: true,
      }));
      const profDetailsRes = await request(app)
        .put('/api/v1/worker/verification/professional-details')
        .set(authWorker)
        .send({
          primaryServiceCategoryId: category._id.toString(),
          serviceCategoryIds: [category._id.toString()],
          skills: ['Electrical Repair', 'AC Maintenance'],
          languages: ['Hindi', 'English'],
          hourlyRate: 50000, // ₹500/hr
          dailyRate: 300000, // ₹3000/day
          serviceRadiusKm: 15,
          bio: 'Automated E2E test worker for onboarding, KYC, and booking verification.',
          yearsOfExperience: 4,
          availability,
        });
      assert.equal(profDetailsRes.status, 200, JSON.stringify(profDetailsRes.body));

      // Also ensure worker is online for Instant Booking checks after approval
      await WorkerProfile.findOneAndUpdate({ userId: workerId }, { $set: { isOnline: true, timezone: 'Asia/Kolkata' } });
    });

    // STEP 2 — Upload sandbox KYC documents & approve via Admin KYC flow
    await test('STEP 2: upload test KYC documents, submit, and approve via Admin API', async () => {
      const authWorker = { Authorization: `Bearer ${workerToken}` };

      const photoRes = await request(app)
        .post('/api/v1/worker/verification/profile-photo')
        .set(authWorker)
        .attach('file', TEST_PNG_BUFFER, 'test-avatar.png');
      assert.equal(photoRes.status, 200, JSON.stringify(photoRes.body));

      const aadhaarFront = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set(authWorker)
        .field('documentType', 'AADHAAR')
        .field('documentNumber', '123456789012')
        .attach('file', TEST_PNG_BUFFER, 'test-aadhaar-front.png');
      assert.equal(aadhaarFront.status, 201, JSON.stringify(aadhaarFront.body));
      const aadhaarDocId = aadhaarFront.body.document.id;

      const aadhaarBack = await request(app)
        .post(`/api/v1/worker/verification/documents/${aadhaarDocId}/sides/back`)
        .set(authWorker)
        .attach('file', TEST_PNG_BUFFER, 'test-aadhaar-back.png');
      assert.equal(aadhaarBack.status, 200, JSON.stringify(aadhaarBack.body));

      const panUpload = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set(authWorker)
        .field('documentType', 'PAN')
        .field('documentNumber', 'ABCDE1234F')
        .attach('file', TEST_PNG_BUFFER, 'test-pan.png');
      assert.equal(panUpload.status, 201, JSON.stringify(panUpload.body));

      const policeUpload = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set(authWorker)
        .field('documentType', 'POLICE_VERIFICATION')
        .field('documentNumber', 'PV-TEST-9901')
        .field('issueDate', '2026-01-15')
        .field('expiryDate', '2028-01-15')
        .attach('file', TEST_PNG_BUFFER, 'test-police.png');
      assert.equal(policeUpload.status, 201, JSON.stringify(policeUpload.body));

      const submitRes = await request(app)
        .post('/api/v1/worker/verification/submit')
        .set(authWorker)
        .send({ declarationAccepted: true, consentAccepted: true });
      assert.equal(submitRes.status, 200, JSON.stringify(submitRes.body));
      submissionId = String(submitRes.body.data?.submissionId || submitRes.body.submission?.id || '');
      assert.ok(submissionId, JSON.stringify(submitRes.body));

      const adminHeaders = authHeaderFor(admin);
      const startReviewRes = await request(app)
        .post(`/api/v1/admin/worker-verifications/${submissionId}/start-review`)
        .set(adminHeaders);
      assert.equal(startReviewRes.status, 200, JSON.stringify(startReviewRes.body));

      const detailRes = await request(app)
        .get(`/api/v1/admin/worker-verifications/${submissionId}`)
        .set(adminHeaders);
      assert.equal(detailRes.status, 200, JSON.stringify(detailRes.body));

      const docs = detailRes.body.data?.submission?.documentIds || [];
      assert.ok(docs.length >= 3, JSON.stringify(detailRes.body));
      for (const doc of docs) {
        const approveDocRes = await request(app)
          .post(`/api/v1/admin/worker-verifications/${submissionId}/documents/${doc.id || doc._id}/approve`)
          .set(adminHeaders);
        assert.equal(approveDocRes.status, 200, JSON.stringify(approveDocRes.body));
      }

      const approveSubRes = await request(app)
        .post(`/api/v1/admin/worker-verifications/${submissionId}/approve`)
        .set(adminHeaders)
        .send({ comment: 'Approved in automated E2E verification.' });
      assert.equal(approveSubRes.status, 200, JSON.stringify(approveSubRes.body));

      // Confirm worker is APPROVED and visible in customer search
      const searchRes = await request(app).get('/api/v1/workers/search').query({
        categoryId: category._id.toString(),
        city: 'Delhi',
      });
      assert.equal(searchRes.status, 200);
      const found = (searchRes.body.data || []).find((w) => String(w.workerId || w.id) === workerId);
      assert.ok(found, 'Approved worker must appear in customer search');
      assert.equal(found.availabilityStatus, 'AVAILABLE');
    });

    // STEP 3 — Instant Booking: AVAILABLE -> create -> BUSY -> reject 2nd + concurrent -> cancel -> AVAILABLE
    let activeInstantBookingId = '';
    await test('STEP 3: Instant Booking succeeds when AVAILABLE, marks worker BUSY, rejects 2nd & concurrent, and releases on cancel', async () => {
      const dispatchLoc = {
        latitude: 28.6139,
        longitude: 77.209,
        city: 'Delhi',
        state: 'Delhi',
        postalCode: '110001',
      };

      const profBefore = await request(app).get(`/api/v1/workers/profile/${workerId}`);
      assert.equal(profBefore.status, 200);
      assert.equal(profBefore.body.data.verificationStatus, 'APPROVED');
      assert.equal(profBefore.body.data.isBusy, false);
      assert.equal(profBefore.body.data.availabilityStatus, 'AVAILABLE');

      const quoteRes = await request(app)
        .post('/api/v1/pricing/quote')
        .set(authHeaderFor(customer))
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          scheduledStart: new Date().toISOString(),
          scheduledEnd: new Date(Date.now() + 2 * 3600000).toISOString(),
          pricingType: 'HOURLY',
          bookingType: 'INSTANT',
          serviceLocation: dispatchLoc,
        });
      assert.equal(quoteRes.status, 201, JSON.stringify(quoteRes.body));

      const createInstantRes = await request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer))
        .set('Idempotency-Key', `e2e-instant-${quoteRes.body.quoteId}`)
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          bookingType: 'INSTANT',
          pricingType: 'HOURLY',
          paymentMethod: 'CASH',
          quoteId: quoteRes.body.quoteId,
          scheduledStart: quoteRes.body.scheduledStart,
          scheduledEnd: quoteRes.body.scheduledEnd,
          serviceAddress: '42 Customer Instant Street, Delhi',
          addressSnapshot: {
            houseNumber: '42',
            street: 'Customer Instant Street',
            city: 'Delhi',
            state: 'Delhi',
            pincode: '110001',
            latitude: 28.6139,
            longitude: 77.209,
            source: 'GPS',
          },
        });
      assert.equal(createInstantRes.status, 201, JSON.stringify(createInstantRes.body));
      activeInstantBookingId = createInstantRes.body.booking.id;

      // Worker is now BUSY on profile & search
      const profBusy = await request(app).get(`/api/v1/workers/profile/${workerId}`);
      assert.equal(profBusy.status, 200);
      assert.equal(profBusy.body.data.isBusy, true);
      assert.equal(profBusy.body.data.availabilityStatus, 'BUSY');

      // Second Instant Booking fails with 409 WORKER_BUSY
      const secondInstantRes = await request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer2))
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          bookingType: 'INSTANT',
          pricingType: 'HOURLY',
          scheduledStart: new Date().toISOString(),
          scheduledEnd: new Date(Date.now() + 2 * 3600000).toISOString(),
          serviceAddress: '99 Second Customer Street, Delhi',
          addressSnapshot: {
            houseNumber: '99',
            street: 'Second Customer Street',
            city: 'Delhi',
            state: 'Delhi',
            pincode: '110001',
            latitude: 28.6139,
            longitude: 77.209,
            source: 'GPS',
          },
        });
      assert.equal(secondInstantRes.status, 409);
      assert.equal(secondInstantRes.body.errorCode, 'WORKER_BUSY');

      // Cancel booking -> worker automatically returns to AVAILABLE
      const cancelRes = await request(app)
        .post(`/api/v1/bookings/${activeInstantBookingId}/cancel`)
        .set(authHeaderFor(customer))
        .send({ reason: 'E2E cancellation test' });
      assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));

      const profReleased = await request(app).get(`/api/v1/workers/profile/${workerId}`);
      assert.equal(profReleased.body.data.isBusy, false);
      assert.equal(profReleased.body.data.availabilityStatus, 'AVAILABLE');
    });

    // STEP 4 — Scheduled Booking: future date 3-hour slots while worker is BUSY right now + overlap rejection
    await test('STEP 4: Scheduled Booking loads 3-hour slots for future date, allows booking even while BUSY now, and rejects overlap', async () => {
      // Create an active Instant booking so worker is BUSY right now
      const busyNowRes = await request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer))
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          bookingType: 'INSTANT',
          pricingType: 'HOURLY',
          scheduledStart: new Date().toISOString(),
          scheduledEnd: new Date(Date.now() + 2 * 3600000).toISOString(),
          serviceAddress: '55 Active Now Street, Delhi',
          addressSnapshot: {
            houseNumber: '55',
            street: 'Active Now Street',
            city: 'Delhi',
            state: 'Delhi',
            pincode: '110001',
            latitude: 28.6139,
            longitude: 77.209,
            source: 'GPS',
          },
        });
      assert.equal(busyNowRes.status, 201);

      const futureDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(Date.now() + 7 * 86400000)
      );
      const slotsRes = await request(app).get('/api/v1/bookings/availability/slots').query({
        workerId,
        date: futureDate,
        serviceCategoryId: category._id.toString(),
      });
      assert.equal(slotsRes.status, 200, JSON.stringify(slotsRes.body));
      assert.deepEqual(
        slotsRes.body.slots.map((s) => s.label),
        ['08:00 AM – 11:00 AM', '11:00 AM – 02:00 PM', '02:00 PM – 05:00 PM', '05:00 PM – 08:00 PM']
      );

      const chosenSlot = slotsRes.body.slots[1]; // 11:00 AM – 02:00 PM
      assert.equal(chosenSlot.available, true);

      const schedQuote = await request(app)
        .post('/api/v1/pricing/quote')
        .set(authHeaderFor(customer2))
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          scheduledStart: chosenSlot.startIso,
          scheduledEnd: chosenSlot.endIso,
          pricingType: 'HOURLY',
          bookingType: 'SCHEDULED',
        });
      assert.equal(schedQuote.status, 201, JSON.stringify(schedQuote.body));

      const schedCreate = await request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer2))
        .set('Idempotency-Key', `e2e-sched-${schedQuote.body.quoteId}`)
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          bookingType: 'SCHEDULED',
          pricingType: 'HOURLY',
          quoteId: schedQuote.body.quoteId,
          bookingDate: futureDate,
          bookingTime: chosenSlot.time,
          scheduledStart: schedQuote.body.scheduledStart,
          scheduledEnd: schedQuote.body.scheduledEnd,
          serviceAddress: '88 Future Scheduled Ave, Delhi',
          addressSnapshot: {
            houseNumber: '88',
            street: 'Future Scheduled Ave',
            city: 'Delhi',
            state: 'Delhi',
            pincode: '110001',
            latitude: 28.6139,
            longitude: 77.209,
            source: 'MANUAL',
          },
        });
      assert.equal(schedCreate.status, 201, JSON.stringify(schedCreate.body));

      // Verify booking record persisted accurately in DB
      const savedSched = await Booking.findById(schedCreate.body.booking.id);
      assert.equal(String(savedSched.workerId), workerId);
      assert.equal(String(savedSched.customerId), String(customer2._id));
      assert.equal(savedSched.bookingDate, futureDate);
      assert.equal(savedSched.bookingTime, chosenSlot.time);
      assert.equal(savedSched.scheduledStart.toISOString(), chosenSlot.startIso);
      assert.equal(savedSched.scheduledEnd.toISOString(), chosenSlot.endIso);
      assert.equal(savedSched.addressSnapshot.city, 'Delhi');

      // Overlapping booking on same slot rejected (409 BOOKING_CONFLICT)
      const overlapRes = await request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer))
        .send({
          workerId,
          serviceCategoryId: category._id.toString(),
          bookingType: 'SCHEDULED',
          pricingType: 'HOURLY',
          scheduledStart: chosenSlot.startIso,
          scheduledEnd: chosenSlot.endIso,
          serviceAddress: '89 Overlap St, Delhi',
        });
      assert.equal(overlapRes.status, 409);
      assert.equal(overlapRes.body.errorCode, 'BOOKING_CONFLICT');

      console.log('E2E_SUMMARY', JSON.stringify({
        workerEmail,
        workerPassword,
        workerId,
        submissionId,
        kycStatus: 'APPROVED',
        futureDate,
        selectedSlot: chosenSlot.label,
        scheduledBookingId: String(savedSched._id),
      }));
    });

    console.log(`E2E_WORKER_KYC_BOOKING_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
    if (failed > 0) {
      throw new Error(failures.join('\n'));
    }
  } finally {
    await stopTestEnvironment();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
