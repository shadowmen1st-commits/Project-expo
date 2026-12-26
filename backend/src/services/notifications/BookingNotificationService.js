import Notification from '../../models/Notification.js';
import FcmPushService from './FcmPushService.js';

/**
 * Persists an idempotent Notification record and dispatches an FCM push
 * notification only if this exact (recipientId, dedupeKey) has not been
 * dispatched before.
 */
export class BookingNotificationService {
    static async notifyUser({
        recipientId,
        recipientRole = 'CUSTOMER',
        eventType,
        title,
        message,
        bookingId,
        bookingNumber = '',
        serviceName = '',
        dedupeKey,
        priority = 'HIGH',
        notificationType = 'INFO',
    }) {
        if (!recipientId || !dedupeKey) {
            return { created: false, pushed: false };
        }

        const safeTitle = String(title || 'SHADOWMEN Booking Update');
        const safeMessage = String(message || 'You have a booking update.');

        const result = await Notification.updateOne(
            { recipientId, dedupeKey },
            {
                $setOnInsert: {
                    recipientId,
                    type: eventType || notificationType,
                    category: 'BOOKING',
                    title: safeTitle,
                    messageSafe: safeMessage,
                    message: safeMessage,
                    entityType: 'Booking',
                    entityId: bookingId,
                    bookingId,
                    priority,
                    dedupeKey,
                    idempotencyKey: dedupeKey,
                    status: 'UNREAD',
                    channelStates: {
                        inApp: 'DELIVERED',
                        email: 'NOT_APPLICABLE',
                        push: 'PENDING',
                    },
                },
            },
            { upsert: true }
        );

        const isNewNotification = Boolean(result?.upsertedCount > 0 || result?.upsertedId);
        if (!isNewNotification) {
            return { created: false, pushed: false, duplicate: true };
        }

        const pushResult = await FcmPushService.sendToUsers({
            userIds: [recipientId],
            title: safeTitle,
            body: safeMessage,
            category: 'BOOKING',
            channelId: 'shadowmen_bookings',
            priority,
            data: {
                eventType: eventType || 'BOOKING_UPDATE',
                bookingId: bookingId ? String(bookingId) : '',
                bookingNumber: String(bookingNumber || ''),
                serviceName: String(serviceName || ''),
                recipientRole: String(recipientRole || ''),
                dedupeKey: String(dedupeKey),
                targetScreen: recipientRole === 'WORKER' ? 'worker_booking' : 'customer_booking_details',
            },
        });

        const pushState = pushResult.sent > 0
            ? 'DELIVERED'
            : pushResult.skipped
                ? 'NOT_APPLICABLE'
                : 'FAILED';

        await Notification.updateOne(
            { recipientId, dedupeKey },
            { $set: { 'channelStates.push': pushState } }
        );

        return {
            created: true,
            pushed: pushResult.sent > 0,
            pushResult,
        };
    }
}

export default BookingNotificationService;
