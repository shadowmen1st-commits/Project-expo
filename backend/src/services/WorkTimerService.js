import crypto from 'crypto';
import Booking from '../models/Booking.js';
import WorkerProfile from '../models/WorkerProfile.js';
import { isInitialPaymentSettled } from '../utils/bookingSettlement.js';

const OTP_TTL_SECONDS = Number(process.env.WORK_START_OTP_TTL_SECONDS || 600);
const OTP_MAX_ATTEMPTS = Number(process.env.WORK_START_OTP_MAX_ATTEMPTS || 5);
const OTP_LOCK_SECONDS = Number(process.env.WORK_START_OTP_LOCK_SECONDS || 900);
const GRACE_MINUTES = 5;

export function secureOtpHash(otp) {
    const secret = process.env.WORK_START_OTP_SECRET || process.env.JWT_SECRET || 'development-work-otp-secret';
    return crypto.createHmac('sha256', secret).update(String(otp)).digest('hex');
}

export function generateSecureOtp() {
    return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

export function getActiveDurationSeconds(booking, now = new Date()) {
    if (!booking?.actualWorkStartedAt) return 0;
    const startMs = new Date(booking.actualWorkStartedAt).getTime();
    if (!Number.isFinite(startMs)) return 0;
    let excludedMs = 0;
    for (const event of booking.workPauseResumeEvents || []) {
        if (!event?.pausedAt) continue;
        const pausedMs = new Date(event.pausedAt).getTime();
        if (!Number.isFinite(pausedMs) || pausedMs < startMs) continue;
        const resumedMs = event.resumedAt
            ? new Date(event.resumedAt).getTime()
            : (now.getTime() >= pausedMs ? now.getTime() : pausedMs);
        if (Number.isFinite(resumedMs) && resumedMs > pausedMs) {
            excludedMs += resumedMs - pausedMs;
        }
    }
    if (booking.workPausedAt) {
        const pausedMs = new Date(booking.workPausedAt).getTime();
        if (Number.isFinite(pausedMs) && pausedMs >= startMs) {
            excludedMs += Math.max(0, now.getTime() - pausedMs);
        }
    }
    const baseSeconds = Math.max(0, Math.floor((now.getTime() - startMs - excludedMs) / 1000));
    const devOffsetSeconds = process.env.NODE_ENV !== 'production'
        ? Math.max(0, Number(booking.devSimulatedElapsedSeconds || 0))
        : 0;
    return baseSeconds + devOffsetSeconds;
}

export function calculateWorkBill(booking, now = new Date()) {
    const activeSeconds = getActiveDurationSeconds(booking, now);
    const reservedLotMinutes = Math.max(60, Number(booking.durationMinutes || 60));
    const hourlyRatePaise = Number(booking.pricingSnapshot?.hourlyRatePaise || 0);
    if (booking.pricingType !== 'HOURLY' || hourlyRatePaise <= 0) {
        const baseChargePaise = Number(
            booking.pricingSnapshot?.baseAmountPaise ||
            booking.pricingSnapshot?.customerTotalPaise ||
            booking.baseAmount ||
            0
        );
        return {
            reservedLotDurationMinutes: reservedLotMinutes,
            bookedDurationMinutes: reservedLotMinutes,
            minimumMinutes: 60,
            graceMinutes: 0,
            activeDurationSeconds: activeSeconds,
            activeWorkingMinutes: Math.ceil(activeSeconds / 60),
            billableMinutes: reservedLotMinutes,
            overtimeMinutes: 0,
            lotOvertimeMinutes: Math.max(0, Math.ceil(activeSeconds / 60) - reservedLotMinutes),
            overtimeChargePaise: 0,
            baseChargePaise,
            finalChargePaise: baseChargePaise,
            hourlyRatePaise,
            calculatedAt: now,
        };
    }
    const activeWorkingMinutes = Math.ceil(activeSeconds / 60);
    const billableMinutes = activeWorkingMinutes <= 65
        ? 60
        : activeWorkingMinutes - GRACE_MINUTES;
    const overtimeMinutes = Math.max(0, activeWorkingMinutes - 65);
    const lotOvertimeMinutes = Math.max(0, activeWorkingMinutes - reservedLotMinutes);
    const baseChargePaise = hourlyRatePaise;
    const finalChargePaise = Math.ceil((hourlyRatePaise * billableMinutes) / 60);
    const overtimeChargePaise = Math.max(0, finalChargePaise - baseChargePaise);
    return {
        reservedLotDurationMinutes: reservedLotMinutes,
        bookedDurationMinutes: reservedLotMinutes,
        minimumMinutes: 60,
        graceMinutes: GRACE_MINUTES,
        activeDurationSeconds: activeSeconds,
        activeWorkingMinutes,
        billableMinutes,
        overtimeMinutes,
        lotOvertimeMinutes,
        overtimeChargePaise,
        baseChargePaise,
        finalChargePaise,
        hourlyRatePaise,
        calculatedAt: now,
    };
}

export function computeFinalCustomerSettlement(booking, bill) {
    const initialCustomerTotalPaise = Number(booking?.totalAmount || 0);
    const overtimeChargePaise = Math.max(0, Number(bill?.overtimeChargePaise || 0));
    const hasTax = Number(booking?.taxAmount || 0) > 0;
    const taxRate = Number(booking?.pricingSnapshot?.taxPercentage ?? 18) / 100;
    const incrementalTaxPaise = hasTax && overtimeChargePaise > 0
        ? Math.round(overtimeChargePaise * taxRate)
        : 0;
    const finalCustomerTotalPaise = initialCustomerTotalPaise + overtimeChargePaise + incrementalTaxPaise;
    const isPaid = isInitialPaymentSettled(booking?.paymentStatus);
    const additionalAmountDuePaise = isPaid
        ? Math.max(0, finalCustomerTotalPaise - initialCustomerTotalPaise)
        : finalCustomerTotalPaise;
    return {
        initialCustomerTotalPaise,
        overtimeChargePaise,
        incrementalTaxPaise,
        finalCustomerTotalPaise,
        additionalAmountDuePaise,
        outstandingPaymentStatus: isPaid
            ? (additionalAmountDuePaise > 0 ? 'PENDING' : 'NOT_REQUIRED')
            : 'NOT_REQUIRED',
    };
}

export async function generateOtpForBooking(booking) {
    if (!['CONFIRMED', 'ACCEPTED', 'WORKER_EN_ROUTE'].includes(booking.bookingStatus)) {
        const error = new Error('OTP can only be generated for a confirmed booking.');
        error.statusCode = 409;
        error.errorCode = 'OTP_NOT_ELIGIBLE';
        throw error;
    }
    if (booking.actualWorkStartedAt || booking.startOtpUsedAt) {
        const error = new Error('Work has already started.');
        error.statusCode = 409;
        error.errorCode = 'WORK_ALREADY_STARTED';
        throw error;
    }
    if (booking.startOtpVerifiedAt) {
        const error = new Error('This booking OTP has already been verified.');
        error.statusCode = 409;
        error.errorCode = 'OTP_ALREADY_VERIFIED';
        throw error;
    }
    if (
        booking.startOtpHash &&
        booking.startOtpExpiresAt &&
        new Date(booking.startOtpExpiresAt).getTime() > Date.now()
    ) {
        const error = new Error('An active start OTP already exists.');
        error.statusCode = 409;
        error.errorCode = 'OTP_ALREADY_ACTIVE';
        throw error;
    }
    const otp = generateSecureOtp();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(60, OTP_TTL_SECONDS) * 1000);
    const updated = await Booking.findOneAndUpdate(
        {
            _id: booking._id,
            bookingStatus: { $in: ['CONFIRMED', 'ACCEPTED', 'WORKER_EN_ROUTE'] },
            actualWorkStartedAt: null,
            startOtpVerifiedAt: null,
            $or: [
                { startOtpHash: null },
                { startOtpHash: { $exists: false } },
                { startOtpExpiresAt: null },
                { startOtpExpiresAt: { $lte: now } },
            ],
        },
        {
            $set: {
                startOtpHash: secureOtpHash(otp),
                startOtpExpiresAt: expiresAt,
                startOtpGeneratedAt: now,
                startOtpAttempts: 0,
                startOtpLockedUntil: null,
                startOtpVerifiedAt: null,
                startOtpVerifiedBy: null,
                startOtpUsedAt: null,
            },
        },
        { new: true }
    );
    if (!updated) {
        const latest = await Booking.findById(booking._id).select('+startOtpHash +startOtpExpiresAt').lean();
        if (latest?.startOtpHash && latest?.startOtpExpiresAt && new Date(latest.startOtpExpiresAt).getTime() > Date.now()) {
            const error = new Error('An active start OTP already exists.');
            error.statusCode = 409;
            error.errorCode = 'OTP_ALREADY_ACTIVE';
            throw error;
        }
        const error = new Error('OTP could not be generated because the booking changed.');
        error.statusCode = 409;
        error.errorCode = 'OTP_GENERATION_CONFLICT';
        throw error;
    }
    return { otp, expiresAt, validitySeconds: Math.max(60, OTP_TTL_SECONDS) };
}

export function otpConfig() {
    return { ttlSeconds: Math.max(60, OTP_TTL_SECONDS), maxAttempts: Math.max(1, OTP_MAX_ATTEMPTS), lockSeconds: Math.max(60, OTP_LOCK_SECONDS) };
}

export async function verifyOtpForBooking(bookingId, workerId, customerId, otp) {
    if (!/^\d{6}$/.test(String(otp || ''))) {
        const error = new Error('OTP must contain exactly 6 digits.');
        error.statusCode = 400;
        error.errorCode = 'INVALID_OTP_FORMAT';
        throw error;
    }
    const now = new Date();
    const booking = await Booking.findOne({ _id: bookingId })
        .select('+startOtpHash +startOtpExpiresAt +startOtpAttempts +startOtpLockedUntil +startOtpVerifiedAt +startOtpVerifiedBy +startOtpUsedAt');
    if (!booking) {
        const error = new Error('Booking not found.');
        error.statusCode = 404;
        error.errorCode = 'BOOKING_NOT_FOUND';
        throw error;
    }
    if (booking.bookingStatus === 'CANCELLED' || booking.bookingStatus === 'REJECTED') {
        const error = new Error('This booking is cancelled.');
        error.statusCode = 409;
        error.errorCode = 'BOOKING_CANCELLED';
        throw error;
    }
    if (!booking.workerId || String(booking.workerId) !== String(workerId)) {
        const error = new Error('Only the assigned worker can verify this OTP.');
        error.statusCode = 403;
        error.errorCode = 'BOOKING_WORKER_MISMATCH';
        throw error;
    }
    if (String(booking.customerId) !== String(customerId)) {
        const error = new Error('OTP is linked to the wrong customer.');
        error.statusCode = 409;
        error.errorCode = 'OTP_CUSTOMER_MISMATCH';
        throw error;
    }
    if (booking.bookingStatus !== 'WORKER_EN_ROUTE') {
        const error = new Error('Worker must start en-route before OTP verification.');
        error.statusCode = 409;
        error.errorCode = 'OTP_NOT_ELIGIBLE';
        throw error;
    }
    if (!booking.startOtpHash || !booking.startOtpExpiresAt) {
        const error = new Error('No active start OTP exists.');
        error.statusCode = 404;
        error.errorCode = 'OTP_NOT_FOUND';
        throw error;
    }
    if (booking.startOtpLockedUntil && new Date(booking.startOtpLockedUntil) > now) {
        const error = new Error('Too many failed OTP attempts. Try again later.');
        error.statusCode = 429;
        error.errorCode = 'OTP_ATTEMPTS_LOCKED';
        throw error;
    }
    if (new Date(booking.startOtpExpiresAt) <= now) {
        const error = new Error('The start OTP has expired.');
        error.statusCode = 410;
        error.errorCode = 'OTP_EXPIRED';
        throw error;
    }
    if (booking.startOtpUsedAt || booking.startOtpVerifiedAt) {
        const error = new Error('This OTP has already been verified.');
        error.statusCode = 409;
        error.errorCode = 'OTP_ALREADY_USED';
        throw error;
    }
    const providedHash = secureOtpHash(String(otp));
    const storedHash = Buffer.from(String(booking.startOtpHash));
    const providedBuffer = Buffer.from(providedHash);
    if (storedHash.length !== providedBuffer.length || !crypto.timingSafeEqual(storedHash, providedBuffer)) {
        const failed = await Booking.findOneAndUpdate(
            { _id: bookingId, startOtpVerifiedAt: null },
            { $inc: { startOtpAttempts: 1 } },
            { new: true }
        );
        const attempts = Number(failed?.startOtpAttempts || booking.startOtpAttempts || 0);
        const locked = attempts >= OTP_MAX_ATTEMPTS;
        if (locked) {
            await Booking.updateOne(
                { _id: bookingId, startOtpVerifiedAt: null },
                { $set: { startOtpLockedUntil: new Date(now.getTime() + OTP_LOCK_SECONDS * 1000) } }
            );
        }
        const error = new Error(locked ? 'Too many failed OTP attempts.' : 'Incorrect OTP.');
        error.statusCode = locked ? 429 : 401;
        error.errorCode = locked ? 'OTP_ATTEMPTS_LOCKED' : 'OTP_INCORRECT';
        throw error;
    }
    const verified = await Booking.findOneAndUpdate(
        {
            _id: bookingId,
            workerId,
            customerId,
            startOtpHash: booking.startOtpHash,
            startOtpVerifiedAt: null,
            startOtpUsedAt: null,
            startOtpExpiresAt: { $gt: now },
            bookingStatus: 'WORKER_EN_ROUTE',
        },
        { $set: { startOtpVerifiedAt: now, startOtpVerifiedBy: workerId, startOtpAttempts: 0, startOtpLockedUntil: null } },
        { new: true }
    );
    if (!verified) {
        const error = new Error('OTP verification conflict. Refresh and try again.');
        error.statusCode = 409;
        error.errorCode = 'OTP_VERIFY_CONFLICT';
        throw error;
    }
    return verified;
}
