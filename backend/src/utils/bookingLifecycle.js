export const ACTIVE_BOOKING_STATUSES = [
    'CREATED',
    'PENDING',
    'REQUESTED',
    'PAYMENT_PENDING',
    'PAID',
    'ASSIGNED',
    'ACCEPTED',
    'CONFIRMED',
    'WORKER_EN_ROUTE',
    'EN_ROUTE',
    'ARRIVED',
    'STARTED',
    'IN_PROGRESS',
    'COMPLETION_REQUESTED',
];

export const AVAILABILITY_BLOCKING_BOOKING_STATUSES = ACTIVE_BOOKING_STATUSES.filter(
    (status) => status !== 'COMPLETION_REQUESTED'
);

export const TERMINAL_BOOKING_STATUSES = [
    'COMPLETED',
    'CANCELLED',
    'REJECTED',
    'EXPIRED',
    'FAILED',
    'DISPUTED',
    'REFUNDED',
];

export const TRACKING_BOOKING_STATUSES = [
    'PAID',
    'ASSIGNED',
    'ACCEPTED',
    'CONFIRMED',
    'WORKER_EN_ROUTE',
    'EN_ROUTE',
    'ARRIVED',
    'STARTED',
    'IN_PROGRESS',
];

const STATUS_FIELDS = [
    'bookingStatus',
    'status',
    'serviceStatus',
    'serviceProgress',
    'serviceProgress.status',
    'serviceProgress.state',
];

const IN_PROGRESS_BOOKING_STATUSES = [
    'ACCEPTED',
    'CONFIRMED',
    'WORKER_EN_ROUTE',
    'EN_ROUTE',
    'ARRIVED',
    'STARTED',
    'IN_PROGRESS',
];

const normalizeStatus = (status) => String(status || '').trim().toUpperCase();

export const getCanonicalBookingStatus = (booking, now = new Date()) => {
    if (!booking) return '';

    const statuses = STATUS_FIELDS
        .map((field) => field.split('.').reduce((value, key) => value?.[key], booking))
        .filter((status) => typeof status === 'string')
        .map(normalizeStatus);

    const terminalStatus = statuses.find((status) => TERMINAL_BOOKING_STATUSES.includes(status));
    if (terminalStatus) return terminalStatus;
    if (booking.completedAt) return 'COMPLETED';
    if (['FAILED', 'EXPIRED', 'REFUNDED'].includes(normalizeStatus(booking.paymentStatus))) {
        return normalizeStatus(booking.paymentStatus);
    }
    if (statuses.includes('COMPLETION_REQUESTED')) return 'COMPLETION_REQUESTED';

    const currentStatus = statuses[0] || statuses.find(Boolean) || '';
    const expiresAt = booking.expiresAt ? new Date(booking.expiresAt).getTime() : NaN;
    if (
        Number.isFinite(expiresAt) &&
        expiresAt <= now.getTime() &&
        ['CREATED', 'PENDING', 'REQUESTED', 'PAYMENT_PENDING', 'PAID'].includes(currentStatus)
    ) {
        return 'EXPIRED';
    }

    return currentStatus;
};

export const syncLegacyBookingStatuses = (booking) => {
    const status = normalizeStatus(booking.bookingStatus);
    if (booking.status) booking.status = status;
    if (booking.serviceStatus) booking.serviceStatus = status;
    if (typeof booking.serviceProgress === 'string') {
        booking.serviceProgress = status;
    } else if (booking.serviceProgress && typeof booking.serviceProgress === 'object') {
        const progress = { ...booking.serviceProgress };
        if (Object.prototype.hasOwnProperty.call(progress, 'status')) progress.status = status;
        if (Object.prototype.hasOwnProperty.call(progress, 'state')) progress.state = status;
        booking.serviceProgress = progress;
        booking.markModified('serviceProgress');
    }
};

const getBookingQueryForStatuses = (statuses, now) => ({
    $and: [
        {
            $or: STATUS_FIELDS.map((field) => ({
                [field]: { $in: statuses },
            })),
        },
        ...STATUS_FIELDS.map((field) => ({
            [field]: { $nin: TERMINAL_BOOKING_STATUSES },
        })),
        { paymentStatus: { $nin: ['FAILED', 'EXPIRED', 'REFUNDED'] } },
        {
            $or: [
                { completedAt: { $exists: false } },
                { completedAt: null },
            ],
        },
        {
            $or: [
                { expiresAt: { $exists: false } },
                { expiresAt: null },
                { expiresAt: { $gt: now } },
            ],
        },
    ],
});

export const getActiveBookingQuery = (now = new Date()) =>
    getBookingQueryForStatuses(ACTIVE_BOOKING_STATUSES, now);

export const getAvailabilityBlockingBookingQuery = (now = new Date()) =>
    ({
        $and: [
            getBookingQueryForStatuses(AVAILABILITY_BLOCKING_BOOKING_STATUSES, now),
            ...STATUS_FIELDS.map((field) => ({
                [field]: { $ne: 'COMPLETION_REQUESTED' },
            })),
        ],
    });

export const getTrackingBookingQuery = (now = new Date()) => ({
    $and: [
        getActiveBookingQuery(now),
        {
            $or: STATUS_FIELDS.map((field) => ({
                [field]: { $in: TRACKING_BOOKING_STATUSES },
            })),
        },
    ],
});

export const getInProgressBookingQuery = () => ({
    $or: STATUS_FIELDS.map((field) => ({
        [field]: { $in: IN_PROGRESS_BOOKING_STATUSES },
    })),
});

export const isBookingTrackingEligible = (booking, now = new Date()) => {
    const status = getCanonicalBookingStatus(booking, now);
    return TRACKING_BOOKING_STATUSES.includes(status);
};

export const getBookingStatusFilter = (status, now = new Date()) => {
    const normalized = normalizeStatus(status);
    if (!normalized || normalized === 'ALL') return {};
    if (normalized === 'ACTIVE') return getActiveBookingQuery(now);
    if (normalized === 'COMPLETED') {
        return {
            $or: [
                ...STATUS_FIELDS.map((field) => ({ [field]: 'COMPLETED' })),
                { completedAt: { $exists: true, $ne: null } },
            ],
        };
    }
    if (normalized === 'FAILED') {
        return {
            $or: [
                ...STATUS_FIELDS.map((field) => ({ [field]: 'FAILED' })),
                { paymentStatus: 'FAILED' },
            ],
        };
    }
    if (normalized === 'EXPIRED') {
        return {
            $or: [
                ...STATUS_FIELDS.map((field) => ({ [field]: 'EXPIRED' })),
                {
                    expiresAt: { $lte: now },
                    bookingStatus: { $in: ['CREATED', 'PENDING', 'REQUESTED', 'PAYMENT_PENDING', 'PAID'] },
                },
            ],
        };
    }

    return {
        $or: STATUS_FIELDS.map((field) => ({ [field]: normalized })),
    };
};
