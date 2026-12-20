import { Router } from 'express';
import {
    checkAvailability,
    getAvailabilitySlots,
    createBooking,
    updateBookingPaymentMethod,
    createCustomWork,
    getCustomerBookings,
    getWorkerBookings,
    getBookings,
    getBookingDetails,
    acceptBooking,
    rejectBooking,
    markEnRoute,
    startBooking,
    requestCompletion,
    collectCashPayment,
    confirmCashPayment,
    choosePostServiceOnlinePayment,
    confirmCompletion,
    cancelBooking,
    disputeBooking,
    overrideBookingStatus,
    updateBookingStatus,
    getBookingTracking,
    updateWorkerLocation,
    getWorkerLocation,
    getAdminBookings,
    getAdminBookingDetails,
    getAdminLiveTracking,
    getStartOtp,
    generateStartOtp,
    verifyStartOtp,
    startWork,
    getWorkStatus,
    devSimulateWorkTimer,
    pauseWork,
    resumeWork,
    completeWork,
} from '../controllers/bookingController.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import rateLimit from 'express-rate-limit';

const router = Router();
const otpVerificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 100000 : 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, statusCode: 429, errorCode: 'OTP_RATE_LIMITED', message: 'Too many OTP requests. Try again later.' },
});

// Availability Check (Public / Accessible during booking flow)
router.post('/availability/check', checkAvailability);
router.get('/availability/slots', getAvailabilitySlots);

router.use(authMiddleware);

// Creation
router.post('/custom-work', createCustomWork);
router.post('/create', createBooking);
router.post('/', createBooking);
router.patch('/:bookingId/payment-method', requireRole('CUSTOMER'), updateBookingPaymentMethod);

// Admin Routes (Placed before :id parameters)
router.get('/admin/live-tracking', getAdminLiveTracking);
router.get('/admin', requireRole('ADMIN', 'SUPER_ADMIN'), getAdminBookings);
router.get('/admin/:id', requireRole('ADMIN', 'SUPER_ADMIN'), getAdminBookingDetails);

// Listing & Details
router.get('/customer', requireRole('CUSTOMER', 'ADMIN', 'SUPER_ADMIN'), getCustomerBookings);
router.get('/worker', requireRole('WORKER', 'ADMIN', 'SUPER_ADMIN'), getWorkerBookings);
router.get('/list', getBookings);
router.get('/', getBookings);

// Live Tracking & GPS
router.get('/:id/tracking', getBookingTracking);
router.get('/:id/location', getWorkerLocation);
router.post('/:id/location', updateWorkerLocation);
router.patch('/:id/location', updateWorkerLocation);

router.get('/details/:id', getBookingDetails);

// Intention-based action endpoints
router.post('/:id/accept', requireRole('WORKER'), acceptBooking);
router.post('/:id/reject', requireRole('WORKER'), rejectBooking);
router.post('/:id/en-route', requireRole('WORKER'), markEnRoute);
router.get('/:id/start-otp', requireRole('CUSTOMER'), getStartOtp);
router.post('/:id/start-otp/generate', requireRole('CUSTOMER'), generateStartOtp);
router.post('/:id/start-otp/verify', otpVerificationLimiter, requireRole('WORKER'), verifyStartOtp);
router.get('/:id/work-status', getWorkStatus);
router.post('/:id/dev-simulate-timer', requireRole('WORKER'), devSimulateWorkTimer);
router.get('/:id', getBookingDetails);
router.post('/:id/start-work', requireRole('WORKER'), startWork);
router.post('/:id/pause-work', requireRole('WORKER'), pauseWork);
router.post('/:id/resume-work', requireRole('WORKER'), resumeWork);
router.post('/:id/complete-work', requireRole('WORKER'), completeWork);
router.post('/:id/start', requireRole('WORKER'), startWork);
router.post('/:id/request-completion', requireRole('WORKER'), requestCompletion);
router.post('/:id/cash-payment/collect', requireRole('WORKER'), collectCashPayment);
router.post('/:id/cash-payment/confirm', requireRole('CUSTOMER'), confirmCashPayment);
router.post('/:id/payment/online', requireRole('WORKER'), choosePostServiceOnlinePayment);
router.post('/:id/confirm-completion', confirmCompletion);
router.post('/:id/cancel', cancelBooking);
router.post('/:id/dispute', disputeBooking);
router.post('/:id/override', overrideBookingStatus);

// Backwards compatibility route
router.post('/update/:id', updateBookingStatus);

export default router;
