import crypto from 'crypto';
import WorkerProfile from '../models/WorkerProfile.js';
import Booking from '../models/Booking.js';
import ServiceCategory from '../models/ServiceCategory.js';
import User from '../models/User.js';
import PricingService from './PricingService.js';
import {
    PLATFORM_SERVICE_AREA,
    getServiceAreaMode,
    isValidLatLng,
    calculateDistanceKm as calculatePlatformDistanceKm,
} from '../config/serviceArea.js';
import {
    getAvailabilityBlockingBookingQuery,
    getCanonicalBookingStatus,
} from '../utils/bookingLifecycle.js';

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

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const getZonedParts = (date, timeZone = 'Asia/Kolkata') => {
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

const parseHhMmToMinutes = (hhmm) => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
};

const formatMinutesTo12Hour = (totalMinutes) => {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const meridiem = hours >= 12 ? 'PM' : 'AM';
    const displayHour = hours % 12 === 0 ? 12 : hours % 12;
    return `${String(displayHour).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${meridiem}`;
};

const getDayWorkingRanges = (workerProfile, dayOfWeek) => {
    const dayEntries = (workerProfile?.availability || []).filter((s) => Number(s.day) === dayOfWeek);
    const ranges = [];
    for (const entry of dayEntries) {
        if (!entry || !entry.isWorking) continue;
        if (Array.isArray(entry.ranges) && entry.ranges.length > 0) {
            for (const subRange of entry.ranges) {
                const startMin = parseHhMmToMinutes(subRange?.start);
                const endMin = parseHhMmToMinutes(subRange?.end);
                if (startMin !== null && endMin !== null && endMin > startMin) {
                    ranges.push({ start: subRange.start, end: subRange.end, startMin, endMin });
                }
            }
            continue;
        }
        const startMin = parseHhMmToMinutes(entry.start);
        const endMin = parseHhMmToMinutes(entry.end);
        if (startMin !== null && endMin !== null && endMin > startMin) {
            ranges.push({ start: entry.start, end: entry.end, startMin, endMin });
        }
    }
    return ranges.sort((a, b) => a.startMin - b.startMin);
};

export class AvailabilityService {
    static resolveSchedule({ scheduledStart, scheduledEnd }) {
        const requestedStart = new Date(scheduledStart);
        const requestedEnd = new Date(scheduledEnd);

        if (Number.isNaN(requestedStart.getTime()) || Number.isNaN(requestedEnd.getTime()) || requestedEnd <= requestedStart) {
            const error = new Error('Scheduled end time must be after a valid start time.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_TIME_RANGE';
            throw error;
        }

        const durationMs = requestedEnd.getTime() - requestedStart.getTime();
        if (durationMs < 60 * 60 * 1000) {
            const error = new Error('Minimum booking duration is 1 hour.');
            error.statusCode = 400;
            error.errorCode = 'MINIMUM_BOOKING_DURATION_NOT_MET';
            throw error;
        }
        return {
            scheduledStart: requestedStart,
            scheduledEnd: new Date(requestedStart.getTime() + durationMs),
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
        allowInstantPastWindowMs = 0,
    }) {
        const startDate = new Date(scheduledStart);
        const endDate = new Date(scheduledEnd);
        const now = new Date();

        // 1. Past Date Check
        const pastWindowMs = bookingType === 'INSTANT'
            ? Math.max(0, Number(allowInstantPastWindowMs) || 0)
            : 60000;
        if (startDate.getTime() < now.getTime() - pastWindowMs) {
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

        if (serviceLocation) {
            const serviceAreaDiagnostic = this.getServiceAreaDiagnostic(workerProfile, serviceLocation);
            if (!serviceAreaDiagnostic.valid) {
                console.warn('[WORKER_AVAILABILITY_DIAGNOSTIC]', {
                    workerId: String(resolvedWorkerUserId),
                    serviceAreaMode: serviceAreaDiagnostic.mode,
                    configuredServiceCenter: serviceAreaDiagnostic.configuredServiceCenter,
                    customerLatitude: serviceAreaDiagnostic.customerLatitude,
                    customerLongitude: serviceAreaDiagnostic.customerLongitude,
                    distanceKm: serviceAreaDiagnostic.distanceKm,
                    configuredRadiusKm: serviceAreaDiagnostic.allowedRadiusKm,
                    workerLatitude: serviceAreaDiagnostic.workerLatitude,
                    workerLongitude: serviceAreaDiagnostic.workerLongitude,
                    workerRadiusKm: serviceAreaDiagnostic.workerRadiusKm,
                    rejectionReason: serviceAreaDiagnostic.rejectionReason,
                    instantAvailabilityResult: 'WORKER_OUT_OF_SERVICE_AREA',
                });
                const error = new Error('Worker does not serve the selected service location.');
                error.statusCode = 409;
                error.errorCode = 'WORKER_OUT_OF_SERVICE_AREA';
                throw error;
            }
        }

        // 4. Minimum Duration Check
        const durationMinutes = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60));
        if (durationMinutes < 60) {
            const error = new Error('Minimum booking duration is 1 hour.');
            error.statusCode = 400;
            error.errorCode = 'MINIMUM_BOOKING_DURATION_NOT_MET';
            throw error;
        }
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

        // 5. Working Hours & Days Check (Timezone-Aware, supports multiple ranges per day)
        const targetTimeZone = workerProfile.timezone || 'Asia/Kolkata';
        const startParts = getZonedParts(startDate, targetTimeZone);
        const dayOfWeek = WEEKDAYS[startParts.weekday];
        const dayRanges = getDayWorkingRanges(workerProfile, dayOfWeek);

        if (dayRanges.length === 0) {
            const error = new Error('Worker does not work on the selected day of the week.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_NOT_WORKING_TODAY';
            throw error;
        }

        const year = Number(startParts.year);
        const month = Number(startParts.month);
        const day = Number(startParts.day);

        const fitsAnyRange = dayRanges.some((range) => {
            const startHour = Math.floor(range.startMin / 60);
            const startMin = range.startMin % 60;
            const endHour = Math.floor(range.endMin / 60);
            const endMin = range.endMin % 60;
            const workStartUtc = getUtcDateForZoneTime(year, month, day, startHour, startMin, 0, targetTimeZone);
            const workEndUtc = getUtcDateForZoneTime(year, month, day, endHour, endMin, 0, targetTimeZone);
            return startDate.getTime() >= workStartUtc.getTime() && endDate.getTime() <= workEndUtc.getTime();
        });

        if (!fitsAnyRange) {
            const formattedRanges = dayRanges.map((r) => `${r.start}-${r.end}`).join(', ');
            const error = new Error(`Outside working hours. Worker operates between ${formattedRanges}.`);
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

        // 8. Double-booking overlap detection
        const bufferMinutes = Number.isFinite(workerProfile.bufferMinutes)
            ? workerProfile.bufferMinutes
            : 30;
        const bufferMs = bufferMinutes * 60 * 1000;
        const bufferedStart = new Date(startDate.getTime() - bufferMs);
        const bufferedEnd = new Date(endDate.getTime() + bufferMs);

        const activeOverlapOrInstantCondition = {
            scheduledStart: { $lt: bufferedEnd },
            scheduledEnd: { $gt: bufferedStart },
        };

        const overlappingBooking = await Booking.findOne({
            $and: [
                {
                    $or: [
                        { workerId: resolvedWorkerUserId },
                        { workerId: workerProfile._id }
                    ],
                },
                getAvailabilityBlockingBookingQuery(now),
                activeOverlapOrInstantCondition,
            ],
        });

        if (overlappingBooking) {
            console.warn('[BOOKING_AVAILABILITY_CONFLICT]', {
                workerId: String(resolvedWorkerUserId),
                bookingType,
                bookingStatus: overlappingBooking.bookingStatus,
                existingStart: new Date(overlappingBooking.scheduledStart).toISOString(),
                existingEnd: new Date(overlappingBooking.scheduledEnd).toISOString(),
                requestedStart: startDate.toISOString(),
                requestedEnd: endDate.toISOString(),
                bufferMinutes,
            });
            const error = new Error(
                bookingType === 'INSTANT'
                    ? 'This time slot is no longer available. Please choose another slot.'
                    : 'Worker is already booked during this service time or its buffer window.'
            );
            error.statusCode = 409;
            error.errorCode = bookingType === 'INSTANT' ? 'SLOT_UNAVAILABLE' : 'BOOKING_CONFLICT';
            throw error;
        }

        return {
            available: true,
            workerProfile,
            durationMinutes,
            bufferMinutes,
        };
    }

    static generateHourlySlotWindows(dayRanges = [], lotDurationHours = 1) {
        const calendarSlotMinutes = 60;
        const lotDurationMinutes = Math.max(1, Number(lotDurationHours) || 1) * 60;
        const windows = [];
        const seen = new Set();

        for (const range of dayRanges) {
            const startMin = Number.isFinite(range?.startMin)
                ? range.startMin
                : parseHhMmToMinutes(range?.start);
            const endMin = Number.isFinite(range?.endMin)
                ? range.endMin
                : parseHhMmToMinutes(range?.end);
            if (startMin === null || endMin === null || endMin - startMin < calendarSlotMinutes) {
                continue;
            }

            let cursor = startMin;
            while (cursor + calendarSlotMinutes <= endMin) {
                const slotEndMin = cursor + calendarSlotMinutes;
                const lotEndMin = cursor + lotDurationMinutes;
                if (lotEndMin > endMin) {
                    cursor = slotEndMin;
                    continue;
                }
                const key = `${cursor}-${slotEndMin}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    const startTime = formatMinutesTo12Hour(cursor);
                    const endTime = formatMinutesTo12Hour(slotEndMin);
                    const lotEndTime = formatMinutesTo12Hour(lotEndMin);
                    windows.push({
                        startMin: cursor,
                        endMin: slotEndMin,
                        lotEndMin,
                        startTime,
                        endTime,
                        label: `${startTime} – ${endTime}`,
                        lotLabel: `${startTime} – ${lotEndTime}`,
                        durationHours: 1,
                        lotDurationHours: lotDurationMinutes / 60,
                    });
                }
                cursor = slotEndMin;
            }
        }

        return windows.sort((a, b) => a.startMin - b.startMin);
    }

    // Backward-compatible alias for existing callers; generated slots are now hourly.
    static generateThreeHourSlotWindows(dayRanges = [], lotDurationHours = 1) {
        return this.generateHourlySlotWindows(dayRanges, lotDurationHours);
    }

    static async getDailyBookingSlots({
        workerId,
        date,
        serviceCategoryId,
        slotDurationHours = 1,
        lotDurationHours,
        bookingType = 'SCHEDULED',
        serviceLocation,
        now = new Date(),
    }) {
        const lotDuration = lotDurationHours !== undefined
            ? Number(lotDurationHours)
            : Number(slotDurationHours);
        if (!Number.isFinite(lotDuration) || lotDuration < 1 || lotDuration > 24) {
            const error = new Error('LOT duration must be between 1 and 24 hours.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_LOT_DURATION';
            throw error;
        }
        slotDurationHours = 1;
        const lotDurationHoursNormalized = lotDuration;
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
        if (!dateMatch) {
            const error = new Error('Provide a valid date in YYYY-MM-DD format.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_DATE';
            throw error;
        }

        const year = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const day = Number(dateMatch[3]);
        const checkUtc = new Date(Date.UTC(year, month - 1, day));
        if (
            checkUtc.getUTCFullYear() !== year ||
            checkUtc.getUTCMonth() !== month - 1 ||
            checkUtc.getUTCDate() !== day
        ) {
            const error = new Error('Provide a valid calendar date.');
            error.statusCode = 400;
            error.errorCode = 'INVALID_DATE';
            throw error;
        }

        const workerProfile = await WorkerProfile.findOne({
            $or: [{ userId: workerId }, { _id: workerId }],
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

        if (workerProfile.verificationStatus !== 'APPROVED' && workerProfile.verificationStatus !== 'ACTIVE') {
            const error = new Error('Worker is currently not approved for bookings.');
            error.statusCode = 409;
            error.errorCode = 'WORKER_NOT_APPROVED';
            throw error;
        }

        if (serviceCategoryId) {
            const allWorkerCategories = [
                ...(workerProfile.serviceCategoryIds || []).map((id) => id.toString()),
                ...(workerProfile.serviceIds || []).map((id) => id.toString()),
                workerProfile.primaryServiceCategoryId ? workerProfile.primaryServiceCategoryId.toString() : null,
            ].filter(Boolean);

            if (!allWorkerCategories.includes(serviceCategoryId.toString())) {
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

        let unavailableReason = null;
        let serviceAreaDiagnostic = null;
        if (bookingType === 'INSTANT' && !workerProfile.isOnline) {
            unavailableReason = 'WORKER_OFFLINE';
        } else if (serviceLocation) {
            serviceAreaDiagnostic = this.getServiceAreaDiagnostic(workerProfile, serviceLocation);
            if (!serviceAreaDiagnostic.valid) {
                unavailableReason = 'WORKER_OUT_OF_SERVICE_AREA';
            }
        } else if (bookingType === 'INSTANT') {
            unavailableReason = 'SERVICE_LOCATION_REQUIRED';
        }

        if (serviceAreaDiagnostic && !serviceAreaDiagnostic.valid) {
            console.warn('[WORKER_AVAILABILITY_DIAGNOSTIC]', {
                workerId: String(resolvedWorkerUserId),
                serviceAreaMode: serviceAreaDiagnostic.mode,
                configuredServiceCenter: serviceAreaDiagnostic.configuredServiceCenter,
                customerLatitude: serviceAreaDiagnostic.customerLatitude,
                customerLongitude: serviceAreaDiagnostic.customerLongitude,
                distanceKm: serviceAreaDiagnostic.distanceKm,
                configuredRadiusKm: serviceAreaDiagnostic.allowedRadiusKm,
                workerLatitude: serviceAreaDiagnostic.workerLatitude,
                workerLongitude: serviceAreaDiagnostic.workerLongitude,
                workerRadiusKm: serviceAreaDiagnostic.workerRadiusKm,
                rejectionReason: serviceAreaDiagnostic.rejectionReason,
                scheduleAvailabilityResult: unavailableReason || null,
            });
        }

        const targetTimeZone = workerProfile.timezone || 'Asia/Kolkata';
        const noonUtc = getUtcDateForZoneTime(year, month, day, 12, 0, 0, targetTimeZone);
        const dateParts = getZonedParts(noonUtc, targetTimeZone);
        const dayOfWeek = WEEKDAYS[dateParts.weekday];
        const bufferMinutes = Number.isFinite(workerProfile.bufferMinutes)
            ? workerProfile.bufferMinutes
            : 30;
        const bufferMs = bufferMinutes * 60 * 1000;

        const targetDateStr = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
        const hasLeave = (workerProfile.leaveDates || []).some((ld) => {
            const leaveParts = getZonedParts(new Date(ld), targetTimeZone);
            return `${leaveParts.year}-${leaveParts.month}-${leaveParts.day}` === targetDateStr;
        });

        if (hasLeave) {
            return {
                workerId: String(resolvedWorkerUserId),
                date: targetDateStr,
                timezone: targetTimeZone,
                slotDurationHours,
                bufferMinutes,
                unavailableReason: 'WORKER_ON_LEAVE',
                slots: [],
            };
        }

        const dayRanges = getDayWorkingRanges(workerProfile, dayOfWeek);
        if (dayRanges.length === 0) {
            return {
                workerId: String(resolvedWorkerUserId),
                date: targetDateStr,
                timezone: targetTimeZone,
                slotDurationHours,
                bufferMinutes,
                unavailableReason: 'WORKER_NOT_WORKING_TODAY',
                slots: [],
            };
        }

        const rawWindows = this.generateHourlySlotWindows(dayRanges, lotDurationHoursNormalized);
        if (rawWindows.length === 0) {
            return {
                workerId: String(resolvedWorkerUserId),
                date: targetDateStr,
                timezone: targetTimeZone,
                slotDurationHours,
                bufferMinutes,
                unavailableReason: 'NO_COMPLETE_SLOTS',
                slots: [],
            };
        }

        const firstStart = getUtcDateForZoneTime(
            year,
            month,
            day,
            Math.floor(rawWindows[0].startMin / 60),
            rawWindows[0].startMin % 60,
            0,
            targetTimeZone
        );
        const lastEnd = getUtcDateForZoneTime(
            year,
            month,
            day,
            Math.floor(rawWindows[rawWindows.length - 1].endMin / 60),
            rawWindows[rawWindows.length - 1].endMin % 60,
            0,
            targetTimeZone
        );

        const activeBookings = await Booking.find({
            $and: [
                {
                    $or: [
                        { workerId: resolvedWorkerUserId },
                        { workerId: workerProfile._id },
                    ],
                },
                getAvailabilityBlockingBookingQuery(now),
            ],
            scheduledStart: { $lt: new Date(lastEnd.getTime() + bufferMs) },
            scheduledEnd: { $gt: new Date(firstStart.getTime() - bufferMs) },
        }).select('scheduledStart scheduledEnd bookingStatus');

        let sharedPricePreview = null;
        if (serviceCategoryId) {
            try {
                const firstWin = rawWindows[0];
                const sampleStart = getUtcDateForZoneTime(
                    year,
                    month,
                    day,
                    Math.floor(firstWin.startMin / 60),
                    firstWin.startMin % 60,
                    0,
                    targetTimeZone
                );
                const sampleEnd = getUtcDateForZoneTime(
                    year,
                    month,
                    day,
                    Math.floor(firstWin.endMin / 60),
                    firstWin.endMin % 60,
                    0,
                    targetTimeZone
                );
                sharedPricePreview = await PricingService.calculatePrice({
                    workerId: resolvedWorkerUserId,
                    serviceCategoryId,
                    scheduledStart: sampleStart,
                    scheduledEnd: sampleEnd,
                    pricingType: 'HOURLY',
                });
            } catch {
                sharedPricePreview = null;
            }
        }

        const slots = rawWindows.map((win) => {
            const slotStart = getUtcDateForZoneTime(
                year,
                month,
                day,
                Math.floor(win.startMin / 60),
                win.startMin % 60,
                0,
                targetTimeZone
            );
            const slotEnd = getUtcDateForZoneTime(
                year,
                month,
                day,
                Math.floor(win.endMin / 60),
                win.endMin % 60,
                0,
                targetTimeZone
            );
            const lotEnd = getUtcDateForZoneTime(
                year,
                month,
                day,
                Math.floor(win.lotEndMin / 60),
                win.lotEndMin % 60,
                0,
                targetTimeZone
            );

            const isPast = slotStart.getTime() < now.getTime() + 60000;
            const isBlocked = (workerProfile.blockedRanges || []).some((br) => {
                const bStart = new Date(br.start).getTime();
                const bEnd = new Date(br.end).getTime();
                return slotStart.getTime() < bEnd && lotEnd.getTime() > bStart;
            });

            const bufferedStartMs = slotStart.getTime() - bufferMs;
            const bufferedEndMs = lotEnd.getTime() + bufferMs;
            const hasBookingConflict = activeBookings.some((booking) => {
                const bStart = new Date(booking.scheduledStart).getTime();
                const bEnd = new Date(booking.scheduledEnd).getTime();
                return bStart < bufferedEndMs && bEnd > bufferedStartMs;
            });

            const status = unavailableReason || isPast || isBlocked
                ? 'UNAVAILABLE'
                : hasBookingConflict
                    ? 'BUSY'
                    : 'AVAILABLE';
            const available = status === 'AVAILABLE';
            let reason;
            if (unavailableReason === 'WORKER_OFFLINE') reason = 'Worker is offline for instant booking';
            else if (unavailableReason === 'WORKER_OUT_OF_SERVICE_AREA') reason = 'Worker does not serve the selected service location';
            else if (unavailableReason === 'SERVICE_LOCATION_REQUIRED') reason = 'Select your service location to check availability';
            else if (isPast) reason = 'Time has already passed';
            else if (isBlocked) reason = 'Worker has blocked this time slot';
            else if (hasBookingConflict) reason = 'Already booked or within buffer window';

            return {
                time: win.startTime,
                endTime: win.endTime,
                label: win.label,
                startIso: slotStart.toISOString(),
                endIso: slotEnd.toISOString(),
                lotEndIso: lotEnd.toISOString(),
                lotDurationHours: lotDurationHoursNormalized,
                durationHours: 1,
                available,
                status,
                isPast,
                reason,
                reasonCode: unavailableReason || (isPast ? 'PAST_SLOT' : isBlocked ? 'WORKER_BLOCKED' : hasBookingConflict ? 'SLOT_UNAVAILABLE' : undefined),
                pricePreview: available ? sharedPricePreview : undefined,
            };
        });

        return {
            workerId: String(resolvedWorkerUserId),
            date: targetDateStr,
            timezone: targetTimeZone,
            slotDurationHours,
            bufferMinutes,
            unavailableReason,
            slots,
        };
    }

    static async getWorkerInstantBusyStatusMap(workerIds = [], now = new Date()) {
        const cleanIds = workerIds.filter(Boolean);
        const busyWorkerIds = new Set();
        if (cleanIds.length === 0) return busyWorkerIds;

        const windowEnd = new Date(now.getTime() + 2 * 60 * 60 * 1000);
        const defaultBufferMs = 30 * 60 * 1000;
        const activeBookings = await Booking.find({
            $and: [
                { workerId: { $in: cleanIds } },
                getAvailabilityBlockingBookingQuery(now),
            ],
        }).select('workerId bookingType bookingStatus status serviceStatus serviceProgress completedAt paymentStatus expiresAt scheduledStart scheduledEnd');

        for (const booking of activeBookings) {
            const bStart = booking.scheduledStart ? new Date(booking.scheduledStart).getTime() : 0;
            const bEnd = booking.scheduledEnd ? new Date(booking.scheduledEnd).getTime() : 0;
            const bookingStatus = getCanonicalBookingStatus(booking, now);
            const isInstantOrInProgress =
                booking.bookingType === 'INSTANT' ||
                ['ACCEPTED', 'CONFIRMED', 'WORKER_EN_ROUTE', 'ARRIVED', 'STARTED', 'IN_PROGRESS'].includes(bookingStatus);
            const overlapsNow =
                bStart < windowEnd.getTime() + defaultBufferMs &&
                bEnd > now.getTime() - defaultBufferMs;
            if (isInstantOrInProgress || overlapsNow) {
                busyWorkerIds.add(String(booking.workerId));
            }
        }
        return busyWorkerIds;
    }

    static isWithinServiceArea(workerProfile, serviceLocation = {}) {
        return this.getServiceAreaDiagnostic(workerProfile, serviceLocation).valid;
    }

    static getServiceAreaDiagnostic(workerProfile, serviceLocation = {}) {
        const [workerLongitude, workerLatitude] = workerProfile.location?.coordinates || [];
        const { latitude, longitude } = serviceLocation;
        const mode = getServiceAreaMode();
        const configuredRadiusKm = PLATFORM_SERVICE_AREA.radiusKm;
        const configuredServiceCenter = {
            name: PLATFORM_SERVICE_AREA.name,
            latitude: PLATFORM_SERVICE_AREA.latitude,
            longitude: PLATFORM_SERVICE_AREA.longitude,
        };
        const workerRadiusKm = Number.isFinite(workerProfile.serviceRadiusKm)
            ? workerProfile.serviceRadiusKm
            : Number.isFinite(workerProfile.workRadiusKm)
                ? workerProfile.workRadiusKm
                : configuredRadiusKm;
        const hasCustomerCoords = isValidLatLng(latitude, longitude);
        const hasWorkerCoords = isValidLatLng(workerLatitude, workerLongitude);

        if (mode === 'CUSTOMER_CENTERED') {
            if (hasCustomerCoords && hasWorkerCoords) {
                const distanceKm = calculatePlatformDistanceKm(
                    Number(workerLatitude),
                    Number(workerLongitude),
                    Number(latitude),
                    Number(longitude)
                );
                const valid = distanceKm <= configuredRadiusKm;
                return {
                    valid,
                    mode,
                    configuredServiceCenter,
                    workerLatitude: Number(workerLatitude),
                    workerLongitude: Number(workerLongitude),
                    customerLatitude: Number(latitude),
                    customerLongitude: Number(longitude),
                    distanceKm: Number(distanceKm.toFixed(3)),
                    workerRadiusKm,
                    allowedRadiusKm: configuredRadiusKm,
                    rejectionReason: valid ? null : 'OUT_OF_CUSTOMER_CENTERED_RADIUS',
                };
            }
            return {
                valid: false,
                mode,
                configuredServiceCenter,
                workerLatitude: hasWorkerCoords ? Number(workerLatitude) : null,
                workerLongitude: hasWorkerCoords ? Number(workerLongitude) : null,
                customerLatitude: hasCustomerCoords ? Number(latitude) : null,
                customerLongitude: hasCustomerCoords ? Number(longitude) : null,
                distanceKm: null,
                workerRadiusKm,
                allowedRadiusKm: configuredRadiusKm,
                rejectionReason: !hasCustomerCoords ? 'INVALID_OR_MISSING_CUSTOMER_COORDINATES' : 'WORKER_LOCATION_UNAVAILABLE',
            };
        }

        // FIXED_CENTER mode: authoritative 40 KM platform coverage from Rajouri Garden, New Delhi.
        if (hasCustomerCoords) {
            const distanceKm = calculatePlatformDistanceKm(
                PLATFORM_SERVICE_AREA.latitude,
                PLATFORM_SERVICE_AREA.longitude,
                Number(latitude),
                Number(longitude)
            );
            const valid = distanceKm <= configuredRadiusKm;
            return {
                valid,
                mode,
                configuredServiceCenter,
                workerLatitude: hasWorkerCoords ? Number(workerLatitude) : null,
                workerLongitude: hasWorkerCoords ? Number(workerLongitude) : null,
                customerLatitude: Number(latitude),
                customerLongitude: Number(longitude),
                distanceKm: Number(distanceKm.toFixed(3)),
                workerRadiusKm,
                allowedRadiusKm: configuredRadiusKm,
                rejectionReason: valid ? null : 'OUT_OF_PLATFORM_SERVICE_AREA',
            };
        }

        if (latitude !== undefined || longitude !== undefined) {
            return {
                valid: false,
                mode,
                configuredServiceCenter,
                workerLatitude: hasWorkerCoords ? Number(workerLatitude) : null,
                workerLongitude: hasWorkerCoords ? Number(workerLongitude) : null,
                customerLatitude: Number.isFinite(Number(latitude)) ? Number(latitude) : null,
                customerLongitude: Number.isFinite(Number(longitude)) ? Number(longitude) : null,
                distanceKm: null,
                workerRadiusKm,
                allowedRadiusKm: configuredRadiusKm,
                rejectionReason: 'INVALID_CUSTOMER_COORDINATES',
            };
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
        const valid = Boolean(postalCodeMatches || cityMatches);
        return {
            valid,
            mode,
            configuredServiceCenter,
            workerLatitude: hasWorkerCoords ? Number(workerLatitude) : null,
            workerLongitude: hasWorkerCoords ? Number(workerLongitude) : null,
            customerLatitude: null,
            customerLongitude: null,
            distanceKm: null,
            workerRadiusKm,
            allowedRadiusKm: configuredRadiusKm,
            rejectionReason: valid ? null : 'CUSTOMER_LOCATION_OUTSIDE_CITY_OR_POSTAL_CODE',
        };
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
