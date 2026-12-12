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
} from '../controllers/bookingController.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';

const router = Router();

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
router.get('/:id', getBookingDetails);

// Intention-based action endpoints
router.post('/:id/accept', requireRole('WORKER'), acceptBooking);
router.post('/:id/reject', requireRole('WORKER'), rejectBooking);
router.post('/:id/en-route', requireRole('WORKER'), markEnRoute);
router.post('/:id/start', requireRole('WORKER'), startBooking);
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
