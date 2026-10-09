/**
 * T-08 + T-09 Combined: Backend DB Persistence & Tracking Stop Verification
 * 
 * Uses local backend/DB exclusively. Does NOT touch production data.
 * 
 * Tests:
 *  T-08: Verify location POSTs actually persist in the DB (workerLocation + locationHistory fields)
 *  T-09: Cancel/complete booking and verify tracking stop is enforced at API level
 */

import dotenv from 'dotenv';
dotenv.config({ path: '../.env' });

import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import WorkerProfile from '../src/models/WorkerProfile.js';
import ServiceCategory from '../src/models/ServiceCategory.js';
import Booking from '../src/models/Booking.js';
import request from 'supertest';
import crypto from 'crypto';
import { signAccessToken } from '../src/utils/authUtils.js';

const PASS = '✅ PASS';
const FAIL = '❌ FAIL';
const results = [];

function log(testId, status, detail) {
    const line = `[${testId}] ${status} — ${detail}`;
    console.log(line);
    results.push({ testId, status, detail });
}

function generateToken(user) {
    return signAccessToken({
        userId: user._id.toString(),
        id: user._id.toString(),
        role: user.role,
        email: user.email,
        tokenId: crypto.randomUUID(),
    });
}

async function run() {
    console.log('\n=== T-08 / T-09: Local Backend DB & Tracking Stop Test ===\n');
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hyperlocal_db');
    const app = createApp();
    const ts = Date.now();

    // ── Setup: Create isolated test users, category, booking ──
    const category = await ServiceCategory.create({
        name: `QA Location Cat ${ts}`, slug: `qa-loc-${ts}`,
        description: 'QA', basePricePaise: 50000, status: 'ACTIVE', isActive: true,
    });

    const customer = await User.create({
        name: `QA Customer ${ts}`, email: `qa_cust_${ts}@example.com`,
        phone: `9${Math.floor(100000000 + Math.random() * 900000000)}`,
        password: 'QAPass123!', role: 'CUSTOMER', status: 'ACTIVE',
    });
    const customerToken = generateToken(customer);

    const worker = await User.create({
        name: `QA Worker ${ts}`, email: `qa_worker_${ts}@example.com`,
        phone: `9${Math.floor(100000000 + Math.random() * 900000000)}`,
        password: 'QAPass123!', role: 'WORKER', status: 'ACTIVE',
    });
    const workerToken = generateToken(worker);
    await WorkerProfile.create({
        userId: worker._id, serviceCategoryIds: [category._id],
        hourlyRate: 500, verificationStatus: 'APPROVED', isPubliclyVisible: true,
        location: { type: 'Point', coordinates: [81.837, 25.431] },
    });

    console.log('✓ Test users and category created.');

    // Create booking
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = tomorrow.toISOString().split('T')[0];
    const bookingRes = await request(app).post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
            workerId: worker._id.toString(), serviceCategoryId: category._id.toString(),
            scheduledStart: new Date(`${dateStr}T10:00:00+05:30`).toISOString(),
            scheduledEnd: new Date(`${dateStr}T12:00:00+05:30`).toISOString(),
            bookingDate: dateStr, bookingTime: '10:00 AM', pricingType: 'HOURLY',
            serviceAddress: 'QA Test Address', customerNotes: 'T-08/T-09 QA',
            addressSnapshot: { houseNumber: '1', street: 'QA St', locality: 'QA', city: 'QA City', state: 'QA', pincode: '000001', addressLine: '1 QA St' },
        });

    if (bookingRes.status !== 201) throw new Error(`Booking create failed: ${JSON.stringify(bookingRes.body)}`);
    const bookingId = bookingRes.body.booking.id || bookingRes.body.booking._id;
    console.log(`✓ Booking created: ${bookingId}`);

    // Pay for booking
    const orderRes = await request(app).post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', `idem-t09-${ts}`)
        .send({ bookingId });
    if (orderRes.status !== 201) throw new Error(`Payment order failed: ${JSON.stringify(orderRes.body)}`);
    
    const { internalPaymentOrderId, razorpayOrderId } = orderRes.body.data;
    const razorpayPaymentId = `pay_qa_${ts}`;
    const keySecret = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_mock_secret_key_12345';
    const razorpaySignature = crypto.createHmac('sha256', keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
    
    const verifyRes = await request(app).post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ internalPaymentOrderId, razorpay_order_id: razorpayOrderId, razorpay_payment_id: razorpayPaymentId, razorpay_signature: razorpaySignature });
    if (verifyRes.status !== 200) throw new Error(`Payment verify failed: ${JSON.stringify(verifyRes.body)}`);

    // Worker accepts → en-route (active booking state that allows location)
    const acceptRes = await request(app).post(`/api/v1/bookings/${bookingId}/accept`)
        .set('Authorization', `Bearer ${workerToken}`);
    if (acceptRes.status !== 200) throw new Error(`Accept failed: ${JSON.stringify(acceptRes.body)}`);
    
    const enRouteRes = await request(app).post(`/api/v1/bookings/${bookingId}/en-route`)
        .set('Authorization', `Bearer ${workerToken}`);
    if (enRouteRes.status !== 200) throw new Error(`En-route failed: ${JSON.stringify(enRouteRes.body)}`);
    
    console.log(`✓ Booking in WORKER_EN_ROUTE state — ready for location tracking.`);

    // ──────────────────────────────────────────
    // T-08: POST two location updates, verify DB persistence
    // ──────────────────────────────────────────
    console.log('\n--- T-08: Location DB Persistence ---');

    const loc1 = { latitude: 25.4311232, longitude: 81.836977, heading: 45, speed: 1.2, accuracy: 9.5, timestamp: new Date().toISOString(), workerId: worker._id.toString(), bookingId };
    const loc2 = { latitude: 25.4322100, longitude: 81.838100, heading: 90, speed: 2.1, accuracy: 12.0, timestamp: new Date().toISOString(), workerId: worker._id.toString(), bookingId };

    const loc1Res = await request(app).post(`/api/v1/bookings/${bookingId}/location`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send(loc1);
    const loc2Res = await request(app).post(`/api/v1/bookings/${bookingId}/location`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send(loc2);

    const locationStatus1 = loc1Res.status;
    const locationStatus2 = loc2Res.status;
    console.log(`  Location POST 1: HTTP ${locationStatus1}`);
    console.log(`  Location POST 2: HTTP ${locationStatus2}`);

    if (locationStatus1 !== 200 && locationStatus1 !== 201) {
        log('T-08a', FAIL, `Location POST 1 returned HTTP ${locationStatus1}: ${JSON.stringify(loc1Res.body)}`);
    } else {
        log('T-08a', PASS, `Location POST 1 accepted (HTTP ${locationStatus1})`);
    }
    if (locationStatus2 !== 200 && locationStatus2 !== 201) {
        log('T-08b', FAIL, `Location POST 2 returned HTTP ${locationStatus2}: ${JSON.stringify(loc2Res.body)}`);
    } else {
        log('T-08b', PASS, `Location POST 2 accepted (HTTP ${locationStatus2})`);
    }

    // Verify DB persistence directly
    const dbBooking = await Booking.findById(bookingId);
    const locationHistoryCount = dbBooking?.locationHistory?.length || 0;
    const workerLocationLat = dbBooking?.workerLocation?.coordinates?.[1] || dbBooking?.workerLocation?.latitude;

    if (locationHistoryCount > 0) {
        log('T-08c', PASS, `locationHistory has ${locationHistoryCount} entries in DB. Latest lat=${dbBooking.locationHistory[locationHistoryCount-1].latitude}`);
    } else {
        log('T-08c', FAIL, `locationHistory is empty in DB. Body: ${JSON.stringify(loc1Res.body).slice(0,200)}`);
    }

    if (workerLocationLat) {
        log('T-08d', PASS, `workerLocation updated in DB to lat=${workerLocationLat}`);
    } else {
        log('T-08d', FAIL, `workerLocation is not set in DB. Raw: ${JSON.stringify(dbBooking?.workerLocation)}`);
    }

    // ──────────────────────────────────────────
    // T-09: Cancel booking and verify tracking stop enforcement
    // ──────────────────────────────────────────
    console.log('\n--- T-09: Tracking Stop on Booking End ---');

    // Cancel from customer side
    const cancelRes = await request(app).post(`/api/v1/bookings/${bookingId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'QA test cancellation — T-09 tracking stop verification' });
    
    const cancelStatus = cancelRes.status;
    const cancelledStatus = cancelRes.body.booking?.bookingStatus;
    console.log(`  Cancel HTTP: ${cancelStatus}, bookingStatus: ${cancelledStatus}`);

    if (cancelStatus === 200 && cancelledStatus === 'CANCELLED') {
        log('T-09a', PASS, `Booking cancelled successfully. Status=CANCELLED`);
    } else {
        log('T-09a', FAIL, `Cancel returned HTTP ${cancelStatus}. Body: ${JSON.stringify(cancelRes.body).slice(0,200)}`);
    }

    // Now attempt a location POST AFTER cancellation — must be rejected
    const locAfterCancel = await request(app).post(`/api/v1/bookings/${bookingId}/location`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ ...loc1, timestamp: new Date().toISOString() });
    
    const locAfterStatus = locAfterCancel.status;
    console.log(`  Location POST after cancel: HTTP ${locAfterStatus}`);

    if (locAfterStatus === 400 || locAfterStatus === 403 || locAfterStatus === 404) {
        log('T-09b', PASS, `Location POST rejected after cancellation (HTTP ${locAfterStatus}) — tracking correctly blocked`);
    } else if (locAfterStatus === 200 || locAfterStatus === 201) {
        log('T-09b', FAIL, `Location POST ACCEPTED after cancellation (HTTP ${locAfterStatus}) — API does NOT block tracking on completed/cancelled bookings. REVIEW REQUIRED.`);
    } else {
        log('T-09b', FAIL, `Unexpected status HTTP ${locAfterStatus} after cancellation`);
    }

    // Verify DB booking is CANCELLED
    const dbAfterCancel = await Booking.findById(bookingId);
    if (dbAfterCancel?.bookingStatus === 'CANCELLED') {
        log('T-09c', PASS, `DB confirms bookingStatus=CANCELLED`);
    } else {
        log('T-09c', FAIL, `DB bookingStatus=${dbAfterCancel?.bookingStatus} (expected CANCELLED)`);
    }

    // ── Final Results ──
    console.log('\n====================================================');
    console.log('TEST RESULTS SUMMARY');
    console.log('====================================================');
    results.forEach(r => console.log(`  ${r.testId}: ${r.status} — ${r.detail}`));

    const failures = results.filter(r => r.status === FAIL);
    if (failures.length === 0) {
        console.log('\n✅ ALL T-08 / T-09 TESTS PASSED');
    } else {
        console.log(`\n❌ ${failures.length} test(s) FAILED`);
    }

    // Cleanup test data
    await Booking.findByIdAndDelete(bookingId);
    await User.findByIdAndDelete(customer._id);
    await User.findByIdAndDelete(worker._id);
    await WorkerProfile.deleteOne({ userId: worker._id });
    await ServiceCategory.findByIdAndDelete(category._id);
    console.log('\n✓ Test data cleaned up.');

    await mongoose.disconnect();
    process.exit(failures.length > 0 ? 1 : 0);
}

run().catch(err => {
    console.error('SCRIPT ERROR:', err);
    process.exit(1);
});
