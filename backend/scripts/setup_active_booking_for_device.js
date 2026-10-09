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

function generateToken(user) {
    return signAccessToken({
        userId: user._id.toString(),
        id: user._id.toString(),
        role: user.role,
        email: user.email,
        tokenId: crypto.randomUUID(),
    });
}

async function runSetup() {
    console.log('--- STARTING AUTOMATED TEST BOOKING SETUP ---');
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hyperlocal_db');
    const app = createApp();

    const testSuffix = Date.now();
    const phoneCustomer = `9${Math.floor(100000000 + Math.random() * 900000000)}`;
    const phoneWorkerA = `9${Math.floor(100000000 + Math.random() * 900000000)}`;

    const category = await ServiceCategory.create({
        name: `Device Test Category ${testSuffix}`,
        slug: `device-test-${testSuffix}`,
        description: 'Test category for location tracking',
        basePricePaise: 50000,
        status: 'ACTIVE',
        isActive: true,
    });

    const password = 'TestPassword123!';

    // Use a pre-hashed password for manual login if the schema expects it, 
    // or rely on User.create triggering the pre-save hook for hashing.
    const customer = await User.create({
        name: `Test Customer ${testSuffix}`,
        email: `customer_${testSuffix}@example.com`,
        phone: phoneCustomer,
        password: password,
        role: 'CUSTOMER',
        status: 'ACTIVE',
    });
    const customerToken = generateToken(customer);

    const workerEmail = `worker_${testSuffix}@example.com`;
    const workerA = await User.create({
        name: `Test Worker ${testSuffix}`,
        email: workerEmail,
        phone: phoneWorkerA,
        password: password,
        role: 'WORKER',
        status: 'ACTIVE',
    });
    const workerAToken = generateToken(workerA);

    await WorkerProfile.create({
        userId: workerA._id,
        serviceCategoryIds: [category._id],
        hourlyRate: 500,
        verificationStatus: 'APPROVED',
        isPubliclyVisible: true,
        location: { type: 'Point', coordinates: [77.2090, 28.6139] },
    });

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = tomorrow.toISOString().split('T')[0];

    const bookingRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
            workerId: workerA._id.toString(),
            serviceCategoryId: category._id.toString(),
            scheduledStart: new Date(`${dateStr}T11:00:00+05:30`).toISOString(),
            scheduledEnd: new Date(`${dateStr}T13:00:00+05:30`).toISOString(),
            bookingDate: dateStr,
            bookingTime: '11:00 AM',
            pricingType: 'HOURLY',
            serviceAddress: 'Test Address for Location Tracking',
            addressSnapshot: {
                houseNumber: '123',
                street: 'Test St',
                locality: 'Test Locality',
                city: 'Test City',
                state: 'Test State',
                pincode: '110001',
                addressLine: '123 Test St',
            },
            customerNotes: 'Device Location QA Test',
        });

    if (bookingRes.status !== 201) throw new Error(`Booking creation failed`);
    const bookingId = bookingRes.body.booking.id || bookingRes.body.booking._id;

    const orderRes = await request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', `idem-${Date.now()}-ord`)
        .send({ bookingId });

    if (orderRes.status !== 201) throw new Error(`Payment order creation failed`);
    
    const internalPaymentOrderId = orderRes.body.data.internalPaymentOrderId;
    const razorpayOrderId = orderRes.body.data.razorpayOrderId;
    const razorpayPaymentId = `pay_mock_${Date.now()}`;
    const keySecret = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_mock_secret_key_12345';
    const razorpaySignature = crypto.createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');

    const verifyRes = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
            internalPaymentOrderId,
            razorpay_order_id: razorpayOrderId,
            razorpay_payment_id: razorpayPaymentId,
            razorpay_signature: razorpaySignature,
        });

    if (verifyRes.status !== 200) throw new Error(`Payment verification failed`);

    // Worker Accepts Booking so it is CONFIRMED and ready for location tracking
    const acceptRes = await request(app)
        .post(`/api/v1/bookings/${bookingId}/accept`)
        .set('Authorization', `Bearer ${workerAToken}`);

    console.log('\n=========================================');
    console.log('✅ TEST WORKER ACCOUNT CREATED');
    console.log('Email:', workerEmail);
    console.log('Password:', password);
    console.log('=========================================\n');
    console.log('A test booking has been created and accepted. It is now in CONFIRMED state.');
    console.log('Please log into the app using the worker credentials above. The active booking will be on your dashboard.');

    await mongoose.disconnect();
    process.exit(0);
}

runSetup().catch(console.error);
