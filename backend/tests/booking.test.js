process.env.NODE_ENV='test'; process.env.PAYMENT_PROVIDER='mock'; process.env.PAYMENT_PROVIDER_MODE='mock'; process.env.PAYOUT_PROVIDER='mock'; process.env.PAYOUT_PROVIDER_MODE='mock';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createCustomer, createAdmin, createServiceCategory, createApprovedWorker, createPricingConfiguration, createCommissionRule, authHeaderFor } from './helpers/testFixtures.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import Booking from '../src/models/Booking.js';
import PriceQuote from '../src/models/PriceQuote.js';
import AvailabilityService from '../src/services/availabilityService.js';
import AuditLog from '../src/models/AuditLog.js';
import PaymentOrder from '../src/models/PaymentOrder.js';
import PaymentTransaction from '../src/models/PaymentTransaction.js';
import { secureOtpHash } from '../src/services/WorkTimerService.js';
import { buildThreeHourSlotsFromWorker, parseWorkingHoursMessage } from '../../hyperlocal-mobile/src/utils/bookingSlots.mjs';

let passed=0,failed=0; const failures=[];
async function test(name,fn){try{await fn();passed++;console.log(`PASS ${name}`);}catch(e){failed++;failures.push(`${name}: ${e.message}`);console.error(`FAIL ${name}: ${e.message}`);}}
function dateTimeInTimezone(dateStr, hour, minute = 0, timeZone = 'Asia/Kolkata') {
  const [year, month, day] = dateStr.split('-').map(Number);
  const approximate = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(approximate)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );
  const observedWallTime = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute)
  );
  const targetWallTime = Date.UTC(year, month - 1, day, hour, minute);
  return new Date(targetWallTime - (observedWallTime - approximate.getTime()));
}

async function main(){
 await startReplicaSetTestEnvironment(); const app=await createTestApp();
 const { setRazorpayInstance, resetRazorpayInstance } = await import('../src/services/payments/RazorpayProvider.js');
 try {
  const admin=await createAdmin(); const category=await createServiceCategory(); await createPricingConfiguration(admin._id); await createCommissionRule({adminId:admin._id,categoryId:category._id});
  const customer=await createCustomer(); const otherCustomer=await createCustomer(); const worker=await createApprovedWorker({category}); const otherWorker=await createApprovedWorker({category}); const pendingWorker=await createApprovedWorker({category}); await WorkerProfile.findOneAndUpdate({userId:pendingWorker._id},{verificationStatus:'PENDING_APPROVAL'});
  const start=new Date(Date.now()+3*86400000); start.setUTCHours(10,0,0,0); const end=new Date(start.getTime()+2*3600000);
  const payload={workerId:worker._id.toString(),serviceCategoryId:category._id.toString(),serviceAddress:'123 Self Contained Test Street',scheduledStart:start.toISOString(),scheduledEnd:end.toISOString(),pricingType:'HOURLY',amount:1,totalAmount:1};
  const created=await request(app).post('/api/v1/bookings').set(authHeaderFor(customer)).send(payload);
  if (created.status !== 201) console.error('CREATE BOOKING ERROR:', created.body);
  await test('customer creates eligible booking',()=>assert.equal(created.status,201)); const bookingId=created.body.booking?.id;
  const initialAdminDetails = await request(app).get(`/api/v1/bookings/admin/${bookingId}`).set(authHeaderFor(admin));
  await test('admin can retrieve populated booking details by booking ID', () => {
    assert.equal(initialAdminDetails.status, 200);
    assert.equal(initialAdminDetails.body.booking._id, bookingId);
    assert.equal(initialAdminDetails.body.booking.customer.email, customer.email);
    assert.equal(initialAdminDetails.body.booking.worker.email, worker.email);
    assert.equal(initialAdminDetails.body.booking.category.name, category.name);
    assert.ok(Array.isArray(initialAdminDetails.body.paymentOrders));
    assert.ok(Array.isArray(initialAdminDetails.body.paymentTransactions));
    assert.ok(Array.isArray(initialAdminDetails.body.statusHistory));
  });
  await test('non-admin cannot retrieve platform booking details', async () => {
    assert.equal((await request(app).get(`/api/v1/bookings/admin/${bookingId}`).set(authHeaderFor(customer))).status, 403);
  });
  await test('admin booking details return 404 for a missing booking ID', async () => {
    assert.equal((await request(app).get(`/api/v1/bookings/admin/${new mongoose.Types.ObjectId()}`).set(authHeaderFor(admin))).status, 404);
  });
  const statusSamples = await Promise.all([
    Booking.create({
      bookingNumber: 'BK-ADMIN-DETAIL-PENDING',
      customerId: customer._id,
      workerId: worker._id,
      serviceCategoryId: category._id,
      serviceAddress: 'Pending test address',
      scheduledStart: start,
      scheduledEnd: end,
      durationMinutes: 120,
      pricingType: 'HOURLY',
      bookingType: 'SCHEDULED',
      baseAmount: 10000,
      platformFee: 1000,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 11000,
      commissionPercentage: 10,
      commissionAmount: 1000,
      workerEarning: 9000,
      bookingStatus: 'PAYMENT_PENDING',
      paymentStatus: 'PENDING',
    }),
    Booking.create({
      bookingNumber: 'BK-ADMIN-DETAIL-COMPLETED',
      customerId: customer._id,
      workerId: worker._id,
      serviceCategoryId: category._id,
      serviceAddress: 'Completed test address',
      scheduledStart: start,
      scheduledEnd: end,
      durationMinutes: 120,
      pricingType: 'HOURLY',
      bookingType: 'SCHEDULED',
      baseAmount: 10000,
      platformFee: 1000,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 11000,
      commissionPercentage: 10,
      commissionAmount: 1000,
      workerEarning: 9000,
      bookingStatus: 'COMPLETED',
      paymentStatus: 'PAID',
      completedAt: new Date(),
    }),
    Booking.create({
      bookingNumber: 'BK-ADMIN-DETAIL-CANCELLED',
      customerId: customer._id,
      workerId: worker._id,
      serviceCategoryId: category._id,
      serviceAddress: 'Cancelled test address',
      scheduledStart: start,
      scheduledEnd: end,
      durationMinutes: 120,
      pricingType: 'HOURLY',
      bookingType: 'SCHEDULED',
      baseAmount: 10000,
      platformFee: 1000,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 11000,
      commissionPercentage: 10,
      commissionAmount: 1000,
      workerEarning: 9000,
      bookingStatus: 'CANCELLED',
      paymentStatus: 'PENDING',
      cancellationReason: 'Customer request',
    }),
  ]);
  await test('admin details resolve the correct pending, completed, cancelled, and scheduled bookings', async () => {
    const responses = await Promise.all(statusSamples.map((sample) =>
      request(app).get(`/api/v1/bookings/admin/${sample._id}`).set(authHeaderFor(admin))
    ));
    assert.deepEqual(responses.map((response) => response.body.booking._id), statusSamples.map((sample) => String(sample._id)));
    assert.deepEqual(responses.map((response) => response.body.booking.bookingStatus), ['PAYMENT_PENDING', 'COMPLETED', 'CANCELLED']);
    assert.ok(responses.every((response) => response.body.booking.bookingType === 'SCHEDULED'));
    assert.equal(responses[2].body.booking.cancellationReason, 'Customer request');
  });
  await test('server ignores client amount',async()=>assert.ok((await Booking.findById(bookingId)).totalAmount>1));
  await test('pricing snapshot is stored',async()=>assert.ok((await Booking.findById(bookingId)).pricingSnapshot.customerTotalPaise>0));
  await test('invalid payment method is rejected', async () => {
    const invalidMethod = await request(app).post('/api/v1/bookings').set(authHeaderFor(customer)).send({
      ...payload,
      paymentMethod: 'BITCOIN',
      scheduledStart: new Date(start.getTime() + 2 * 86400000).toISOString(),
      scheduledEnd: new Date(end.getTime() + 2 * 86400000).toISOString(),
    });
    assert.equal(invalidMethod.status, 400);
  });
  await test('customer cannot book themselves',async()=>assert.equal((await request(app).post('/api/v1/bookings').set(authHeaderFor(customer)).send({...payload,workerId:customer._id.toString(),scheduledStart:new Date(start.getTime()+86400000).toISOString(),scheduledEnd:new Date(end.getTime()+86400000).toISOString()})).status,400));
  await test('unapproved worker cannot be booked',async()=>assert.ok((await request(app).post('/api/v1/bookings').set(authHeaderFor(customer)).send({...payload,workerId:pendingWorker._id.toString(),scheduledStart:new Date(start.getTime()+2*86400000).toISOString(),scheduledEnd:new Date(end.getTime()+2*86400000).toISOString()})).status>=400));
  // Set worker availability to 09:00 - 18:00 for operating-hours testing
  await WorkerProfile.findOneAndUpdate({ userId: worker._id }, { availability: [0,1,2,3,4,5,6].map(day => ({ day, start: '09:00', end: '18:00', isWorking: true })) });

  // Timezone-aware operating hours regression tests (Asia/Kolkata +05:30)
  // 09:00 IST = 03:30 UTC, 11:00 IST = 05:30 UTC
  const tomorrowStr = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  const slot09to11 = { workerId: worker._id.toString(), serviceCategoryId: category._id.toString(), scheduledStart: `${tomorrowStr}T03:30:00.000Z`, scheduledEnd: `${tomorrowStr}T05:30:00.000Z`, pricingType: 'HOURLY' };
  const res09to11 = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot09to11);
  await test('09:00-11:00 IST slot is available (HTTP 200)', () => { assert.equal(res09to11.status, 200); assert.equal(res09to11.body.available, true); });

  const slot10to12 = { workerId: worker._id.toString(), serviceCategoryId: category._id.toString(), scheduledStart: `${tomorrowStr}T04:30:00.000Z`, scheduledEnd: `${tomorrowStr}T06:30:00.000Z`, pricingType: 'HOURLY' };
  const res10to12 = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot10to12);
  await test('10:00-12:00 IST slot is available (HTTP 200)', () => { assert.equal(res10to12.status, 200); assert.equal(res10to12.body.available, true); });

  const slot16to18 = { workerId: worker._id.toString(), serviceCategoryId: category._id.toString(), scheduledStart: `${tomorrowStr}T10:30:00.000Z`, scheduledEnd: `${tomorrowStr}T12:30:00.000Z`, pricingType: 'HOURLY' };
  const res16to18 = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot16to18);
  await test('16:00-18:00 IST slot is available (HTTP 200)', () => { assert.equal(res16to18.status, 200); assert.equal(res16to18.body.available, true); });

  const slot17to19 = { workerId: worker._id.toString(), serviceCategoryId: category._id.toString(), scheduledStart: `${tomorrowStr}T11:30:00.000Z`, scheduledEnd: `${tomorrowStr}T13:30:00.000Z`, pricingType: 'HOURLY' };
  const res17to19 = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot17to19);
  await test('17:00+2h slot exceeding 18:00 is rejected as outside working hours', () => { assert.equal(res17to19.status, 409); assert.equal(res17to19.body.errorCode, 'OUTSIDE_WORKING_HOURS'); });

  const slot18to19 = { workerId: worker._id.toString(), serviceCategoryId: category._id.toString(), scheduledStart: `${tomorrowStr}T12:30:00.000Z`, scheduledEnd: `${tomorrowStr}T13:30:00.000Z`, pricingType: 'HOURLY' };
  const res18to19 = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot18to19);
  await test('18:00+1h slot starting at 18:00 is rejected as outside working hours', () => { assert.equal(res18to19.status, 409); assert.equal(res18to19.body.errorCode, 'OUTSIDE_WORKING_HOURS'); });

  const tomorrowWeekday = new Date(`${tomorrowStr}T12:00:00.000Z`).getUTCDay();
  const unavailableWorkerProfile = await WorkerProfile.findOne({ userId: worker._id });
  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { isTemporarilyUnavailable: true } });
  const unavailableRes = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot09to11);
  await test('temporarily unavailable worker returns a specific 409 reason', () => {
    assert.equal(unavailableRes.status, 409);
    assert.equal(unavailableRes.body.errorCode, 'WORKER_UNAVAILABLE');
  });
  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { isTemporarilyUnavailable: false } });

  await WorkerProfile.updateOne({ userId: worker._id }, {
    $set: { availability: [{ day: tomorrowWeekday, start: '09:00', end: '18:00', isWorking: false }] },
  });
  const nonWorkingDayRes = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot09to11);
  await test('non-working day returns a specific 409 reason', () => {
    assert.equal(nonWorkingDayRes.status, 409);
    assert.equal(nonWorkingDayRes.body.errorCode, 'WORKER_NOT_WORKING_TODAY');
  });
  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { availability: unavailableWorkerProfile.availability } });

  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { leaveDates: [new Date(`${tomorrowStr}T00:00:00.000Z`)] } });
  const leaveRes = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot09to11);
  await test('worker leave date returns a specific 409 reason', () => {
    assert.equal(leaveRes.status, 409);
    assert.equal(leaveRes.body.errorCode, 'WORKER_ON_LEAVE');
  });
  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { leaveDates: [] } });

  await WorkerProfile.updateOne({ userId: worker._id }, {
    $set: { blockedRanges: [{ start: slot09to11.scheduledStart, end: slot09to11.scheduledEnd }] },
  });
  const blockedRes = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send(slot09to11);
  await test('worker blocked range returns a specific 409 reason', () => {
    assert.equal(blockedRes.status, 409);
    assert.equal(blockedRes.body.errorCode, 'WORKER_BLOCKED');
  });
  await WorkerProfile.updateOne({ userId: worker._id }, { $set: { blockedRanges: [] } });

  const pendingWorkerAvailability = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send({
    ...slot09to11,
    workerId: pendingWorker._id.toString(),
  });
  await test('unapproved worker returns a specific 409 reason', () => {
    assert.equal(pendingWorkerAvailability.status, 409);
    assert.equal(pendingWorkerAvailability.body.errorCode, 'WORKER_NOT_APPROVED');
  });

  const unrelatedCategory = await createServiceCategory();
  const wrongCategoryAvailability = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send({
    ...slot09to11,
    serviceCategoryId: unrelatedCategory._id.toString(),
  });
  await test('worker cannot be quoted for an unrelated service category', () => {
    assert.equal(wrongCategoryAvailability.status, 400);
    assert.equal(wrongCategoryAvailability.body.errorCode, 'WORKER_SERVICE_MISMATCH');
  });

  const belowOneHourAvailability = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send({
    workerId: worker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 30 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'SCHEDULED',
  });
  await test('below 1-hour booking is rejected by availability validation', () => {
    assert.equal(belowOneHourAvailability.status, 400);
    assert.equal(belowOneHourAvailability.body.errorCode, 'MINIMUM_BOOKING_DURATION_NOT_MET');
  });

  const overlappingBookingRes = await request(app).post('/api/v1/bookings').set(authHeaderFor(otherCustomer)).send(payload);
  await test('overlapping booking returns an explicit 409 conflict reason', () => {
    assert.equal(overlappingBookingRes.status, 409);
    assert.equal(overlappingBookingRes.body.errorCode, 'BOOKING_CONFLICT');
  });
  // Adjacent booking right before `start` (08:00 UTC to 10:00 UTC = 13:30-15:30 IST, within 09:00-18:00 IST) should be allowed
  const adjStart = new Date(start.getTime() - 2 * 3600000);
  const adjEnd = new Date(start.getTime());
  const adjacentBookingRes = await request(app).post('/api/v1/bookings').set(authHeaderFor(otherCustomer)).send({
    ...payload,
    scheduledStart: adjStart.toISOString(),
    scheduledEnd: adjEnd.toISOString(),
  });
  await test('adjacent non-overlapping booking is allowed (HTTP 201)', () => assert.equal(adjacentBookingRes.status, 201));
  const adjacentBookingId = adjacentBookingRes.body.booking?.id;
  await test('cancelled booking frees slot for rebooking', async () => {
    const cancelRes = await request(app).post(`/api/v1/bookings/${adjacentBookingId}/cancel`).set(authHeaderFor(otherCustomer)).send({ reason: 'Testing slot release' });
    assert.equal(cancelRes.status, 200);
    const rebookRes = await request(app).post('/api/v1/bookings').set(authHeaderFor(otherCustomer)).send({
      ...payload,
      scheduledStart: adjStart.toISOString(),
      scheduledEnd: adjEnd.toISOString(),
    });
    assert.equal(rebookRes.status, 201);
  });
  await test('another customer cannot access booking',async()=>assert.equal((await request(app).get(`/api/v1/bookings/${bookingId}`).set(authHeaderFor(otherCustomer))).status,403));
  await test('another worker cannot access booking',async()=>assert.equal((await request(app).get(`/api/v1/bookings/${bookingId}`).set(authHeaderFor(otherWorker))).status,403));
  await test('assigned customer can access booking',async()=>assert.equal((await request(app).get(`/api/v1/bookings/${bookingId}`).set(authHeaderFor(customer))).status,200));
  await test('worker cannot accept unpaid booking',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/accept`).set(authHeaderFor(worker))).status,402));
  await Booking.findByIdAndUpdate(bookingId,{paymentStatus:'PAID',bookingStatus:'PAID',escrowStatus:'HELD'}); const snapshot=JSON.stringify((await Booking.findById(bookingId)).pricingSnapshot);
  const accepted=await request(app).post(`/api/v1/bookings/${bookingId}/accept`).set(authHeaderFor(worker));
  await test('worker accepts verified paid booking',()=>assert.equal(accepted.status,200));
  await test('worker acceptance automatically generates an OTP hash',async()=>{
    const generated = await Booking.findById(bookingId).select('+startOtpHash +startOtpExpiresAt');
    assert.ok(generated.startOtpHash);
    assert.ok(generated.startOtpExpiresAt);
  });
  await test('accept action is idempotent',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/accept`).set(authHeaderFor(worker))).status,200));
  await test('invalid completion transition rejected',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/confirm-completion`).set(authHeaderFor(customer))).status,409));
  await test('pricing snapshot remains unchanged',async()=>assert.equal(JSON.stringify((await Booking.findById(bookingId)).pricingSnapshot),snapshot));
  await test('cancellation ownership enforced',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/cancel`).set(authHeaderFor(otherCustomer)).send({reason:'Not owner'})).status,403));
  await test('worker can mark en route',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/en-route`).set(authHeaderFor(worker))).status,200));
  await test('active OTP cannot be regenerated after acceptance',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/start-otp/generate`).set(authHeaderFor(customer))).status,409));
  await Booking.findByIdAndUpdate(bookingId, {
    $set: {
      startOtpHash: secureOtpHash('123456'),
      startOtpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      startOtpAttempts: 0,
      startOtpLockedUntil: null,
      startOtpVerifiedAt: null,
      startOtpUsedAt: null,
    },
  });
  const otpVerifyRes = await request(app).post(`/api/v1/bookings/${bookingId}/start-otp/verify`).set(authHeaderFor(worker)).send({otp:'123456'});
  await test('assigned worker can verify the correct start OTP',async()=>assert.equal(otpVerifyRes.status,200));
  await test('worker can start service',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/start`).set(authHeaderFor(worker))).status,200));
  await test('worker requests completion',async()=>assert.equal((await request(app).post(`/api/v1/bookings/${bookingId}/request-completion`).set(authHeaderFor(worker)).send({notes:'Service completed'})).status,200));
  await test('protected transitions create audit logs',async()=>assert.ok(await AuditLog.countDocuments({resourceType:'Booking',resourceId:bookingId})>=4));

  const instantWorker = await createApprovedWorker({
    category,
    profile: { timezone: 'Pacific/Honolulu', hourlyRate: 10000 },
  });
  const dispatchTimezone = ['UTC', 'Asia/Kolkata', 'Pacific/Honolulu'].find((timezone) =>
    Number(new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date())) <= 20
  ) || 'UTC';
  const futureBase = new Date(Date.now() + 10 * 86400000);
  const futureDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(futureBase);
  const dispatchLocation = {
    latitude: 28.6139,
    longitude: 77.209,
    city: 'Dispatch Test City',
    state: 'Dispatch State',
    postalCode: '123456',
  };
  const dispatchWorkerProfile = {
    timezone: dispatchTimezone,
    location: { type: 'Point', coordinates: [dispatchLocation.longitude, dispatchLocation.latitude] },
    city: dispatchLocation.city,
    state: dispatchLocation.state,
    postalCode: dispatchLocation.postalCode,
    serviceRadiusKm: 10,
    workRadiusKm: 10,
  };
  await WorkerProfile.updateOne(
    { userId: instantWorker._id },
    { $set: { ...dispatchWorkerProfile, bufferMinutes: 0 } }
  );
  const createDispatchWorker = (bufferMinutes = 0) => createApprovedWorker({
    category,
    profile: { ...dispatchWorkerProfile, bufferMinutes },
  });
  const dispatchWorkers = {
    free: await createDispatchWorker(),
    overlapping: await createDispatchWorker(),
    outsideRange: await createDispatchWorker(),
    bufferConflict: await createDispatchWorker(30),
    cancelled: await createDispatchWorker(),
    rejected: await createDispatchWorker(),
    offline: await createDispatchWorker(),
  };
  await WorkerProfile.updateOne({ userId: dispatchWorkers.offline._id }, { $set: { isOnline: false } });
  const dispatchNow = new Date();
  const createDispatchBooking = (workerForBooking, status, startAt, endAt) => Booking.create({
    bookingNumber: `DISPATCH-${new mongoose.Types.ObjectId()}`,
    customerId: customer._id,
    workerId: workerForBooking._id,
    serviceCategoryId: category._id,
    serviceAddress: 'Dispatch test destination',
    scheduledStart: startAt,
    scheduledEnd: endAt,
    durationMinutes: Math.ceil((endAt.getTime() - startAt.getTime()) / 60000),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    baseAmount: 10000,
    platformFee: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 10000,
    commissionPercentage: 10,
    commissionAmount: 1000,
    workerEarning: 9000,
    bookingStatus: status,
    paymentStatus: 'PENDING',
  });
  await createDispatchBooking(
    dispatchWorkers.overlapping,
    'STARTED',
    dispatchNow,
    new Date(dispatchNow.getTime() + 2 * 60 * 60 * 1000)
  );
  await createDispatchBooking(
    dispatchWorkers.outsideRange,
    'STARTED',
    new Date(dispatchNow.getTime() - 4 * 60 * 60 * 1000),
    new Date(dispatchNow.getTime() - 2 * 60 * 60 * 1000)
  );
  await createDispatchBooking(
    dispatchWorkers.bufferConflict,
    'STARTED',
    new Date(dispatchNow.getTime() - 90 * 60 * 1000),
    new Date(dispatchNow.getTime() - 15 * 60 * 1000)
  );
  await createDispatchBooking(
    dispatchWorkers.cancelled,
    'CANCELLED',
    dispatchNow,
    new Date(dispatchNow.getTime() + 2 * 60 * 60 * 1000)
  );
  await createDispatchBooking(
    dispatchWorkers.rejected,
    'REJECTED',
    dispatchNow,
    new Date(dispatchNow.getTime() + 2 * 60 * 60 * 1000)
  );
  const instantWorkersResponse = await request(app)
    .get('/api/v1/workers/search')
    .query({
      bookingType: 'INSTANT',
      categoryId: category._id.toString(),
      latitude: dispatchLocation.latitude,
      longitude: dispatchLocation.longitude,
      city: dispatchLocation.city,
      state: dispatchLocation.state,
      postalCode: dispatchLocation.postalCode,
    });
  const instantWorkerIds = instantWorkersResponse.body.data?.map((item) => String(item.workerId)) || [];
  await test('instant worker search includes a worker with no active booking', () => {
    assert.equal(instantWorkersResponse.status, 200);
    assert.ok(instantWorkerIds.includes(String(dispatchWorkers.free._id)));
  });
  await test('instant worker search keeps a worker with an overlapping active booking visible and marked BUSY', () => {
    const overlappingEntry = instantWorkersResponse.body.data?.find(
      (item) => String(item.workerId) === String(dispatchWorkers.overlapping._id)
    );
    assert.ok(overlappingEntry);
    assert.equal(overlappingEntry.isBusy, true);
    assert.equal(overlappingEntry.availabilityStatus, 'BUSY');
  });
  await test('instant worker search keeps a worker whose active booking is outside the range', () => {
    assert.ok(instantWorkerIds.includes(String(dispatchWorkers.outsideRange._id)));
  });
  await test('instant worker search keeps a worker inside the configured buffer window visible and marked BUSY', () => {
    const bufferEntry = instantWorkersResponse.body.data?.find(
      (item) => String(item.workerId) === String(dispatchWorkers.bufferConflict._id)
    );
    assert.ok(bufferEntry);
    assert.equal(bufferEntry.isBusy, true);
    assert.equal(bufferEntry.availabilityStatus, 'BUSY');
  });
  await test('cancelled bookings do not block instant worker search', () => {
    assert.ok(instantWorkerIds.includes(String(dispatchWorkers.cancelled._id)));
  });
  await test('rejected bookings do not block instant worker search', () => {
    assert.ok(instantWorkerIds.includes(String(dispatchWorkers.rejected._id)));
  });
  await test('offline workers are not returned for instant worker search', () => {
    assert.equal(instantWorkerIds.includes(String(dispatchWorkers.offline._id)), false);
  });
  const outsideServiceAreaResponse = await request(app)
    .get('/api/v1/workers/search')
    .query({
      bookingType: 'INSTANT',
      categoryId: category._id.toString(),
      latitude: 0,
      longitude: 0,
      city: dispatchLocation.city,
      state: dispatchLocation.state,
      postalCode: dispatchLocation.postalCode,
    });
  await test('instant worker search enforces each worker service radius', () => {
    assert.equal(outsideServiceAreaResponse.status, 200);
    assert.equal(outsideServiceAreaResponse.body.data.length, 0);
  });

  const twoHourInstantWorker = dispatchWorkers.free;
  const twoHourStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  const twoHourEnd = new Date(twoHourStart.getTime() + 2 * 60 * 60 * 1000);
  const twoHourAvailability = await request(app)
    .post('/api/v1/bookings/availability/check')
    .set(authHeaderFor(customer))
    .send({
      workerId: twoHourInstantWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      scheduledStart: twoHourStart.toISOString(),
      scheduledEnd: twoHourEnd.toISOString(),
      pricingType: 'HOURLY',
      bookingType: 'INSTANT',
      serviceLocation: dispatchLocation,
    });
  const twoHourQuote = await request(app)
    .post('/api/v1/pricing/quote')
    .set(authHeaderFor(customer))
    .send({
      workerId: twoHourInstantWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      scheduledStart: twoHourStart.toISOString(),
      scheduledEnd: twoHourEnd.toISOString(),
      pricingType: 'HOURLY',
      bookingType: 'INSTANT',
      serviceLocation: dispatchLocation,
    });
  const twoHourBookingPayload = {
    workerId: twoHourInstantWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    serviceAddress: 'Two-hour instant booking test location',
    scheduledStart: twoHourQuote.body.scheduledStart,
    scheduledEnd: twoHourQuote.body.scheduledEnd,
    bookingType: 'INSTANT',
    pricingType: 'HOURLY',
    paymentMethod: 'CASH',
    quoteId: twoHourQuote.body.quoteId,
    addressSnapshot: {
      houseNumber: '1',
      street: 'Two-hour instant booking test location',
      city: dispatchLocation.city,
      state: dispatchLocation.state,
      pincode: dispatchLocation.postalCode,
      latitude: dispatchLocation.latitude,
      longitude: dispatchLocation.longitude,
      source: 'GPS',
    },
  };
  const twoHourBooking = await request(app)
    .post('/api/v1/bookings')
    .set(authHeaderFor(customer))
    .set('Idempotency-Key', `booking-two-hour-${twoHourQuote.body.quoteId}`)
    .send(twoHourBookingPayload);
  const twoHourBookingRecord = await Booking.findById(twoHourBooking.body.booking?.id);
  await test('two-hour Instant quote-to-confirm succeeds for selected free worker despite another busy worker', () => {
    assert.equal(twoHourAvailability.status, 200, JSON.stringify(twoHourAvailability.body));
    assert.equal(twoHourAvailability.body.durationMinutes, 120);
    assert.equal(twoHourQuote.status, 201, JSON.stringify(twoHourQuote.body));
    assert.equal(twoHourQuote.body.timezone, dispatchTimezone);
    assert.equal(twoHourBooking.status, 201, JSON.stringify(twoHourBooking.body));
    assert.equal(String(twoHourBookingRecord.workerId), twoHourInstantWorker._id.toString());
    assert.equal(twoHourBookingRecord.scheduledStart.toISOString(), twoHourQuote.body.scheduledStart);
    assert.equal(twoHourBookingRecord.scheduledEnd.toISOString(), twoHourQuote.body.scheduledEnd);
    assert.equal(twoHourBookingRecord.bookingDate, futureDateStr);
    assert.equal(twoHourBookingRecord.bookingTime, '10:00 AM');
    assert.equal(twoHourBookingRecord.timezone, dispatchTimezone);
    assert.equal(twoHourBookingRecord.bookingType, 'INSTANT');
    assert.equal(twoHourBookingRecord.totalAmount, twoHourQuote.body.breakdown.totalAmountPaise);
  });

  const newlyBusyWorker = await createDispatchWorker();
  const conflictQuoteStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  const conflictQuote = await request(app).post('/api/v1/pricing/quote').set(authHeaderFor(customer)).send({
    workerId: newlyBusyWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: conflictQuoteStart.toISOString(),
    scheduledEnd: new Date(conflictQuoteStart.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  await createDispatchBooking(
    newlyBusyWorker,
    'STARTED',
    new Date(conflictQuote.body.scheduledStart),
    new Date(conflictQuote.body.scheduledEnd)
  );
  const confirmationConflict = await request(app)
    .post('/api/v1/bookings')
    .set(authHeaderFor(customer))
    .set('Idempotency-Key', `booking-confirm-conflict-${conflictQuote.body.quoteId}`)
    .send({
      ...twoHourBookingPayload,
      workerId: newlyBusyWorker._id.toString(),
      scheduledStart: conflictQuote.body.scheduledStart,
      scheduledEnd: conflictQuote.body.scheduledEnd,
      quoteId: conflictQuote.body.quoteId,
    });
  await test('Instant confirmation returns the exact conflict reason for selected worker overlap', () => {
    assert.equal(conflictQuote.status, 201, JSON.stringify(conflictQuote.body));
    assert.equal(confirmationConflict.status, 409);
    assert.deepEqual(confirmationConflict.body, {
      success: false,
      statusCode: 409,
      errorCode: 'SLOT_UNAVAILABLE',
      message: 'This time slot is no longer available. Please choose another slot.',
    });
  });

  const pricingWorker = await createApprovedWorker({
    category,
    profile: { hourlyRate: 10000 },
  });
  for (const hours of [1, 2, 3, 4, 6]) {
    const quoteStart = new Date(Date.now() + 4 * 86400000);
    quoteStart.setUTCHours(3, 30, 0, 0);
    const quoteEnd = new Date(quoteStart.getTime() + hours * 3600000);
    const priceQuoteRes = await request(app).post('/api/v1/pricing/quote').set(authHeaderFor(customer)).send({
      workerId: pricingWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      scheduledStart: quoteStart.toISOString(),
      scheduledEnd: quoteEnd.toISOString(),
      pricingType: 'HOURLY',
      bookingType: 'SCHEDULED',
    });
    await test(`server price for ${hours} hour(s) uses the profile's hourly rate in paise`, async () => {
      assert.equal(priceQuoteRes.status, 201, JSON.stringify(priceQuoteRes.body));
      const quote = await PriceQuote.findById(priceQuoteRes.body.quoteId);
      const expectedBasePaise = 10000 * hours;
      const expectedTaxPaise = Math.round((expectedBasePaise + 5000) * 0.18);
      assert.equal(quote.durationMinutes, hours * 60);
      assert.equal(quote.pricingSnapshot.durationMinutes, hours * 60);
      assert.equal(quote.pricingSnapshot.hourlyRatePaise, 10000);
      assert.equal(quote.pricingSnapshot.rawServiceAmountPaise, expectedBasePaise);
      assert.equal(priceQuoteRes.body.breakdown.baseAmountPaise, expectedBasePaise);
      assert.equal(priceQuoteRes.body.breakdown.totalAmountPaise, expectedBasePaise + 5000 + expectedTaxPaise);
    });
  }

  const instantRequestStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  const instantQuoteRes = await request(app).post('/api/v1/pricing/quote').set(authHeaderFor(customer)).send({
    workerId: instantWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: instantRequestStart.toISOString(),
    scheduledEnd: new Date(instantRequestStart.getTime() + 60 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  const instantPriceQuote = await PriceQuote.findById(instantQuoteRes.body.quoteId);
  await test('one-hour instant quote ignores the category two-hour estimate', () => {
    assert.equal(instantQuoteRes.status, 201, JSON.stringify(instantQuoteRes.body));
    assert.ok(Math.abs(new Date(instantQuoteRes.body.scheduledStart).getTime() - instantRequestStart.getTime()) < 5000);
    assert.equal(instantQuoteRes.body.durationMinutes, 60);
    assert.equal(instantPriceQuote.durationMinutes, 60);
    assert.equal(instantPriceQuote.pricingSnapshot.durationMinutes, 60);
    assert.equal(instantPriceQuote.pricingSnapshot.rawServiceAmountPaise, 10000);
    assert.ok(Number.isSafeInteger(instantQuoteRes.body.breakdown.totalAmountPaise));
  });

  const instantBookingPayload = {
    workerId: instantWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    serviceAddress: '123 Instant Booking Test Street',
    scheduledStart: instantQuoteRes.body.scheduledStart,
    scheduledEnd: instantQuoteRes.body.scheduledEnd,
    bookingType: 'INSTANT',
    pricingType: 'HOURLY',
    paymentMethod: 'CASH',
    quoteId: instantQuoteRes.body.quoteId,
    addressSnapshot: {
      houseNumber: '1',
      street: 'Instant Booking Test Street',
      city: dispatchLocation.city,
      state: dispatchLocation.state,
      pincode: dispatchLocation.postalCode,
      latitude: dispatchLocation.latitude,
      longitude: dispatchLocation.longitude,
      source: 'GPS',
    },
  };
  const instantIdempotencyKey = `booking-instant-${instantQuoteRes.body.quoteId}`;
  const instantBookingRes = await request(app)
    .post('/api/v1/bookings')
    .set(authHeaderFor(customer))
    .set('Idempotency-Key', instantIdempotencyKey)
    .send(instantBookingPayload);
  const instantBookingId = instantBookingRes.body.booking?.id;
  const instantBookingRecord = await Booking.findById(instantBookingId);
  await test('instant cash booking succeeds with the quote total and remains unpaid', () => {
    assert.equal(instantBookingRes.status, 201, JSON.stringify(instantBookingRes.body));
    assert.equal(instantBookingRes.body.booking.bookingType, 'INSTANT');
    assert.equal(instantBookingRes.body.booking.paymentMethod, 'CASH');
    assert.equal(instantBookingRes.body.booking.paymentMethodSelected, true);
    assert.equal(instantBookingRes.body.booking.bookingStatus, 'REQUESTED');
    assert.equal(instantBookingRes.body.booking.paymentStatus, 'PENDING');
    assert.equal(instantBookingRes.body.booking.durationMinutes, 60);
    assert.equal(instantBookingRes.body.booking.pricingSnapshot.durationMinutes, 60);
    assert.equal(instantBookingRecord.durationMinutes, 60);
    assert.equal(instantBookingRecord.pricingSnapshot.durationMinutes, 60);
    assert.equal(instantBookingRecord.pricingSnapshot.rawServiceAmountPaise, 10000);
    assert.equal(instantBookingRes.body.booking.totalAmount, instantQuoteRes.body.breakdown.totalAmountPaise);
  });
  const onlineWorker = await createApprovedWorker({ category });
  const onlineStart = new Date(Date.now() + 2 * 86400000);
  onlineStart.setUTCHours(3, 30, 0, 0);
  const onlineQuote = await request(app).post('/api/v1/pricing/quote').set(authHeaderFor(customer)).send({
    workerId: onlineWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: onlineStart.toISOString(),
    scheduledEnd: new Date(onlineStart.getTime() + 3600000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'SCHEDULED',
  });
  const onlineBooking = await request(app).post('/api/v1/bookings').set(authHeaderFor(customer))
    .set('Idempotency-Key', `booking-online-${onlineQuote.body.quoteId}`)
    .send({
      workerId: onlineWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      serviceAddress: '123 Online Booking Test Street',
      scheduledStart: onlineQuote.body.scheduledStart,
      scheduledEnd: onlineQuote.body.scheduledEnd,
      bookingType: 'SCHEDULED',
      pricingType: 'HOURLY',
      quoteId: onlineQuote.body.quoteId,
    });
  await test('online booking stays unpaid until Razorpay verification', () => {
    assert.equal(onlineBooking.status, 201, JSON.stringify(onlineBooking.body));
    assert.equal(onlineBooking.body.booking.paymentMethod, 'ONLINE');
    assert.equal(onlineBooking.body.booking.paymentMethodSelected, false);
    assert.equal(onlineBooking.body.booking.bookingStatus, 'PAYMENT_PENDING');
    assert.equal(onlineBooking.body.booking.paymentStatus, 'PENDING');
  });
  const unauthenticatedPaymentMethodChange = await request(app)
    .patch(`/api/v1/bookings/${onlineBooking.body.booking.id}/payment-method`)
    .send({ paymentMethod: 'CASH' });
  await test('payment-method route requires customer authentication', () => {
    assert.equal(unauthenticatedPaymentMethodChange.status, 401);
  });
  const otherCustomerPaymentMethodChange = await request(app)
    .patch(`/api/v1/bookings/${onlineBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(otherCustomer))
    .send({ paymentMethod: 'CASH' });
  await test('payment-method route enforces booking ownership', () => {
    assert.equal(otherCustomerPaymentMethodChange.status, 403);
    assert.equal(otherCustomerPaymentMethodChange.body.errorCode, 'BOOKING_OWNERSHIP_ERROR');
  });
  const methodChangeToCash = await request(app).patch(`/api/v1/bookings/${onlineBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'CASH' });
  await test('mounted PATCH /api/v1/bookings/:bookingId/payment-method accepts an authorized Cash choice', () => {
    assert.equal(methodChangeToCash.status, 200, JSON.stringify(methodChangeToCash.body));
    assert.equal(methodChangeToCash.body.booking.paymentMethod, 'CASH');
    assert.equal(methodChangeToCash.body.booking.paymentMethodSelected, true);
    assert.equal(methodChangeToCash.body.booking.bookingStatus, 'REQUESTED');
    assert.equal(methodChangeToCash.body.booking.paymentStatus, 'PENDING');
  });
  const repeatedCashSelection = await request(app).patch(`/api/v1/bookings/${onlineBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'CASH' });
  await test('repeated selection of the same payment method is idempotent', () => {
    assert.equal(repeatedCashSelection.status, 200, JSON.stringify(repeatedCashSelection.body));
    assert.equal(repeatedCashSelection.body.booking.paymentMethod, 'CASH');
  });
  const methodChangeBackOnline = await request(app).patch(`/api/v1/bookings/${onlineBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'ONLINE' });
  await test('customer cannot change the payment method after selecting cash', () => {
    assert.equal(methodChangeBackOnline.status, 409);
    assert.equal(methodChangeBackOnline.body.errorCode, 'PAYMENT_METHOD_ALREADY_SELECTED');
  });

  const onlineChoiceWorker = await createApprovedWorker({ category });
  const onlineChoiceStart = new Date(Date.now() + 3 * 86400000);
  onlineChoiceStart.setUTCHours(3, 30, 0, 0);
  const onlineChoiceQuote = await request(app).post('/api/v1/pricing/quote').set(authHeaderFor(customer)).send({
    workerId: onlineChoiceWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: onlineChoiceStart.toISOString(),
    scheduledEnd: new Date(onlineChoiceStart.getTime() + 3600000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'SCHEDULED',
  });
  const onlineChoiceBooking = await request(app).post('/api/v1/bookings').set(authHeaderFor(customer))
    .set('Idempotency-Key', `booking-online-choice-${onlineChoiceQuote.body.quoteId}`)
    .send({
      workerId: onlineChoiceWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      serviceAddress: '123 Online Choice Test Street',
      scheduledStart: onlineChoiceQuote.body.scheduledStart,
      scheduledEnd: onlineChoiceQuote.body.scheduledEnd,
      bookingType: 'SCHEDULED',
      pricingType: 'HOURLY',
      quoteId: onlineChoiceQuote.body.quoteId,
    });
  const methodChangeToOnline = await request(app).patch(`/api/v1/bookings/${onlineChoiceBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'ONLINE' });
  await test('customer can confirm online payment once before checkout', () => {
    assert.equal(methodChangeToOnline.status, 200, JSON.stringify(methodChangeToOnline.body));
    assert.equal(methodChangeToOnline.body.booking.paymentMethod, 'ONLINE');
    assert.equal(methodChangeToOnline.body.booking.paymentMethodSelected, true);
    assert.equal(methodChangeToOnline.body.booking.bookingStatus, 'PAYMENT_PENDING');
    assert.equal(methodChangeToOnline.body.booking.paymentStatus, 'PENDING');
  });
  const repeatedOnlineSelection = await request(app).patch(`/api/v1/bookings/${onlineChoiceBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'ONLINE' });
  await test('repeated online selection is idempotent', () => {
    assert.equal(repeatedOnlineSelection.status, 200, JSON.stringify(repeatedOnlineSelection.body));
    assert.equal(repeatedOnlineSelection.body.booking.paymentMethod, 'ONLINE');
  });
  setRazorpayInstance({
    orders: {
      create: async (params) => ({
        id: 'order_booking_test',
        amount: params.amount,
        currency: params.currency,
        status: 'created',
      }),
    },
  });
  const startedOnlineOrder = await request(app).post('/api/v1/payments/orders')
    .set(authHeaderFor(customer))
    .set('Idempotency-Key', `online-order-${onlineChoiceBooking.body.booking.id}`)
    .send({ bookingId: onlineChoiceBooking.body.booking.id });
  assert.equal(startedOnlineOrder.status, 201, JSON.stringify(startedOnlineOrder.body));
  const methodChangeAfterOrder = await request(app).patch(`/api/v1/bookings/${onlineChoiceBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'CASH' });
  await test('selected online method cannot change after Razorpay order creation', () => {
    assert.equal(methodChangeAfterOrder.status, 409);
    assert.equal(methodChangeAfterOrder.body.errorCode, 'PAYMENT_METHOD_ALREADY_SELECTED');
  });
  const invalidMethodChange = await request(app).patch(`/api/v1/bookings/${onlineChoiceBooking.body.booking.id}/payment-method`)
    .set(authHeaderFor(customer))
    .send({ paymentMethod: 'BITCOIN' });
  await test('payment method update rejects unknown methods', () => {
    assert.equal(invalidMethodChange.status, 400);
    assert.equal(invalidMethodChange.body.errorCode, 'INVALID_PAYMENT_METHOD');
  });
  await test('instant booking retry with the same idempotency key does not create another booking', async () => {
    const duplicate = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .set('Idempotency-Key', instantIdempotencyKey)
      .send(instantBookingPayload);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.booking.id, instantBookingId);
    assert.equal(await Booking.countDocuments({ customerId: customer._id, idempotencyKey: (await Booking.findById(instantBookingId).select('+idempotencyKey')).idempotencyKey }), 1);
  });
  const instantConflictRes = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send({
    workerId: instantWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: instantBookingRecord.scheduledStart.toISOString(),
    scheduledEnd: instantBookingRecord.scheduledEnd.toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  await test('instant availability reports HTTP 409 SLOT_UNAVAILABLE for an overlapping pending booking', () => {
    assert.equal(instantConflictRes.status, 409);
    assert.equal(instantConflictRes.body.errorCode, 'SLOT_UNAVAILABLE');
  });
  await WorkerProfile.findOneAndUpdate({ userId: instantWorker._id }, { isOnline: false });
  const offlineInstant = await request(app).post('/api/v1/bookings/availability/check').set(authHeaderFor(customer)).send({
    workerId: instantWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone).toISOString(),
    scheduledEnd: dateTimeInTimezone(futureDateStr, 11, 0, dispatchTimezone).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  await test('offline worker returns a specific instant-booking conflict', () => {
    assert.equal(offlineInstant.status, 409);
    assert.equal(offlineInstant.body.errorCode, 'WORKER_OFFLINE');
  });
  await WorkerProfile.findOneAndUpdate({ userId: instantWorker._id }, { isOnline: true });
  const concurrentWorker = await createApprovedWorker({
    category,
    profile: { ...dispatchWorkerProfile, bufferMinutes: 0 },
  });
  const concurrentCustomers = [await createCustomer(), await createCustomer()];
  const concurrentInstantStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  const concurrentInstantEnd = new Date(concurrentInstantStart.getTime() + 2 * 60 * 60 * 1000);
  const concurrentQuotes = await Promise.all(concurrentCustomers.map(async (concurrentCustomer) =>
    request(app).post('/api/v1/pricing/quote').set(authHeaderFor(concurrentCustomer)).send({
      workerId: concurrentWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      scheduledStart: concurrentInstantStart.toISOString(),
      scheduledEnd: concurrentInstantEnd.toISOString(),
      pricingType: 'HOURLY',
      bookingType: 'INSTANT',
      serviceLocation: dispatchLocation,
    })
  ));
  const concurrentBookingResponses = await Promise.all(concurrentCustomers.map((concurrentCustomer, index) => {
    const quote = concurrentQuotes[index].body;
    return request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(concurrentCustomer))
      .set('Idempotency-Key', `concurrent-instant-${quote.quoteId}`)
      .send({
        workerId: concurrentWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        scheduledStart: quote.scheduledStart,
        scheduledEnd: quote.scheduledEnd,
        bookingType: 'INSTANT',
        pricingType: 'HOURLY',
        paymentMethod: 'CASH',
        quoteId: quote.quoteId,
        addressSnapshot: {
          houseNumber: '1',
          street: 'Concurrent Booking Test Street',
          city: dispatchLocation.city,
          state: dispatchLocation.state,
          pincode: dispatchLocation.postalCode,
          latitude: dispatchLocation.latitude,
          longitude: dispatchLocation.longitude,
          source: 'GPS',
        },
      });
  }));
  await test('concurrent instant booking requests cannot overlap for one worker', async () => {
    assert.deepEqual(concurrentQuotes.map((quote) => quote.status), [201, 201]);
    assert.deepEqual(concurrentBookingResponses.map((response) => response.status).sort(), [201, 409]);
    assert.equal(
      await Booking.countDocuments({
        workerId: concurrentWorker._id,
        bookingStatus: { $nin: ['CANCELLED', 'REJECTED'] },
      }),
      1
    );
    assert.ok(
      concurrentBookingResponses.some((response) =>
        response.status === 409 && response.body.errorCode === 'SLOT_UNAVAILABLE'
      )
    );
  });
  await test('cash booking cannot create a Razorpay order', async () => {
    const before = await PaymentOrder.countDocuments({ bookingId: instantBookingId });
    const cashOrder = await request(app).post('/api/v1/payments/orders')
      .set(authHeaderFor(customer))
      .set('Idempotency-Key', `cash-payment-${instantBookingId}`)
      .send({ bookingId: instantBookingId });
    assert.equal(cashOrder.status, 409);
    assert.equal(cashOrder.body.errorCode, 'BOOKING_NOT_PAYMENT_PENDING');
    assert.equal(await PaymentOrder.countDocuments({ bookingId: instantBookingId }), before);
  });
  await test('only assigned worker can record collected cash after completion is requested', async () => {
    const unauthorized = await request(app).post(`/api/v1/bookings/${instantBookingId}/cash-payment/collect`).set(authHeaderFor(otherWorker));
    assert.equal(unauthorized.status, 403);
    assert.equal((await Booking.findById(instantBookingId)).paymentStatus, 'PENDING');
    assert.equal((await request(app).post(`/api/v1/bookings/${instantBookingId}/accept`).set(authHeaderFor(instantWorker))).status, 200);
    assert.equal((await request(app).post(`/api/v1/bookings/${instantBookingId}/en-route`).set(authHeaderFor(instantWorker))).status, 200);
    await Booking.findByIdAndUpdate(instantBookingId, {
      $set: {
        startOtpHash: secureOtpHash('654321'),
        startOtpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
        startOtpAttempts: 0,
        startOtpLockedUntil: null,
        startOtpVerifiedAt: null,
        startOtpUsedAt: null,
      },
    });
    const instantOtpVerify = await request(app).post(`/api/v1/bookings/${instantBookingId}/start-otp/verify`).set(authHeaderFor(instantWorker)).send({ otp: '654321' });
    assert.equal(instantOtpVerify.status, 200, JSON.stringify(instantOtpVerify.body));
    assert.equal((await request(app).post(`/api/v1/bookings/${instantBookingId}/start`).set(authHeaderFor(instantWorker))).status, 200);
    assert.equal((await request(app).post(`/api/v1/bookings/${instantBookingId}/request-completion`).set(authHeaderFor(instantWorker))).status, 200);
    assert.equal((await Booking.findById(instantBookingId)).paymentStatus, 'PENDING');
    const onlineChoice = await request(app).post(`/api/v1/bookings/${instantBookingId}/payment/online`).set(authHeaderFor(instantWorker));
    assert.equal(onlineChoice.status, 200);
    assert.equal(onlineChoice.body.booking.paymentMethod, 'ONLINE');
    assert.equal(onlineChoice.body.booking.paymentStatus, 'PENDING');
    const duplicateOnlineChoice = await request(app).post(`/api/v1/bookings/${instantBookingId}/payment/online`).set(authHeaderFor(instantWorker));
    assert.equal(duplicateOnlineChoice.status, 200);
    assert.equal(duplicateOnlineChoice.body.alreadySelected, true);
    await Booking.updateOne({ _id: instantBookingId }, { $set: { paymentMethod: 'CASH', paymentMethodSelected: true } });
    const prematureCollect = await request(app).post(`/api/v1/bookings/${instantBookingId}/cash-payment/collect`).set(authHeaderFor(instantWorker));
    assert.equal(prematureCollect.status, 409, JSON.stringify(prematureCollect.body));
    assert.equal(prematureCollect.body.errorCode, 'CUSTOMER_CASH_CONFIRMATION_REQUIRED');
    const collected = await request(app).post(`/api/v1/bookings/${instantBookingId}/cash-payment/confirm`).set(authHeaderFor(customer));
    assert.equal(collected.status, 200, JSON.stringify(collected.body));
    assert.equal(collected.body.booking.paymentStatus, 'PAID');
    assert.equal((await request(app).post(`/api/v1/bookings/${instantBookingId}/cash-payment/confirm`).set(authHeaderFor(customer))).status, 200);
    const completed = await request(app).post(`/api/v1/bookings/${instantBookingId}/confirm-completion`).set(authHeaderFor(customer));
    assert.equal(completed.status, 200);
    assert.equal(completed.body.booking.bookingStatus, 'COMPLETED');
  });

  await test('admin booking details include payment records and status history without payment secrets', async () => {
    const booking = await Booking.findById(bookingId);
    const paymentOrder = await PaymentOrder.create({
      bookingId,
      customerId: customer._id,
      amountPaise: booking.totalAmount,
      currency: booking.currency,
      bookingAmountSnapshot: { customerTotalPaise: booking.totalAmount },
      idempotencyKey: `admin-details-order-${bookingId}`,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await PaymentTransaction.create({
      bookingId,
      paymentOrderId: paymentOrder._id,
      customerId: customer._id,
      amountPaise: booking.totalAmount,
      currency: booking.currency,
      method: 'upi',
      status: 'VERIFIED',
      providerSignatureHash: 'must-not-be-returned',
      idempotencyKey: `admin-details-transaction-${bookingId}`,
    });

    const res = await request(app).get(`/api/v1/bookings/admin/${bookingId}`).set(authHeaderFor(admin));
    assert.equal(res.status, 200);
    assert.equal(res.body.paymentOrders[0].orderNumber, paymentOrder.orderNumber);
    assert.equal(res.body.paymentTransactions[0].method, 'upi');
    assert.ok(res.body.statusHistory.some((entry) => entry.toStatus === 'CONFIRMED'));
    assert.equal(JSON.stringify(res.body).includes('must-not-be-returned'), false);
  });
  await test('booking DTO masks email and phone',async()=>{const res=await request(app).get(`/api/v1/bookings/${bookingId}`).set(authHeaderFor(customer));const text=JSON.stringify(res.body);assert.ok(!text.includes(customer.email)&&!text.includes(customer.phone)&&!text.includes(worker.email));});

  // Hourly slot generation, LOT reservation, multi-range, disabled day, buffer conflicts, and concurrent slot booking
  const slotWorker = await createApprovedWorker({ category });
  const [fY, fM, fD] = futureDateStr.split('-').map(Number);
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const targetWeekday = weekdayMap[new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date(Date.UTC(fY, fM - 1, fD, 6, 30)))];

  await test('Hourly slot generation from 08:00-20:00 and incomplete range omission', async () => {
    await WorkerProfile.findOneAndUpdate(
      { userId: slotWorker._id },
      {
        $set: {
          timezone: 'Asia/Kolkata',
          bufferMinutes: 30,
          availability: Array.from({ length: 7 }, (_, d) => ({
            day: d,
            start: '08:00',
            end: '20:00',
            isWorking: true,
          })),
        },
      }
    );

    const res = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
      serviceCategoryId: category._id.toString(),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.slots.length, 12);
    assert.deepEqual(
      res.body.slots.map((s) => s.label),
      [
        '08:00 AM – 09:00 AM','09:00 AM – 10:00 AM','10:00 AM – 11:00 AM','11:00 AM – 12:00 PM',
        '12:00 PM – 01:00 PM','01:00 PM – 02:00 PM','02:00 PM – 03:00 PM','03:00 PM – 04:00 PM',
        '04:00 PM – 05:00 PM','05:00 PM – 06:00 PM','06:00 PM – 07:00 PM','07:00 PM – 08:00 PM',
      ]
    );

    // Exact generated slots remain hourly within the configured range.
    await WorkerProfile.findOneAndUpdate(
      { userId: slotWorker._id },
      { $set: { 'availability.$[el].start': '08:00', 'availability.$[el].end': '10:30' } },
      { arrayFilters: [{ 'el.day': targetWeekday }] }
    );
    const shortRes = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
    });
    assert.equal(shortRes.status, 200);
    assert.equal(shortRes.body.slots.length, 2);
    assert.deepEqual(shortRes.body.slots.map((s) => s.label), ['08:00 AM – 09:00 AM', '09:00 AM – 10:00 AM']);
  });

  await test('multiple working-hour ranges in one day generate separate hourly slots', async () => {
    const multiAvail = Array.from({ length: 7 }, (_, d) =>
      d === targetWeekday
        ? {
            day: d,
            start: '08:00',
            end: '20:00',
            isWorking: true,
            ranges: [
              { start: '08:00', end: '11:00' },
              { start: '14:00', end: '20:00' },
            ],
          }
        : { day: d, start: '09:00', end: '18:00', isWorking: true }
    );
    await WorkerProfile.collection.updateOne(
      { userId: slotWorker._id },
      { $set: { availability: multiAvail } }
    );

    const res = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.slots.map((s) => s.label),
      [
        '08:00 AM – 09:00 AM','09:00 AM – 10:00 AM','10:00 AM – 11:00 AM',
        '02:00 PM – 03:00 PM','03:00 PM – 04:00 PM','04:00 PM – 05:00 PM',
        '05:00 PM – 06:00 PM','06:00 PM – 07:00 PM','07:00 PM – 08:00 PM',
      ]
    );
  });

  await test('disabled working day returns empty slots', async () => {
    const disabledAvail = Array.from({ length: 7 }, (_, d) => ({
      day: d,
      start: '08:00',
      end: '20:00',
      isWorking: d !== targetWeekday,
    }));
    await WorkerProfile.findOneAndUpdate(
      { userId: slotWorker._id },
      { $set: { availability: disabledAvail } }
    );

    const res = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.slots.length, 0);
    assert.equal(res.body.unavailableReason, 'WORKER_NOT_WORKING_TODAY');
  });

  await test('booked slots and buffer conflicts are excluded and concurrent bookings conflict cleanly', async () => {
    const fullDayAvail = Array.from({ length: 7 }, (_, d) => ({
      day: d,
      start: '08:00',
      end: '20:00',
      isWorking: true,
    }));
    await WorkerProfile.findOneAndUpdate(
      { userId: slotWorker._id },
      { $set: { availability: fullDayAvail, bufferMinutes: 30 } }
    );

    const slotsRes1 = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
      serviceCategoryId: category._id.toString(),
      lotDurationHours: 3,
      slotDurationHours: 1,
    });
    assert.equal(slotsRes1.status, 200);
    const slot0 = slotsRes1.body.slots[0]; // 08:00 AM - 09:00 AM
    const slot1 = slotsRes1.body.slots[1]; // 09:00 AM - 10:00 AM
    const slot2 = slotsRes1.body.slots[2]; // 10:00 AM - 11:00 AM
    assert.equal(slot0.durationHours, 1);
    assert.equal(slot0.lotDurationHours, 3);
    assert.equal(new Date(slot0.lotEndIso).getTime() - new Date(slot0.startIso).getTime(), 180 * 60 * 1000);

    // Book slot0 -> should succeed
    const bookSlot0 = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .send({
        workerId: slotWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        serviceAddress: '123 Slot Test Avenue',
        scheduledStart: slot0.startIso,
        scheduledEnd: slot0.lotEndIso,
        pricingType: 'HOURLY',
        bookingType: 'SCHEDULED',
      });
    assert.equal(bookSlot0.status, 201);

    // Refresh slots: booked LOT and overlapping buffer slots must be unavailable.
    const slotsRes2 = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: slotWorker._id.toString(),
      date: futureDateStr,
      serviceCategoryId: category._id.toString(),
      lotDurationHours: 3,
      slotDurationHours: 1,
    });
    assert.equal(slotsRes2.status, 200);
    assert.equal(slotsRes2.body.slots[0].available, false);
    assert.equal(slotsRes2.body.slots[1].available, false);
    const laterAvailableSlot = slotsRes2.body.slots.find((slot) =>
        slot.available &&
        new Date(slot.startIso).getTime() >= new Date(slot0.lotEndIso).getTime() + 30 * 60 * 1000
    );
    assert.ok(laterAvailableSlot);

    // Concurrent booking attempts by two customers for slot2: 1 succeeds (201), 1 conflicts (409)
    const concurrentPayloads = [
      request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer))
        .send({
          workerId: slotWorker._id.toString(),
          serviceCategoryId: category._id.toString(),
          serviceAddress: '124 Slot Test Avenue',
          scheduledStart: laterAvailableSlot.startIso,
          scheduledEnd: laterAvailableSlot.lotEndIso,
          pricingType: 'HOURLY',
          bookingType: 'SCHEDULED',
        }),
      request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(otherCustomer))
        .send({
          workerId: slotWorker._id.toString(),
          serviceCategoryId: category._id.toString(),
          serviceAddress: '125 Slot Test Avenue',
          scheduledStart: laterAvailableSlot.startIso,
          scheduledEnd: laterAvailableSlot.lotEndIso,
          pricingType: 'HOURLY',
          bookingType: 'SCHEDULED',
        }),
    ];
    const concurrentResults = await Promise.all(concurrentPayloads);
    const statuses = concurrentResults.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409]);

    // Mobile 3-hour slot generator respects worker hours & multiple ranges in Asia/Kolkata
    const mobileSlots = buildThreeHourSlotsFromWorker(
      {
        availability: [
          {
            day: targetWeekday,
            start: '08:00',
            end: '20:00',
            isWorking: true,
          },
        ],
      },
      futureDateStr,
      1
    );
    assert.deepEqual(
      mobileSlots.map((s) => s.label),
      [
        '08:00 AM – 09:00 AM',
        '09:00 AM – 10:00 AM',
        '10:00 AM – 11:00 AM',
        '11:00 AM – 12:00 PM',
        '12:00 PM – 01:00 PM',
        '01:00 PM – 02:00 PM',
        '02:00 PM – 03:00 PM',
        '03:00 PM – 04:00 PM',
        '04:00 PM – 05:00 PM',
        '05:00 PM – 06:00 PM',
        '06:00 PM – 07:00 PM',
        '07:00 PM – 08:00 PM',
      ]
    );
    const parsedFromErr = parseWorkingHoursMessage('Outside working hours. Worker operates between 08:00 and 20:00.', futureDateStr);
    assert.deepEqual(parsedFromErr, [{ day: targetWeekday, start: '08:00', end: '20:00', isWorking: true }]);
  });

  const todayDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: dispatchTimezone }).format(new Date());
  const todaySlotWorker = await createApprovedWorker({
    category,
    profile: {
      ...dispatchWorkerProfile,
      bufferMinutes: 0,
      availability: Array.from({ length: 7 }, (_, day) => ({
        day,
        start: '08:00',
        end: '18:00',
        isWorking: true,
      })),
    },
  });
  const todayBusyStart = dateTimeInTimezone(todayDateStr, 12, 0, dispatchTimezone);
  const todayBusyBooking = await Booking.create({
    bookingNumber: `TODAY-SLOT-${new mongoose.Types.ObjectId()}`,
    customerId: customer._id,
    workerId: todaySlotWorker._id,
    serviceCategoryId: category._id,
    serviceAddress: 'Today slot test address',
    scheduledStart: todayBusyStart,
    scheduledEnd: new Date(todayBusyStart.getTime() + 60 * 60 * 1000),
    bookingDate: todayDateStr,
    bookingTime: '12:00 PM',
    timezone: dispatchTimezone,
    durationMinutes: 60,
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    baseAmount: 10000,
    platformFee: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 10000,
    commissionPercentage: 10,
    commissionAmount: 1000,
    workerEarning: 9000,
    bookingStatus: 'STARTED',
    paymentStatus: 'PAID',
  });
  const todaySlots = await AvailabilityService.getDailyBookingSlots({
    workerId: todaySlotWorker._id.toString(),
    date: todayDateStr,
    serviceCategoryId: category._id.toString(),
    slotDurationHours: 1,
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
    now: dateTimeInTimezone(todayDateStr, 9, 30, dispatchTimezone),
  });
  await test('today Instant slots mark past, busy, and available time windows distinctly', () => {
    const pastSlot = todaySlots.slots.find((slot) => slot.time === '08:00 AM');
    const busySlot = todaySlots.slots.find((slot) => slot.time === '12:00 PM');
    const freeSlot = todaySlots.slots.find((slot) => slot.time === '01:00 PM');
    assert.equal(todaySlots.date, todayDateStr);
    assert.equal(todaySlots.timezone, dispatchTimezone);
    assert.equal(pastSlot.status, 'UNAVAILABLE');
    assert.equal(pastSlot.isPast, true);
    assert.equal(busySlot.status, 'BUSY');
    assert.equal(busySlot.available, false);
    assert.equal(freeSlot.status, 'AVAILABLE');
    assert.equal(freeSlot.available, true);
  });

  await Booking.updateOne(
    { _id: todayBusyBooking._id },
    { $set: { bookingStatus: 'COMPLETION_REQUESTED' } }
  );
  const slotsAfterCompletionRequest = await AvailabilityService.getDailyBookingSlots({
    workerId: todaySlotWorker._id.toString(),
    date: todayDateStr,
    serviceCategoryId: category._id.toString(),
    slotDurationHours: 1,
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
    now: dateTimeInTimezone(todayDateStr, 9, 30, dispatchTimezone),
  });
  await test('completion-requested bookings do not block today slots', () => {
    assert.equal(slotsAfterCompletionRequest.slots.find((slot) => slot.time === '12:00 PM').status, 'AVAILABLE');
  });

  const yesterdayDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: dispatchTimezone }).format(
    new Date(Date.now() - 24 * 60 * 60 * 1000)
  );
  const pastInstantStart = dateTimeInTimezone(yesterdayDateStr, 10, 0, dispatchTimezone);
  const pastInstantCheck = await request(app).post('/api/v1/bookings/availability/check').send({
    workerId: todaySlotWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: pastInstantStart.toISOString(),
    scheduledEnd: new Date(pastInstantStart.getTime() + 60 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  await test('backend rejects past Instant slots', () => {
    assert.equal(pastInstantCheck.status, 409);
    assert.equal(pastInstantCheck.body.errorCode, 'INSTANT_BOOKING_WINDOW_EXPIRED');
  });

  const outsideServiceLocation = {
    latitude: 0,
    longitude: 0,
    city: dispatchLocation.city,
    state: dispatchLocation.state,
    postalCode: dispatchLocation.postalCode,
  };
  const outsideAreaSlots = await request(app).get('/api/v1/bookings/availability/slots').query({
    workerId: todaySlotWorker._id.toString(),
    date: todayDateStr,
    slotDurationHours: 1,
    bookingType: 'INSTANT',
    latitude: outsideServiceLocation.latitude,
    longitude: outsideServiceLocation.longitude,
    city: outsideServiceLocation.city,
    state: outsideServiceLocation.state,
    postalCode: outsideServiceLocation.postalCode,
  });
  await test('service-area eligibility is separate and all out-of-area Instant slots are unavailable', () => {
    assert.equal(outsideAreaSlots.status, 200);
    assert.equal(outsideAreaSlots.body.unavailableReason, 'WORKER_OUT_OF_SERVICE_AREA');
    assert.ok(outsideAreaSlots.body.slots.length > 0);
    assert.ok(outsideAreaSlots.body.slots.every((slot) => slot.status === 'UNAVAILABLE'));
  });
  const outOfAreaCheckStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  const outOfAreaCheck = await request(app).post('/api/v1/bookings/availability/check').send({
    workerId: todaySlotWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: outOfAreaCheckStart.toISOString(),
    scheduledEnd: new Date(outOfAreaCheckStart.getTime() + 60 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: outsideServiceLocation,
  });
  await test('Instant availability preserves WORKER_OUT_OF_SERVICE_AREA rejection', () => {
    assert.equal(outOfAreaCheck.status, 409);
    assert.equal(outOfAreaCheck.body.errorCode, 'WORKER_OUT_OF_SERVICE_AREA');
  });

  const overlapWorker = await createApprovedWorker({
    category,
    profile: { ...dispatchWorkerProfile, bufferMinutes: 0 },
  });
  const overlapStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
  await Booking.create({
    bookingNumber: `INSTANT-OVERLAP-${new mongoose.Types.ObjectId()}`,
    customerId: customer._id,
    workerId: overlapWorker._id,
    serviceCategoryId: category._id,
    serviceAddress: 'Instant overlap test address',
    scheduledStart: overlapStart,
    scheduledEnd: new Date(overlapStart.getTime() + 60 * 60 * 1000),
    durationMinutes: 60,
    pricingType: 'HOURLY',
    bookingType: 'SCHEDULED',
    baseAmount: 10000,
    platformFee: 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 10000,
    commissionPercentage: 10,
    commissionAmount: 1000,
    workerEarning: 9000,
    bookingStatus: 'STARTED',
    paymentStatus: 'PAID',
  });
  const instantOverlapCheck = await request(app).post('/api/v1/bookings/availability/check').send({
    workerId: overlapWorker._id.toString(),
    serviceCategoryId: category._id.toString(),
    scheduledStart: new Date(overlapStart.getTime() + 30 * 60 * 1000).toISOString(),
    scheduledEnd: new Date(overlapStart.getTime() + 90 * 60 * 1000).toISOString(),
    pricingType: 'HOURLY',
    bookingType: 'INSTANT',
    serviceLocation: dispatchLocation,
  });
  await test('overlapping Instant slot is rejected with 409 SLOT_UNAVAILABLE', () => {
    assert.equal(instantOverlapCheck.status, 409);
    assert.equal(instantOverlapCheck.body.errorCode, 'SLOT_UNAVAILABLE');
  });

  // Instant Booking BUSY status & lifecycle regression tests
  const instantBusyWorker = await createApprovedWorker({
    category,
    profile: { ...dispatchWorkerProfile },
  });

  await test('available worker can receive a selected Instant slot, reports its slot BUSY, and rejects an overlapping booking', async () => {
    const profileBefore = await request(app).get(`/api/v1/workers/profile/${instantBusyWorker._id}`);
    assert.equal(profileBefore.status, 200);
    assert.equal(profileBefore.body.data.isBusy, false);
    assert.equal(profileBefore.body.data.availabilityStatus, 'AVAILABLE');

    const nowStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
    const nowEnd = new Date(nowStart.getTime() + 2 * 3600000);
    const firstInstant = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .send({
        workerId: instantBusyWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        bookingType: 'INSTANT',
        pricingType: 'HOURLY',
        serviceAddress: '101 Instant Street, Delhi',
        scheduledStart: nowStart.toISOString(),
        scheduledEnd: nowEnd.toISOString(),
        addressSnapshot: {
          houseNumber: '101',
          street: '101 Instant Street',
          city: dispatchLocation.city,
          state: dispatchLocation.state,
          pincode: dispatchLocation.postalCode,
          latitude: dispatchLocation.latitude,
          longitude: dispatchLocation.longitude,
          source: 'GPS',
        },
      });
    assert.equal(firstInstant.status, 201, JSON.stringify(firstInstant.body));
    const activeInstantId = firstInstant.body.booking.id;

    // Worker profile remains visible while BUSY
    const profileWhileBusy = await request(app).get(`/api/v1/workers/profile/${instantBusyWorker._id}`);
    assert.equal(profileWhileBusy.status, 200);
    assert.equal(profileWhileBusy.body.data.isBusy, true);
    assert.equal(profileWhileBusy.body.data.availabilityStatus, 'BUSY');
    assert.ok(profileWhileBusy.body.data.name);

    const slotsWhileBusy = await request(app).get('/api/v1/bookings/availability/slots').query({
      workerId: instantBusyWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      date: futureDateStr,
      bookingType: 'INSTANT',
      slotDurationHours: 2,
      latitude: dispatchLocation.latitude,
      longitude: dispatchLocation.longitude,
      city: dispatchLocation.city,
      state: dispatchLocation.state,
      postalCode: dispatchLocation.postalCode,
    });
    assert.equal(slotsWhileBusy.status, 200);
    const busySlot = slotsWhileBusy.body.slots.find((slot) => slot.time === '10:00 AM');
    assert.ok(busySlot);
    assert.equal(busySlot.status, 'BUSY');

    // A second customer cannot select the occupied Instant slot.
    const secondInstant = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(otherCustomer))
      .send({
        workerId: instantBusyWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        bookingType: 'INSTANT',
        pricingType: 'HOURLY',
        serviceAddress: '102 Instant Street, Delhi',
        scheduledStart: nowStart.toISOString(),
        scheduledEnd: nowEnd.toISOString(),
        addressSnapshot: {
          houseNumber: '102',
          street: '102 Instant Street',
          city: dispatchLocation.city,
          state: dispatchLocation.state,
          pincode: dispatchLocation.postalCode,
          latitude: dispatchLocation.latitude,
          longitude: dispatchLocation.longitude,
          source: 'GPS',
        },
      });
    assert.equal(secondInstant.status, 409);
    assert.equal(secondInstant.body.errorCode, 'SLOT_UNAVAILABLE');

    // Scheduled Booking on a valid future slot still works while worker is BUSY right now
    const futureSchedStart = new Date(Date.now() + 14 * 86400000);
    futureSchedStart.setUTCHours(4, 30, 0, 0); // 10:00 AM IST
    const futureSchedEnd = new Date(futureSchedStart.getTime() + 3 * 3600000);
    const futureCheck = await request(app).post('/api/v1/bookings/availability/check').send({
      workerId: instantBusyWorker._id.toString(),
      serviceCategoryId: category._id.toString(),
      bookingType: 'SCHEDULED',
      pricingType: 'HOURLY',
      scheduledStart: futureSchedStart.toISOString(),
      scheduledEnd: futureSchedEnd.toISOString(),
    });
    assert.equal(futureCheck.status, 200);
    assert.equal(futureCheck.body.available, true);

    // Completing active booking releases worker back to AVAILABLE
    await Booking.findByIdAndUpdate(activeInstantId, { $set: { bookingStatus: 'COMPLETED' } });
    const profileAfterComplete = await request(app).get(`/api/v1/workers/profile/${instantBusyWorker._id}`);
    assert.equal(profileAfterComplete.body.data.isBusy, false);
    assert.equal(profileAfterComplete.body.data.availabilityStatus, 'AVAILABLE');
  });

  await test('cancelled, failed, rejected, and expired bookings do not keep worker BUSY and concurrent Instant slots cannot both be booked', async () => {
    const raceWorker = await createApprovedWorker({
      category,
      profile: { ...dispatchWorkerProfile },
    });
    // Concurrent Instant Booking attempts -> [201, 409]
    const concurrentInstantStart = dateTimeInTimezone(futureDateStr, 10, 0, dispatchTimezone);
    const concurrentInstantEnd = new Date(concurrentInstantStart.getTime() + 2 * 3600000);
    const concurrentInstant = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(customer))
        .send({
          workerId: raceWorker._id.toString(),
          serviceCategoryId: category._id.toString(),
          bookingType: 'INSTANT',
          pricingType: 'HOURLY',
          serviceAddress: '201 Race St, Delhi',
          scheduledStart: concurrentInstantStart.toISOString(),
          scheduledEnd: concurrentInstantEnd.toISOString(),
          addressSnapshot: {
            houseNumber: '201',
            street: '201 Race St',
            city: dispatchLocation.city,
            state: dispatchLocation.state,
            pincode: dispatchLocation.postalCode,
            latitude: dispatchLocation.latitude,
            longitude: dispatchLocation.longitude,
            source: 'GPS',
          },
        }),
      request(app)
        .post('/api/v1/bookings')
        .set(authHeaderFor(otherCustomer))
        .send({
          workerId: raceWorker._id.toString(),
          serviceCategoryId: category._id.toString(),
          bookingType: 'INSTANT',
          pricingType: 'HOURLY',
          serviceAddress: '202 Race St, Delhi',
          scheduledStart: concurrentInstantStart.toISOString(),
          scheduledEnd: concurrentInstantEnd.toISOString(),
          addressSnapshot: {
            houseNumber: '202',
            street: '202 Race St',
            city: dispatchLocation.city,
            state: dispatchLocation.state,
            pincode: dispatchLocation.postalCode,
            latitude: dispatchLocation.latitude,
            longitude: dispatchLocation.longitude,
            source: 'GPS',
          },
        }),
    ]);
    assert.deepEqual(concurrentInstant.map((r) => r.status).sort(), [201, 409]);
    const winnerId = concurrentInstant.find((r) => r.status === 201).body.booking.id;

    // Cancel winner -> AVAILABLE again
    await Booking.findByIdAndUpdate(winnerId, { $set: { bookingStatus: 'CANCELLED' } });
    let prof = await request(app).get(`/api/v1/workers/profile/${raceWorker._id}`);
    assert.equal(prof.body.data.isBusy, false);

    // Rejected -> AVAILABLE
    await Booking.findByIdAndUpdate(winnerId, { $set: { bookingStatus: 'REJECTED' } });
    prof = await request(app).get(`/api/v1/workers/profile/${raceWorker._id}`);
    assert.equal(prof.body.data.isBusy, false);

    // Failed payment -> AVAILABLE
    await Booking.findByIdAndUpdate(winnerId, { $set: { bookingStatus: 'PAYMENT_PENDING', paymentStatus: 'FAILED' } });
    prof = await request(app).get(`/api/v1/workers/profile/${raceWorker._id}`);
    assert.equal(prof.body.data.isBusy, false);

    // Expired -> AVAILABLE
    await Booking.findByIdAndUpdate(winnerId, {
      $set: { bookingStatus: 'PAYMENT_PENDING', paymentStatus: 'PENDING', expiresAt: new Date(Date.now() - 60000) },
    });
    prof = await request(app).get(`/api/v1/workers/profile/${raceWorker._id}`);
    assert.equal(prof.body.data.isBusy, false);
  });

  await test('payment-method selection works for PAYMENT_PENDING (Cash & Razorpay, even with unset BSON defaults) and rejects stale/locked/unauthorized requests', async () => {
    const baseTime = new Date(Date.now() + 20 * 86400000);
    baseTime.setUTCHours(4, 30, 0, 0);
    const slotEnd = new Date(baseTime.getTime() + 3 * 3600000);

    // 1. Legacy-style PAYMENT_PENDING booking missing paymentMethod in raw BSON can select CASH
    const cashCreate = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .send({
        workerId: instantBusyWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        bookingType: 'SCHEDULED',
        pricingType: 'HOURLY',
        scheduledStart: baseTime.toISOString(),
        scheduledEnd: slotEnd.toISOString(),
        serviceAddress: '501 Payment Method Cash St',
      });
    assert.equal(cashCreate.status, 201);
    const cashBookingId = cashCreate.body.booking.id;
    await Booking.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(cashBookingId) },
      { $unset: { paymentMethod: '', paymentMethodSelected: '' } }
    );

    const unauthRes = await request(app)
      .patch(`/api/v1/bookings/${cashBookingId}/payment-method`)
      .send({ paymentMethod: 'CASH' });
    assert.equal(unauthRes.status, 401);

    const wrongOwnerRes = await request(app)
      .patch(`/api/v1/bookings/${cashBookingId}/payment-method`)
      .set(authHeaderFor(otherCustomer))
      .send({ paymentMethod: 'CASH' });
    assert.equal(wrongOwnerRes.status, 403);
    assert.equal(wrongOwnerRes.body.errorCode, 'BOOKING_OWNERSHIP_ERROR');

    const cashSelect = await request(app)
      .patch(`/api/v1/bookings/${cashBookingId}/payment-method`)
      .set(authHeaderFor(customer))
      .send({ paymentMethod: 'CASH' });
    assert.equal(cashSelect.status, 200, JSON.stringify(cashSelect.body));
    assert.equal(cashSelect.body.booking.paymentMethod, 'CASH');
    assert.equal(cashSelect.body.booking.bookingStatus, 'REQUESTED');

    // Trying to switch locked CASH booking to ONLINE is rejected
    const lockedSwitch = await request(app)
      .patch(`/api/v1/bookings/${cashBookingId}/payment-method`)
      .set(authHeaderFor(customer))
      .send({ paymentMethod: 'ONLINE' });
    assert.equal(lockedSwitch.status, 409);
    assert.equal(lockedSwitch.body.errorCode, 'PAYMENT_METHOD_ALREADY_SELECTED');

    // 2. PAYMENT_PENDING booking selecting RAZORPAY normalizes to ONLINE
    const rzpStart = new Date(baseTime.getTime() + 86400000);
    const rzpEnd = new Date(rzpStart.getTime() + 3 * 3600000);
    const rzpCreate = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .send({
        workerId: instantBusyWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        bookingType: 'SCHEDULED',
        pricingType: 'HOURLY',
        scheduledStart: rzpStart.toISOString(),
        scheduledEnd: rzpEnd.toISOString(),
        serviceAddress: '502 Payment Method Razorpay St',
      });
    assert.equal(rzpCreate.status, 201);
    const rzpBookingId = rzpCreate.body.booking.id;

    const rzpSelect = await request(app)
      .patch(`/api/v1/bookings/${rzpBookingId}/payment-method`)
      .set(authHeaderFor(customer))
      .send({ paymentMethod: 'RAZORPAY' });
    assert.equal(rzpSelect.status, 200, JSON.stringify(rzpSelect.body));
    assert.equal(rzpSelect.body.booking.paymentMethod, 'ONLINE');
    assert.equal(rzpSelect.body.booking.bookingStatus, 'PAYMENT_PENDING');

    // 3. Stale / already-paid booking returns 409 BOOKING_PAYMENT_METHOD_LOCKED
    await Booking.findByIdAndUpdate(rzpBookingId, {
      $set: { paymentMethodSelected: false, bookingStatus: 'CONFIRMED', paymentStatus: 'PAID', escrowStatus: 'HELD' },
    });
    const stalePaid = await request(app)
      .patch(`/api/v1/bookings/${rzpBookingId}/payment-method`)
      .set(authHeaderFor(customer))
      .send({ paymentMethod: 'CASH' });
    assert.equal(stalePaid.status, 409);
    assert.equal(stalePaid.body.errorCode, 'BOOKING_PAYMENT_METHOD_LOCKED');
  });

  await test('failed payment order attempt is never returned as 201 checkout-ready, checkout HTML rejects failed orders, and retry with new key creates valid Razorpay order_id', async () => {
    const startT = new Date(Date.now() + 25 * 86400000);
    startT.setUTCHours(4, 30, 0, 0);
    const endT = new Date(startT.getTime() + 3 * 3600000);
    const bCreate = await request(app)
      .post('/api/v1/bookings')
      .set(authHeaderFor(customer))
      .send({
        workerId: instantBusyWorker._id.toString(),
        serviceCategoryId: category._id.toString(),
        bookingType: 'SCHEDULED',
        pricingType: 'HOURLY',
        scheduledStart: startT.toISOString(),
        scheduledEnd: endT.toISOString(),
        serviceAddress: '600 Razorpay Retry St',
      });
    assert.equal(bCreate.status, 201);
    const retryBookingId = bCreate.body.booking.id;
    const expectedAmount = bCreate.body.booking.totalAmount;

    // Simulate transient Razorpay provider failure on first attempt
    setRazorpayInstance({
      orders: {
        create: async () => {
          throw new Error('Razorpay temporary failure');
        },
      },
    });
    const failedKey = `rzp-fail-key-${retryBookingId}`;
    const firstAttempt = await request(app)
      .post('/api/v1/payments/orders')
      .set(authHeaderFor(customer))
      .set('Idempotency-Key', failedKey)
      .send({ bookingId: retryBookingId });
    assert.equal(firstAttempt.status, 502);

    // Reusing the failed idempotency key must return 409 PAYMENT_ORDER_ATTEMPT_FAILED (never 201 status: FAILED)
    const reuseFailedKey = await request(app)
      .post('/api/v1/payments/orders')
      .set(authHeaderFor(customer))
      .set('Idempotency-Key', failedKey)
      .send({ bookingId: retryBookingId });
    assert.equal(reuseFailedKey.status, 409);
    assert.equal(reuseFailedKey.body.errorCode, 'PAYMENT_ORDER_ATTEMPT_FAILED');

    const failedRecord = await PaymentOrder.findOne({ bookingId: retryBookingId, status: 'FAILED' });
    assert.ok(failedRecord);
    const checkoutFailedPage = await request(app).get(`/api/v1/payments/checkout/${failedRecord._id}`);
    assert.equal(checkoutFailedPage.status, 409);

    // Booking must still be PAYMENT_PENDING & PENDING
    const bookingAfterFail = await Booking.findById(retryBookingId);
    assert.equal(bookingAfterFail.bookingStatus, 'PAYMENT_PENDING');
    assert.equal(bookingAfterFail.paymentStatus, 'PENDING');

    // Retry with working provider + new key returns valid Razorpay order_id and checkout page embeds it
    setRazorpayInstance({
      orders: {
        create: async (params) => ({
          id: 'order_retry_valid_12345',
          amount: params.amount,
          currency: params.currency,
          status: 'created',
        }),
      },
    });
    const retryRes = await request(app)
      .post('/api/v1/payments/orders')
      .set(authHeaderFor(customer))
      .set('Idempotency-Key', `rzp-retry-key-${retryBookingId}`)
      .send({ bookingId: retryBookingId });
    assert.equal(retryRes.status, 201, JSON.stringify(retryRes.body));
    assert.equal(retryRes.body.data.status, 'PROVIDER_ORDER_CREATED');
    assert.equal(retryRes.body.data.razorpayOrderId, 'order_retry_valid_12345');
    assert.equal(retryRes.body.data.amount, expectedAmount);
    assert.equal(retryRes.body.data.currency, 'INR');

    const checkoutValidPage = await request(app).get(`/api/v1/payments/checkout/${retryRes.body.data.internalPaymentOrderId}`);
    assert.equal(checkoutValidPage.status, 200);
    assert.ok(checkoutValidPage.text.includes('order_id: "order_retry_valid_12345"'));
    assert.equal(checkoutValidPage.text.includes('order_id: "undefined"'), false);
  });

  await test('one-open-booking rule: rejected and cancelled bookings do not block, while active and completion-requested bookings block until closed', async () => {
    const { BookingStatusTransitionService } = await import('../src/services/BookingStatusTransitionService.js');
    const User = (await import('../src/models/User.js')).default;
    const WorkerProfile = (await import('../src/models/WorkerProfile.js')).default;
    const ruleWorkerUser = await User.create({
      name: 'Rule Test Worker',
      email: `rule-worker-${Date.now()}@test.com`,
      phone: '9999900011',
      passwordHash: 'hash',
      role: 'WORKER',
      status: 'ACTIVE',
    });
    await WorkerProfile.create({
      userId: ruleWorkerUser._id,
      approvalStatus: 'APPROVED',
      availabilityStatus: 'AVAILABLE',
      serviceRadiusKm: 40,
      location: { type: 'Point', coordinates: [77.116, 28.6423] },
    });

    const startAt = new Date(Date.now() + 86400000);
    const endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
    const baseBookingFields = {
      customerId: customer._id,
      workerId: ruleWorkerUser._id,
      serviceCategoryId: category._id,
      bookingType: 'SCHEDULED',
      scheduledDate: startAt,
      scheduledStart: startAt,
      scheduledEnd: endAt,
      durationMinutes: 60,
      pricingType: 'HOURLY',
      baseAmount: 40000,
      platformFee: 5000,
      taxAmount: 5000,
      commissionPercentage: 10,
      commissionAmount: 4000,
      workerEarning: 36000,
      totalAmount: 50000,
      paymentMethod: 'CASH',
      paymentStatus: 'PENDING',
      serviceAddress: 'Rajouri Garden, New Delhi - 110027',
    };

    // 1. Rejected booking does not block another booking
    const rejectedBooking = await Booking.create({ ...baseBookingFields, bookingNumber: `HLM-RULE-REJ-${Date.now()}`, bookingStatus: 'REQUESTED' });
    await BookingStatusTransitionService.transition({
      bookingId: rejectedBooking._id,
      targetStatus: 'REJECTED',
      actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
      reason: 'Busy',
    });
    const afterRejectBooking = await Booking.create({ ...baseBookingFields, bookingNumber: `HLM-RULE-ACC1-${Date.now()}`, bookingStatus: 'REQUESTED' });
    const acceptedAfterReject = await BookingStatusTransitionService.transition({
      bookingId: afterRejectBooking._id,
      targetStatus: 'ACCEPTED',
      actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
    });
    assert.equal(acceptedAfterReject.bookingStatus, 'CONFIRMED');

    // 2. Genuinely active (CONFIRMED) booking blocks a second booking
    const blockedBooking = await Booking.create({ ...baseBookingFields, bookingNumber: `HLM-RULE-BLK-${Date.now()}`, bookingStatus: 'REQUESTED' });
    await assert.rejects(
      () => BookingStatusTransitionService.transition({
        bookingId: blockedBooking._id,
        targetStatus: 'ACCEPTED',
        actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
      }),
      (err) => err.statusCode === 409 && err.errorCode === 'WORKER_ACTIVE_BOOKING_EXISTS'
    );

    // 3. Cancelled booking does not block after cancellation is finalized
    await BookingStatusTransitionService.transition({
      bookingId: afterRejectBooking._id,
      targetStatus: 'CANCELLED',
      actor: { userId: customer._id.toString(), role: 'CUSTOMER' },
      reason: 'Customer cancelled',
    });
    const acceptedAfterCancel = await BookingStatusTransitionService.transition({
      bookingId: blockedBooking._id,
      targetStatus: 'ACCEPTED',
      actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
    });
    assert.equal(acceptedAfterCancel.bookingStatus, 'CONFIRMED');

    // 4. Completion-requested booking blocks until successfully closed (COMPLETED)
    await Booking.findByIdAndUpdate(blockedBooking._id, {
      bookingStatus: 'COMPLETION_REQUESTED',
      completionRequestedAt: new Date(),
      paymentStatus: 'PAID',
    });
    const secondBooking = await Booking.create({ ...baseBookingFields, bookingNumber: `HLM-RULE-COMP-${Date.now()}`, bookingStatus: 'REQUESTED' });
    await assert.rejects(
      () => BookingStatusTransitionService.transition({
        bookingId: secondBooking._id,
        targetStatus: 'ACCEPTED',
        actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
      }),
      (err) => err.statusCode === 409 && err.errorCode === 'WORKER_ACTIVE_BOOKING_EXISTS'
    );

    await BookingStatusTransitionService.transition({
      bookingId: blockedBooking._id,
      targetStatus: 'COMPLETED',
      actor: { userId: customer._id.toString(), role: 'CUSTOMER' },
    });
    const acceptedAfterComplete = await BookingStatusTransitionService.transition({
      bookingId: secondBooking._id,
      targetStatus: 'ACCEPTED',
      actor: { userId: ruleWorkerUser._id.toString(), role: 'WORKER' },
    });
    assert.equal(acceptedAfterComplete.bookingStatus, 'CONFIRMED');
  });

  console.log(`BOOKING_TESTS_EXECUTED=${passed+failed} BOOKING_TESTS_PASSED=${passed} BOOKING_TESTS_FAILED=${failed}`);
  if(failed) throw new Error(failures.join('\n'));
 } finally { resetRazorpayInstance(); await stopTestEnvironment(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
