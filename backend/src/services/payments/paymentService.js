/**
 * paymentService — Creates and manages PaymentOrders.
 *
 * This is the authoritative service for:
 * - Creating a new payment order (reading amount from Booking, NEVER from client)
 * - Enforcing idempotency via Idempotency-Key header
 * - Preventing duplicate active orders for the same booking
 * - Expiry validation
 * - Delegating Razorpay order creation to the provider
 */
import crypto from 'crypto';
import PaymentOrder from '../../models/PaymentOrder.js';
import Booking from '../../models/Booking.js';
import { razorpayProvider } from './RazorpayProvider.js';
import { assertSafeMoneyInteger } from '../../utils/moneyUtils.js';
import { getSettledIncrementalChargePaise } from '../../utils/bookingSettlement.js';
import config from '../../config/env.js';

const EXPIRY_MINUTES = config.PAYMENT_ORDER_EXPIRY_MINUTES;
const CURRENCY = config.PAYMENT_CURRENCY;

/**
 * Create a new PaymentOrder for a PAYMENT_PENDING booking.
 *
 * @param {object} params
 * @param {string} params.bookingId       MongoDB ObjectId of the booking
 * @param {string} params.customerId      Authenticated customer's user ID
 * @param {string} params.idempotencyKey  From Idempotency-Key header (scoped to customer)
 * @param {string} params.requestId       For audit trails
 * @returns {object} Safe checkout data (never secrets)
 */
export async function createPaymentOrder({ bookingId, customerId, idempotencyKey, requestId }) {
    // ── 1. Load and validate booking ────────────────────────────────────────────
    const booking = await Booking.findById(bookingId);
    if (!booking) {
        const err = new Error('Booking not found.');
        err.statusCode = 404;
        err.errorCode = 'BOOKING_NOT_FOUND';
        throw err;
    }

    // ── 2. Ownership check ───────────────────────────────────────────────────────
    if (booking.customerId.toString() !== customerId) {
        const err = new Error('You do not own this booking.');
        err.statusCode = 403;
        err.errorCode = 'PAYMENT_ORDER_OWNERSHIP_ERROR';
        throw err;
    }

    // ── 3. Booking must be eligible for advance or post-service online payment ──
    const isAdvanceOnline = booking.bookingStatus === 'PAYMENT_PENDING' && booking.paymentMethod === 'ONLINE';
    const isPostServiceOnline = booking.bookingStatus === 'COMPLETION_REQUESTED'
        && booking.paymentMethod === 'ONLINE'
        && booking.paymentMethodSelected === true;
    if (!isAdvanceOnline && !isPostServiceOnline) {
        const err = new Error(`Booking is in ${booking.bookingStatus} state and is not eligible for online payment.`);
        err.statusCode = 409;
        err.errorCode = 'BOOKING_NOT_PAYMENT_PENDING';
        throw err;
    }

    // ── 4. Booking paymentStatus must be PENDING or FAILED (eligible for payment) ─
    if (!['PENDING', 'FAILED'].includes(booking.paymentStatus) || booking.escrowStatus !== 'NOT_FUNDED') {
        const err = new Error(`Booking payment status is ${booking.paymentStatus} and escrow status is ${booking.escrowStatus}. Cannot create a new payment order.`);
        err.statusCode = 409;
        err.errorCode = 'BOOKING_ALREADY_PAID_OR_INELIGIBLE';
        throw err;
    }

    // ── 5. Load and validate amount from the immutable pricing snapshot ──────────
    const snapshot = booking.pricingSnapshot;
    if (!snapshot) {
        const err = new Error('Booking pricing snapshot is missing. Cannot create payment order.');
        err.statusCode = 400;
        err.errorCode = 'BOOKING_SNAPSHOT_MISSING';
        throw err;
    }

    const amountPaise = snapshot.customerTotalPaise || snapshot.totalAmount;
    if (!amountPaise) {
        const err = new Error('Booking pricing snapshot is missing total amount. Cannot create payment order.');
        err.statusCode = 400;
        err.errorCode = 'BOOKING_SNAPSHOT_MISSING';
        throw err;
    }
    try {
        assertSafeMoneyInteger(amountPaise, 'Booking total amount');
    } catch (e) {
        const err = new Error('Booking pricing snapshot contains an invalid amount.');
        err.statusCode = 500;
        err.errorCode = 'BOOKING_SNAPSHOT_AMOUNT_INVALID';
        throw err;
    }
    if (booking.totalAmount !== amountPaise) {
        const err = new Error('Booking total does not match its saved pricing snapshot.');
        err.statusCode = 500;
        err.errorCode = 'BOOKING_AMOUNT_SNAPSHOT_MISMATCH';
        throw err;
    }

    const currency = snapshot.currency || CURRENCY;
    if (currency !== 'INR') {
        const err = new Error(`Currency ${currency} is not supported.`);
        err.statusCode = 400;
        err.errorCode = 'UNSUPPORTED_CURRENCY';
        throw err;
    }

    // ── 6. Idempotency — return existing order if key already used ───────────────
    const scopedKey = `${customerId}::create-payment-order::${idempotencyKey}`;
    const existing = await PaymentOrder.findOne({ idempotencyKey: scopedKey });
    if (existing) {
        // Same key + same booking = idempotent success
        if (existing.bookingId.toString() !== bookingId) {
            const err = new Error('Idempotency key has already been used for a different booking.');
            err.statusCode = 409;
            err.errorCode = 'IDEMPOTENCY_KEY_REUSED';
            throw err;
        }
        if (existing.status === 'CREATED') {
            const err = new Error('Payment order creation is still in progress. Please retry shortly.');
            err.statusCode = 409;
            err.errorCode = 'PAYMENT_ORDER_INITIALIZING';
            throw err;
        }
        if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(existing.status) || !existing.providerOrderId) {
            const err = new Error('Previous payment attempt failed or expired. Please retry checkout.');
            err.statusCode = 409;
            err.errorCode = 'PAYMENT_ORDER_ATTEMPT_FAILED';
            throw err;
        }
        // Return the existing order's safe data
        return buildSafeOrderResponse(existing, booking);
    }

    // ── 7. Check for existing non-expired reusable provider order ────────────────
    const existingActive = await PaymentOrder.findOne({
        bookingId,
        status: 'PROVIDER_ORDER_CREATED',
        expiresAt: { $gt: new Date() },
    });
    if (existingActive) {
        return buildSafeOrderResponse(existingActive, booking);
    }

    // ── 8. Check attempt limit (prevent order-spam) ──────────────────────────────
    const attemptCount = await PaymentOrder.countDocuments({ 
        bookingId, 
        status: { $nin: ['FAILED', 'EXPIRED', 'CANCELLED'] } 
    });
    if (attemptCount >= 10) {
        const err = new Error('Maximum active payment attempts reached for this booking. Contact support.');
        err.statusCode = 429;
        err.errorCode = 'PAYMENT_ATTEMPT_LIMIT_EXCEEDED';
        throw err;
    }

    // ── 9. Create internal PaymentOrder record ───────────────────────────────────
    const expiresAt = new Date(Date.now() + EXPIRY_MINUTES * 60 * 1000);
    const orderRecord = new PaymentOrder({
        bookingId,
        customerId,
        provider: 'razorpay',
        amountPaise,
        currency,
        status: 'CREATED',
        bookingAmountSnapshot: {
            totalAmount: amountPaise,
            baseAmount: snapshot.baseAmountPaise || snapshot.baseAmount,
            platformFee: snapshot.platformFeeAmountPaise || snapshot.platformFee,
            taxAmount: snapshot.taxAmountPaise || snapshot.taxAmount,
            discountAmount: snapshot.discountAmountPaise || snapshot.discountAmount,
            workerEarning: snapshot.workerEarningPaise || snapshot.workerEarning,
            commissionAmount: snapshot.commissionAmountPaise || snapshot.commissionAmount,
            currency: snapshot.currency,
        },
        quoteId: booking.quoteId,
        idempotencyKey: scopedKey,
        attemptNumber: attemptCount + 1,
        expiresAt,
    });

    await orderRecord.save();

    const currentBooking = await Booking.findById(bookingId).select('paymentMethod bookingStatus paymentStatus escrowStatus');
    if (
        !currentBooking ||
        !(
            (currentBooking.bookingStatus === 'PAYMENT_PENDING' && currentBooking.paymentMethod === 'ONLINE')
            || (currentBooking.bookingStatus === 'COMPLETION_REQUESTED' && currentBooking.paymentMethod === 'ONLINE')
        ) ||
        currentBooking.paymentStatus !== 'PENDING' ||
        currentBooking.escrowStatus !== 'NOT_FUNDED'
    ) {
        orderRecord.status = 'CANCELLED';
        await orderRecord.save();
        const err = new Error('Booking payment method or state changed before online checkout started.');
        err.statusCode = 409;
        err.errorCode = 'BOOKING_PAYMENT_METHOD_LOCKED';
        throw err;
    }

    // ── 10. Create Razorpay order on provider ────────────────────────────────────
    // Safe receipt: use internal order number (no customer PII, no secrets)
    const receipt = `BK-${booking.bookingNumber}-${orderRecord.attemptNumber}`.substring(0, 40);
    orderRecord.providerReceipt = receipt;

    let providerOrder;
    try {
        providerOrder = await razorpayProvider.createOrder({
            amountPaise,
            currency,
            receipt,
            // Safe notes — no PII, no secrets, no worker data
            notes: {
                bookingNumber: booking.bookingNumber,
                internalOrderId: orderRecord._id.toString(),
            },
        });
    } catch (providerErr) {
        console.error('[PAYMENT_PROVIDER_CREATE_ORDER_FAILED]', {
            errorCode: providerErr?.errorCode || 'PAYMENT_PROVIDER_ERROR',
            statusCode: providerErr?.statusCode || null,
        });
        // Save CREATED record even if provider fails (for audit)
        orderRecord.status = 'FAILED';
        await orderRecord.save();

        if (providerErr.errorCode === 'PAYMENT_PROVIDER_NOT_CONFIGURED') {
            throw providerErr;
        }
        const err = new Error(providerErr?.message || 'Payment provider is currently unavailable. Please try again.');
        err.statusCode = providerErr?.statusCode || 502;
        err.errorCode = providerErr?.errorCode || 'PAYMENT_PROVIDER_ERROR';
        throw err;
    }

    // ── 11. Store provider order ID and update status ────────────────────────────
    orderRecord.providerOrderId = providerOrder.id;
    orderRecord.lastProviderStatus = providerOrder.status;
    orderRecord.status = 'PROVIDER_ORDER_CREATED';
    await orderRecord.save();

    return buildSafeOrderResponse(orderRecord, booking);
}

/**
 * Create a Razorpay order for the server-calculated post-work outstanding balance.
 * This flow never accepts or returns an amount supplied by the client.
 */
export async function createOutstandingBalancePaymentOrder({ bookingId, customerId, idempotencyKey, requestId }) {
    const booking = await Booking.findById(bookingId);
    if (!booking) {
        const err = new Error('Booking not found.');
        err.statusCode = 404;
        err.errorCode = 'BOOKING_NOT_FOUND';
        throw err;
    }
    if (booking.customerId.toString() !== customerId) {
        const err = new Error('You do not own this booking.');
        err.statusCode = 403;
        err.errorCode = 'PAYMENT_ORDER_OWNERSHIP_ERROR';
        throw err;
    }
    if (booking.paymentMethod !== 'ONLINE' && booking.paymentMethod !== 'RAZORPAY') {
        const err = new Error('Outstanding balance collection is not available for cash bookings.');
        err.statusCode = 409;
        err.errorCode = 'CASH_BOOKING_OUTSTANDING_NOT_APPLICABLE';
        throw err;
    }
    if (booking.finalBillStatus !== 'CONFIRMED') {
        const err = new Error('The final bill must be approved by the customer before payment.');
        err.statusCode = 409;
        err.errorCode = 'FINAL_BILL_NOT_APPROVED';
        throw err;
    }
    if (!['COMPLETION_REQUESTED', 'COMPLETED'].includes(booking.bookingStatus)) {
        const err = new Error('Outstanding payment is available only after final bill approval.');
        err.statusCode = 409;
        err.errorCode = 'OUTSTANDING_PAYMENT_NOT_READY';
        throw err;
    }
    if (!['PAID', 'CAPTURED'].includes(booking.paymentStatus)) {
        const err = new Error('The original verified payment must be PAID before collecting overtime.');
        err.statusCode = 409;
        err.errorCode = 'ORIGINAL_PAYMENT_NOT_VERIFIED';
        throw err;
    }

    const serverOutstandingPaise = getSettledIncrementalChargePaise(booking);
    const recordedOutstandingPaise = Number(booking.outstandingBalancePaise || 0);
    if (!Number.isSafeInteger(serverOutstandingPaise) || serverOutstandingPaise < 1) {
        if (
            serverOutstandingPaise === 0
            && (recordedOutstandingPaise !== 0 || booking.outstandingPaymentStatus !== 'NOT_REQUIRED')
        ) {
            await Booking.updateOne(
                {
                    _id: booking._id,
                    paymentStatus: { $in: ['PAID', 'CAPTURED'] },
                    finalBillPaise: booking.finalBillPaise,
                    totalAmount: booking.totalAmount,
                },
                {
                    $set: {
                        outstandingBalancePaise: 0,
                        outstandingPaymentStatus: 'NOT_REQUIRED',
                    },
                }
            );
        }
        const err = new Error('There is no outstanding balance for this booking.');
        err.statusCode = 409;
        err.errorCode = 'OUTSTANDING_BALANCE_ALREADY_PAID';
        throw err;
    }
    if (serverOutstandingPaise !== recordedOutstandingPaise) {
        booking.outstandingBalancePaise = serverOutstandingPaise;
        await booking.save();
    }

    const paidPaise = Number(booking.outstandingBalancePaidPaise || 0);
    const remainingPaise = Math.max(0, serverOutstandingPaise - paidPaise);
    if (remainingPaise < 1) {
        const err = new Error('The outstanding balance is already paid.');
        err.statusCode = 409;
        err.errorCode = 'OUTSTANDING_BALANCE_ALREADY_PAID';
        throw err;
    }

    const scopedKey = `${customerId}::create-outstanding-order::${idempotencyKey}`;
    const existingByKey = await PaymentOrder.findOne({ idempotencyKey: scopedKey });
    if (existingByKey) {
        if (existingByKey.bookingId.toString() !== bookingId) {
            const err = new Error('Idempotency key has already been used for a different booking.');
            err.statusCode = 409;
            err.errorCode = 'IDEMPOTENCY_KEY_REUSED';
            throw err;
        }
        if (existingByKey.status === 'PAID') {
            return buildSafeOutstandingOrderResponse(existingByKey, booking);
        }
        if (existingByKey.providerOrderId && ['PROVIDER_ORDER_CREATED', 'ATTEMPTED'].includes(existingByKey.status)) {
            return buildSafeOutstandingOrderResponse(existingByKey, booking);
        }
        if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(existingByKey.status)) {
            const err = new Error('The previous outstanding payment attempt failed or expired. Use a new Idempotency-Key.');
            err.statusCode = 409;
            err.errorCode = 'OUTSTANDING_PAYMENT_ATTEMPT_FAILED';
            throw err;
        }
    }

    const activeOrder = await PaymentOrder.findOne({
        bookingId,
        status: { $in: ['PROVIDER_ORDER_CREATED', 'ATTEMPTED'] },
        expiresAt: { $gt: new Date() },
        'metadata.paymentPurpose': 'OUTSTANDING_BALANCE',
    });
    if (activeOrder) {
        if (activeOrder.amountPaise === remainingPaise) {
            return buildSafeOutstandingOrderResponse(activeOrder, booking);
        }
        const err = new Error('An outstanding balance order exists for a different amount.');
        err.statusCode = 409;
        err.errorCode = 'OUTSTANDING_ORDER_AMOUNT_CHANGED';
        throw err;
    }

    const attemptCount = await PaymentOrder.countDocuments({
        bookingId,
        'metadata.paymentPurpose': 'OUTSTANDING_BALANCE',
        status: { $nin: ['FAILED', 'EXPIRED', 'CANCELLED'] },
    });
    if (attemptCount >= 10) {
        const err = new Error('Maximum outstanding payment attempts reached.');
        err.statusCode = 429;
        err.errorCode = 'OUTSTANDING_PAYMENT_ATTEMPT_LIMIT';
        throw err;
    }

    const expiresAt = new Date(Date.now() + EXPIRY_MINUTES * 60 * 1000);
    const orderRecord = new PaymentOrder({
        bookingId,
        customerId,
        provider: 'razorpay',
        amountPaise: remainingPaise,
        currency: 'INR',
        status: 'CREATED',
        bookingAmountSnapshot: {
            totalAmount: booking.totalAmount,
            finalBillPaise: booking.finalBillPaise,
            outstandingBalancePaise: remainingPaise,
            currency: 'INR',
        },
        idempotencyKey: scopedKey,
        attemptNumber: attemptCount + 1,
        expiresAt,
        metadata: {
            paymentPurpose: 'OUTSTANDING_BALANCE',
            outstandingBalancePaise: remainingPaise,
        },
    });
    await orderRecord.save();

    const receipt = `OT-${booking.bookingNumber}-${orderRecord.attemptNumber}`.substring(0, 40);
    orderRecord.providerReceipt = receipt;

    let providerOrder;
    try {
        providerOrder = await razorpayProvider.createOrder({
            amountPaise: remainingPaise,
            currency: 'INR',
            receipt,
            notes: {
                bookingNumber: booking.bookingNumber,
                internalOrderId: orderRecord._id.toString(),
                paymentPurpose: 'OUTSTANDING_BALANCE',
            },
        });
    } catch (providerErr) {
        orderRecord.status = 'FAILED';
        orderRecord.failedAt = new Date();
        await orderRecord.save();
        booking.outstandingPaymentStatus = 'FAILED';
        await booking.save();
        throw Object.assign(
            new Error(providerErr?.message || 'Payment provider is unavailable.'),
            {
                statusCode: providerErr?.statusCode || 502,
                errorCode: providerErr?.errorCode || 'PAYMENT_PROVIDER_ERROR',
            }
        );
    }

    orderRecord.providerOrderId = providerOrder.id;
    orderRecord.lastProviderStatus = providerOrder.status;
    orderRecord.status = 'PROVIDER_ORDER_CREATED';
    await orderRecord.save();
    booking.outstandingPaymentStatus = 'PENDING';
    await booking.save();

    return buildSafeOutstandingOrderResponse(orderRecord, booking);
}

/**
 * Get the current payment status for a booking (customer-safe view).
 */
export async function getPaymentStatusForBooking(bookingId, customerId) {
    const booking = await Booking.findById(bookingId);
    if (!booking) {
        const err = new Error('Booking not found.');
        err.statusCode = 404;
        err.errorCode = 'BOOKING_NOT_FOUND';
        throw err;
    }
    if (booking.customerId.toString() !== customerId) {
        const err = new Error('You do not own this booking.');
        err.statusCode = 403;
        err.errorCode = 'PAYMENT_ORDER_OWNERSHIP_ERROR';
        throw err;
    }

    const orders = await PaymentOrder.find({ bookingId })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();

    return {
        bookingNumber: booking.bookingNumber,
        bookingStatus: booking.bookingStatus,
        paymentStatus: booking.paymentStatus,
        finalBillStatus: booking.finalBillStatus,
        outstandingBalancePaise: Number(booking.outstandingBalancePaise || 0),
        outstandingBalancePaidPaise: Number(booking.outstandingBalancePaidPaise || 0),
        outstandingPaymentStatus: booking.outstandingPaymentStatus,
        orders: orders.map(o => ({
            orderNumber: o.orderNumber,
            status: o.status,
            amountPaise: o.amountPaise,
            currency: o.currency,
            attemptNumber: o.attemptNumber,
            expiresAt: o.expiresAt,
            paidAt: o.paidAt,
            failedAt: o.failedAt,
            provider: o.provider,
            // Never expose: providerOrderId raw, idempotencyKey, secrets
        })),
    };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildSafeOrderResponse(orderRecord, booking) {
    return {
        internalPaymentOrderId: orderRecord._id.toString(),
        razorpayOrderId: orderRecord.providerOrderId,
        amount: orderRecord.amountPaise,
        currency: orderRecord.currency,
        publicKeyId: config.RAZORPAY_KEY_ID,
        bookingNumber: booking.bookingNumber,
        orderNumber: orderRecord.orderNumber,
        expiresAt: orderRecord.expiresAt,
        status: orderRecord.status,
        attemptNumber: orderRecord.attemptNumber,
        // Never include: RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, idempotencyKey
    };
}

function buildSafeOutstandingOrderResponse(orderRecord, booking) {
    return {
        internalPaymentOrderId: orderRecord._id.toString(),
        razorpayOrderId: orderRecord.providerOrderId,
        amount: orderRecord.amountPaise,
        currency: orderRecord.currency,
        publicKeyId: config.RAZORPAY_KEY_ID,
        bookingNumber: booking.bookingNumber,
        orderNumber: orderRecord.orderNumber,
        expiresAt: orderRecord.expiresAt,
        status: orderRecord.status,
        paymentPurpose: 'OUTSTANDING_BALANCE',
        attemptNumber: orderRecord.attemptNumber,
    };
}
