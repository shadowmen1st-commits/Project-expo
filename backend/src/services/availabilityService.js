import crypto from 'crypto';
import WorkerProfile from '../models/WorkerProfile.js';
import Booking from '../models/Booking.js';
import ServiceCategory from '../models/ServiceCategory.js';
import User from '../models/User.js';

const ACTIVE_BOOKING_STATUSES = [
    'REQUESTED',
    'PAYMENT_PENDING',
    'PAID',
    'ACCEPTED',
    'CONFIRMED',
    'WORKER_EN_ROUTE',
    'STARTED',
    'COMPLETION_REQUESTED',
];

const isValidCoordinate = (latitude, longitude) =>
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
    const toRadians = (degrees) => (degrees * Math.PI) / 180;
    const latitudeDelta = toRadians(lat2 - lat1);
    const longitudeDelta = toRadians(lon2 - lon1);
    const haversine =
        Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
            Math.cos(toRadians(lat2)) *
            Math.sin(longitudeDelta / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

const normalizeText = (value) => String(value || '').trim().toLocaleLowerCase();

export class AvailabilityService {
    static resolveSchedule({
        bookingType = 'SCHEDULED',
        scheduledStart,
        scheduledEnd,
        now = new Date(),
    }) {
        const requestedStart = new Date(scheduledStart);
        const requestedEnd = new Date(scheduledEnd);

        if (Number.isNaN(requestedStart.getTime()) || Number.isNaN(requestedEnd.getTime()) || requestedEnd <= requestedStart) {
            const error = new Error('Scheduled end time must be after a valid start time.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_TIME_RANGE';
            throw error;
        }

        const durationMs = requestedEnd.getTime() - requestedStart.getTime();
        const startDate = bookingType === 'INSTANT'
            ? new Date(now)
            : requestedStart;
        return {
            scheduledStart: startDate,
            scheduledEnd: new Date(startDate.getTime() + durationMs),
        };
    }

    /**
     * Check if a worker is available for a requested start & end date/time
     */
    static async validateAvailability({
        workerId,
        serviceCategoryId,
        scheduledStart,
        scheduledEnd,
        pricingType = 'HOURLY',
        bookingType = 'SCHEDULED',
        serviceLocation,
    }) {
        const startDate = new Date(scheduledStart);
        const endDate = new Date(scheduledEnd);
        const now = new Date();

        // 1. Past Date Check
        const instantPastWindowMs = 2 * 60 * 1000;
        if (startDate.getTime() < now.getTime() - (bookingType === 'INSTANT' ? instantPastWindowMs : 60000)) {
            const error = new Error(bookingType === 'INSTANT'
                ? 'Instant booking availability expired. Please check availability again.'
                : 'Scheduled start time cannot be in the past.');
            error.statusCode = bookingType === 'INSTANT' ? 409 : 400;
            error.errorCode = bookingType === 'INSTANT' ? 'INSTANT_BOOKING_WINDOW_EXPIRED' : 'PAST_DATE_NOT_ALLOWED';
            throw error;
        }

        if (endDate.getTime() <= startDate.getTime()) {
            const error = new Error('Scheduled end time must be after start time.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_TIME_RANGE';
            throw error;
        }
        const maxDurationMs = (pricingType === 'DAILY' ? 31 : 1) * 24 * 60 * 60 * 1000;
        if (endDate.getTime() - startDate.getTime() > maxDurationMs) {
            const error = new Error(`Booking duration cannot exceed ${pricingType === 'DAILY' ? 31 : 24} ${pricingType === 'DAILY' ? 'days' : 'hours'}.`);
            error.statusCode = 400;
            error.errorCode = 'INVALID_DURATION';
            throw error;
        }

        // 2. Fetch Worker Profile
        const workerProfile = await WorkerProfile.findOne({
            $or: [{ userId: workerId }, { _id: workerId }]
        });
        if (!workerProfile) {
            const error = new Error('Worker profile not found.');
            error.statusCode = 404;
            error.errorCode = 'WORKER_NOT_FOUND';
            throw error;
        }

        const resolvedWorkerUserId = workerProfile.userId || workerProfile._id;
        const workerUser = await User.findById(resolvedWorkerUserId).select('role status');
        if (!workerUser || workerUser.status !== 'ACTIVE' || !['WORKER', 'COMPANY'].includes(workerUser.role)) {
            const error = new Error('Worker account is not active and cannot accept bookings.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_NOT_AVAILABLE';
            throw error;
        }

        // 3. Worker Approval & Visibility Checks
        if (workerProfile.verificationStatus !== 'APPROVED' && workerProfile.verificationStatus !== 'ACTIVE') {
            const error = new Error('Worker is currently not approved for bookings.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_NOT_APPROVED';
            throw error;
        }

        if (serviceCategoryId) {
            const allWorkerCategories = [
                ...(workerProfile.serviceCategoryIds || []).map(id => id.toString()),
                ...(workerProfile.serviceIds || []).map(id => id.toString()),
                workerProfile.primaryServiceCategoryId ? workerProfile.primaryServiceCategoryId.toString() : null
            ].filter(Boolean);

            const hasCat = allWorkerCategories.includes(serviceCategoryId.toString());
            if (!hasCat) {
                const error = new Error('Worker does not provide this service category.');
                error.statusCode = 400;
                error.errorCode = 'WORKER_SERVICE_MISMATCH';
                throw error;
            }
        }

        if (workerProfile.isTemporarilyUnavailable || !workerProfile.isPubliclyVisible) {
            const error = new Error('Worker is temporarily unavailable.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_UNAVAILABLE';
            throw error;
        }

        if (bookingType === 'INSTANT' && !workerProfile.isOnline) {
            const error = new Error('Worker is currently offline and cannot accept an instant booking.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_OFFLINE';
            throw error;
        }

        if (serviceLocation && !this.isWithinServiceArea(workerProfile, serviceLocation)) {
            const error = new Error('Worker does not serve the selected service location.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_OUT_OF_SERVICE_AREA';
            throw error;
        }

        // 4. Minimum Duration Check
        const durationMinutes = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60));
        let minDurationMinutes = (workerProfile.minimumBookingDuration || 1) * 60;
        
        if (serviceCategoryId) {
            const category = await ServiceCategory.findById(serviceCategoryId);
            if (category && category.minimumBookingDuration) {
                minDurationMinutes = Math.max(minDurationMinutes, category.minimumBookingDuration * 60);
            }
        }

        if (durationMinutes < minDurationMinutes) {
            const error = new Error(`Minimum booking duration is ${minDurationMinutes / 60} hour(s).`);
            error.statusCode = 400;
            error.errorCode = 'INVALID_DURATION';
            throw error;
        }

        // 5. Working Hours & Days Check (Timezone-Aware)
        const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        const targetTimeZone = workerProfile.timezone || 'Asia/Kolkata';

        const getZonedParts = (date, timeZone) => {
            const formatter = new Intl.DateTimeFormat('en-US', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hourCycle: 'h23',
                weekday: 'short',
            });
            const parts = {};
            formatter.formatToParts(date).forEach((p) => {
                if (p.type !== 'literal') parts[p.type] = p.value;
            });
            return parts;
        };

        const getUtcDateForZoneTime = (year, month, day, hour, minute, second = 0, timeZone = 'Asia/Kolkata') => {
            const pad = (n) => String(n).padStart(2, '0');
            const approx = new Date(`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}.000Z`);
            const p = getZonedParts(approx, timeZone);
            const targetWallMs = Date.UTC(
                Number(p.year),
                Number(p.month) - 1,
                Number(p.day),
                Number(p.hour) % 24,
                Number(p.minute),
                Number(p.second)
            );
            const approxMs = approx.getTime();
            const offsetMs = targetWallMs - approxMs;
            const desiredWallMs = Date.UTC(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second)
            );
            return new Date(desiredWallMs - offsetMs);
        };

        const startParts = getZonedParts(startDate, targetTimeZone);
        const dayOfWeek = WEEKDAYS[startParts.weekday];
        const daySchedule = (workerProfile.availability || []).find((s) => s.day === dayOfWeek);

        if (!daySchedule || !daySchedule.isWorking || !daySchedule.start || !daySchedule.end) {
            const error = new Error('Worker does not work on the selected day of the week.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_NOT_WORKING_TODAY';
            throw error;
        }

        const [startHour, startMin] = daySchedule.start.split(':').map(Number);
        const [endHour, endMin] = daySchedule.end.split(':').map(Number);

        const year = Number(startParts.year);
        const month = Number(startParts.month);
        const day = Number(startParts.day);

        const workStartUtc = getUtcDateForZoneTime(year, month, day, startHour, startMin, 0, targetTimeZone);
        const workEndUtc = getUtcDateForZoneTime(year, month, day, endHour, endMin, 0, targetTimeZone);

        if (startDate.getTime() < workStartUtc.getTime() || endDate.getTime() > workEndUtc.getTime()) {
            const error = new Error(`Outside working hours. Worker operates between ${daySchedule.start} and ${daySchedule.end}.`);
            error.statusCode = 409;
            error.errorCode = 'OUTSIDE_WORKING_HOURS';
            throw error;
        }

        // 6. Leave Dates Check (Timezone-Aware)
        const startDateStr = `${startParts.year}-${startParts.month}-${startParts.day}`;
        const hasLeave = (workerProfile.leaveDates || []).some((ld) => {
            const leaveParts = getZonedParts(new Date(ld), targetTimeZone);
            const leaveStr = `${leaveParts.year}-${leaveParts.month}-${leaveParts.day}`;
            return leaveStr === startDateStr;
        });

        if (hasLeave) {
            const error = new Error('Worker is on leave on the selected date.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_ON_LEAVE';
            throw error;
        }

        // 7. Blocked Ranges Check
        const isBlocked = (workerProfile.blockedRanges || []).some((br) => {
            const bStart = new Date(br.start).getTime();
            const bEnd = new Date(br.end).getTime();
            return startDate.getTime() < bEnd && endDate.getTime() > bStart;
        });

        if (isBlocked) {
            const error = new Error('Worker has blocked the selected time slot.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_BLOCKED';
            throw error;
        }

        // 8. Double-Booking Overlap Detection (with buffer time)
        const bufferMinutes = Number.isFinite(workerProfile.bufferMinutes)
            ? workerProfile.bufferMinutes
            : 30;
        const bufferMs = bufferMinutes * 60 * 1000;
        const bufferedStart = new Date(startDate.getTime() - bufferMs);
        const bufferedEnd = new Date(endDate.getTime() + bufferMs);

        const overlappingBooking = await Booking.findOne({
            $and: [
                {
                    $or: [
                        { workerId: resolvedWorkerUserId },
                        { workerId: workerProfile._id }
                    ],
                },
                {
                    bookingStatus: { $in: ACTIVE_BOOKING_STATUSES },
                },
                {
                    $or: [
                        { expiresAt: { $exists: false } },
                        { expiresAt: null },
                        { expiresAt: { $gt: now } },
                    ],
                },
            ],
            scheduledStart: { $lt: bufferedEnd },
            scheduledEnd: { $gt: bufferedStart },
        });

        if (overlappingBooking) {
            console.warn('[BOOKING_AVAILABILITY_CONFLICT]', {
                workerId: String(resolvedWorkerUserId),
                bookingStatus: overlappingBooking.bookingStatus,
                existingStart: new Date(overlappingBooking.scheduledStart).toISOString(),
                existingEnd: new Date(overlappingBooking.scheduledEnd).toISOString(),
                requestedStart: startDate.toISOString(),
                requestedEnd: endDate.toISOString(),
                bufferMinutes,
            });
            const error = new Error('Worker is already booked during this service time or its buffer window.');
            error.statusCode = 409;
            error.errorCode = 'BOOKING_CONFLICT';
            throw error;
        }

        return {
            available: true,
            workerProfile,
            durationMinutes,
            bufferMinutes,
        };
    }

    static isWithinServiceArea(workerProfile, serviceLocation = {}) {
        const [workerLongitude, workerLatitude] = workerProfile.location?.coordinates || [];
        const { latitude, longitude } = serviceLocation;
        if (
            isValidCoordinate(latitude, longitude) &&
            isValidCoordinate(workerLatitude, workerLongitude)
        ) {
            const allowedRadiusKm = Number.isFinite(workerProfile.serviceRadiusKm)
                ? workerProfile.serviceRadiusKm
                : Number.isFinite(workerProfile.workRadiusKm)
                    ? workerProfile.workRadiusKm
                    : 10;
            return calculateDistanceKm(workerLatitude, workerLongitude, latitude, longitude) <= allowedRadiusKm;
        }

        const postalCodeMatches =
            normalizeText(workerProfile.postalCode) &&
            normalizeText(workerProfile.postalCode) === normalizeText(serviceLocation.postalCode);
        const cityMatches =
            normalizeText(workerProfile.city) &&
            normalizeText(workerProfile.city) === normalizeText(serviceLocation.city) &&
            (!normalizeText(workerProfile.state) ||
                !normalizeText(serviceLocation.state) ||
                normalizeText(workerProfile.state) === normalizeText(serviceLocation.state));
        return Boolean(postalCodeMatches || cityMatches);
    }

    static async acquireBookingLock(workerProfileId) {
        const now = new Date();
        const token = crypto.randomUUID();
        const lockUntil = new Date(now.getTime() + 2 * 60 * 1000);
        const lockedProfile = await WorkerProfile.findOneAndUpdate(
            {
                _id: workerProfileId,
                $or: [
                    { bookingAvailabilityLockUntil: { $exists: false } },
                    { bookingAvailabilityLockUntil: null },
                    { bookingAvailabilityLockUntil: { $lte: now } },
                ],
            },
            {
                $set: {
                    bookingAvailabilityLockToken: token,
                    bookingAvailabilityLockUntil: lockUntil,
                },
            },
            { new: true }
        ).select('_id');

        return lockedProfile ? { workerProfileId, token } : null;
    }

    static async renewBookingLock(lock) {
        const now = new Date();
        const result = await WorkerProfile.updateOne(
            {
                _id: lock.workerProfileId,
                bookingAvailabilityLockToken: lock.token,
                bookingAvailabilityLockUntil: { $gt: now },
            },
            { $set: { bookingAvailabilityLockUntil: new Date(now.getTime() + 2 * 60 * 1000) } }
        );
        return result.matchedCount === 1;
    }

    static async releaseBookingLock(lock) {
        const result = await WorkerProfile.updateOne(
            { _id: lock.workerProfileId, bookingAvailabilityLockToken: lock.token },
            {
                $unset: {
                    bookingAvailabilityLockToken: 1,
                    bookingAvailabilityLockUntil: 1,
                },
            }
        );
        return result.modifiedCount === 1;
    }
}

export default AvailabilityService;
