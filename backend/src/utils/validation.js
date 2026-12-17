import { z } from 'zod';

const sanitizePlainText = (val) => String(val || '').replace(/<[^>]*>/g, '').trim();

export const registerSchema = z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters'),
    email: z.string().trim().email('Invalid email address').transform(value => value.toLowerCase()),
    phone: z.string().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits'),
    password: z.string().min(8, 'Password must be at least 8 characters').regex(/[A-Za-z]/, 'Password must contain a letter').regex(/\d/, 'Password must contain a number'),
    role: z.enum(['CUSTOMER', 'WORKER', 'COMPANY']).default('CUSTOMER'),
    driverType: z.enum(['AGENCY', 'SOLO']).optional(),
    companyId: z.string().trim().optional().nullable(),
});

export const loginSchema = z.object({
    email: z.string().trim().email('Invalid email address').transform(value => value.toLowerCase()).optional(),
    phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits').optional(),
    password: z.string().min(1, 'Password is required'),
    requiredRole: z.enum(['CUSTOMER', 'WORKER', 'STAFF']).optional(),
}).refine(credentials => Boolean(credentials.email) !== Boolean(credentials.phone), {
    message: 'Enter an email address or phone number.',
    path: ['email'],
});

export const workerOnboardingSchema = z.object({
    serviceCategoryIds: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID')).min(1, 'Select at least one category'),
    serviceSubcategoryIds: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid subcategory ID')).optional(),
    skills: z.array(z.string()).min(1, 'Add at least one skill'),
    experienceYears: z.number().min(0, 'Experience years cannot be negative'),
    bio: z.string().min(10, 'Bio must be at least 10 characters'),
    languages: z.array(z.string()).min(1, 'Select at least one language'),
    hourlyRate: z.number().min(0, 'Hourly rate must be positive'),
    dailyRate: z.number().min(0, 'Daily rate must be positive'),
    minimumBookingDuration: z.number().min(1, 'Minimum booking duration is 1 hour'),
    serviceRadiusKm: z.number().min(1, 'Service radius must be at least 1 km'),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    dob: z.string().refine((val) => {
        const dobDate = new Date(val);
        const today = new Date();
        let age = today.getFullYear() - dobDate.getFullYear();
        const m = today.getMonth() - dobDate.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < dobDate.getDate())) {
            age--;
        }
        return age >= 18;
    }, 'Worker must be at least 18 years old'),
    documents: z.array(z.object({
        documentType: z.enum([
            'AADHAAR',
            'PAN',
            'DRIVING_LICENSE',
            'ADDRESS_PROOF',
            'POLICE_VERIFICATION',
            'EXPERIENCE_CERTIFICATE',
            'OTHER',
        ]),
        documentNumber: z.string().min(4, 'Document number too short'),
        frontFile: z.string().min(1, 'Front side document image is required'),
        backFile: z.string().optional(),
    })).min(1, 'At least one identification document must be submitted'),
});

const serviceLocationSchema = z.object({
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    city: z.string().trim().optional(),
    state: z.string().trim().optional(),
    postalCode: z.string().trim().optional(),
});

const hasServiceLocation = (location) =>
    Boolean(
        location &&
        (
            (location.latitude !== undefined && location.longitude !== undefined) ||
            location.city ||
            location.postalCode
        )
    );

export const availabilityCheckSchema = z.object({
    workerId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid worker ID'),
    serviceCategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID').optional(),
    scheduledStart: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid start date'),
    scheduledEnd: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid end date'),
    pricingType: z.enum(['FIXED', 'HOURLY', 'DAILY']).optional().default('HOURLY'),
    bookingType: z.enum(['INSTANT', 'SCHEDULED']).optional().default('SCHEDULED'),
    serviceLocation: serviceLocationSchema.optional(),
}).superRefine((data, context) => {
    if (data.bookingType === 'INSTANT' && !hasServiceLocation(data.serviceLocation)) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serviceLocation'],
            message: 'A service location is required for instant availability.',
        });
    }
});

export const addressSnapshotSchema = z.object({
    houseNumber: z.string().min(1, 'House or flat number is required'),
    street: z.string().min(2, 'Street or locality is required'),
    locality: z.string().optional(),
    landmark: z.string().optional(),
    city: z.string().min(2, 'City is required'),
    state: z.string().min(2, 'State is required'),
    pincode: z.string().regex(/^\d{6}$/, 'PIN code must be exactly 6 digits'),
    addressType: z.enum(['HOME', 'OFFICE', 'OTHER']).optional().default('HOME'),
    instructions: z.string().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    source: z.enum(['GPS', 'MANUAL']).optional().default('MANUAL'),
});

export const bookingCreateSchema = z.object({
    workerId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid worker ID'),
    serviceCategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID').optional(),
    serviceId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID').optional(),
    subcategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid subcategory ID').optional(),
    workDescription: z.string().transform(sanitizePlainText).pipe(z.string().max(2000)).optional(),
    serviceAddress: z.string().min(5, 'Address must be detailed').optional(),
    address: z.string().optional(),
    addressSnapshot: addressSnapshotSchema.optional(),
    scheduledStart: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid start date'),
    scheduledEnd: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid end date'),
    bookingDate: z.string().optional(),
    bookingTime: z.string().optional(),
    pricingType: z.enum(['FIXED', 'HOURLY', 'DAILY']).optional().default('HOURLY'),
    bookingType: z.enum(['INSTANT', 'SCHEDULED']).optional().default('SCHEDULED'),
    paymentMethod: z.enum(['ONLINE', 'RAZORPAY', 'CASH']).transform((method) => method === 'RAZORPAY' ? 'ONLINE' : method).optional().default('ONLINE'),
    customerNotes: z.string().optional(),
    couponCode: z.string().optional(),
    quoteId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid quote ID').optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
}).refine((data) => data.serviceCategoryId || data.serviceId, {
    message: 'serviceCategoryId or serviceId is required',
    path: ['serviceCategoryId'],
});

export const bookingPaymentMethodSchema = z.object({
    paymentMethod: z.enum(['ONLINE', 'RAZORPAY', 'CASH'])
        .transform((method) => method === 'RAZORPAY' ? 'ONLINE' : method),
});

export const bookingCancelSchema = z.object({
    reason: z.string().min(3, 'Cancellation reason is required'),
});

export const bookingRejectSchema = z.object({
    reason: z.string().min(3, 'Rejection reason is required'),
});

export const customWorkCreateSchema = z.object({
    serviceCategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID'),
    customWorkTitle: z.string().transform(sanitizePlainText).pipe(
        z.string().min(3, 'Work title must be at least 3 characters').max(120, 'Work title must be under 120 characters')
    ),
    customWorkDescription: z.string().transform(sanitizePlainText).pipe(
        z.string().min(10, 'Work description must be at least 10 characters').max(2000, 'Work description must be under 2000 characters')
    ),
    serviceAddress: z.string().transform(sanitizePlainText).pipe(
        z.string().min(5, 'Work location/address must be at least 5 characters').max(300)
    ),
    subcategoryName: z.string().transform(sanitizePlainText).pipe(z.string().max(120)).optional(),
    preferredDate: z.string().trim().optional(),
    preferredTime: z.string().trim().optional(),
    scheduledStart: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid start date').optional(),
    scheduledEnd: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid end date').optional(),
    budget: z.union([z.number(), z.string()]).optional().transform((val) => {
        if (val === undefined || val === null || val === '') return undefined;
        const n = Number(val);
        return Number.isFinite(n) ? n : NaN;
    }).refine((val) => val === undefined || (!Number.isNaN(val) && val >= 0 && val <= 1000000), {
        message: 'Budget must be a valid positive amount',
    }),
    attachments: z.array(z.string().trim().max(500)).max(5).optional(),
});

export const bookingDisputeSchema = z.object({
    reason: z.string().min(5, 'Dispute reason must be detailed'),
});

export const bookingOverrideSchema = z.object({
    status: z.enum([
        'REQUESTED', 'PAYMENT_PENDING', 'PAID', 'ACCEPTED', 'REJECTED',
        'CONFIRMED', 'WORKER_EN_ROUTE', 'STARTED', 'COMPLETION_REQUESTED',
        'COMPLETED', 'CANCELLED', 'DISPUTED', 'REFUNDED'
    ]),
    reason: z.string().min(5, 'Override reason is mandatory for admin actions'),
});

export const reviewCreateSchema = z.object({
    bookingId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid booking ID'),
    rating: z.number().min(1).max(5),
    reviewText: z.string().min(5, 'Review must be at least 5 characters'),
});

export const adminVerifyWorkerSchema = z.object({
    action: z.enum(['APPROVED', 'REJECTED', 'MORE_INFO_REQUIRED', 'SUSPENDED']),
    reason: z.string().min(3, 'Reason is mandatory for verification changes'),
});

export const categoryCreateSchema = z.object({
    name: z.string().min(2, 'Name must be at least 2 characters'),
    description: z.string().min(5, 'Description required'),
    icon: z.string().default('wrench'),
    image: z.string().optional(),
    requiredDocuments: z.array(z.string()).default(['AADHAAR']),
    requiredSkills: z.array(z.string()).optional(),
    minimumExperience: z.number().default(0),
    defaultCommission: z.number().min(0).max(100).default(10),
    minimumBookingDuration: z.number().default(1),
    durationHours: z.number().default(2),
    price: z.number().min(0).default(499),
    cancellationRules: z.string().optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']).default('ACTIVE'),
});

export const categoryUpdateSchema = categoryCreateSchema.partial();

const subcategoryFields = {
    name: z.string().transform(sanitizePlainText).pipe(z.string().min(2, 'Name must be at least 2 characters').max(120)),
    description: z.string().transform(sanitizePlainText).pipe(z.string().max(1000)).default(''),
    categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID'),
};

export const subcategoryCreateSchema = z.object({
    ...subcategoryFields,
    basePrice: z.coerce.number().min(0).default(0),
    pricingType: z.enum(['FIXED', 'HOURLY', 'DAILY']).default('HOURLY'),
    currency: z.string().trim().toUpperCase().default('INR'),
    minimumDuration: z.coerce.number().int().min(1).default(1),
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

export const subcategoryUpdateSchema = z.object({
    name: subcategoryFields.name.optional(),
    description: subcategoryFields.description.optional(),
    categoryId: subcategoryFields.categoryId.optional(),
    basePrice: z.coerce.number().min(0).optional(),
    pricingType: z.enum(['FIXED', 'HOURLY', 'DAILY']).optional(),
    currency: z.string().trim().toUpperCase().optional(),
    minimumDuration: z.coerce.number().int().min(1).optional(),
});

export const commissionRuleCreateSchema = z.object({
    name: z.string().min(3, 'Rule name is required'),
    serviceCategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid category ID').optional().nullable(),
    workerId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid worker ID').optional().nullable(),
    percentage: z.number().min(0).max(100),
    fixedAmount: z.number().default(0),
    minimumCommission: z.number().default(0),
    maximumCommission: z.number().optional().nullable(),
    priority: z.number().min(1).max(3),
    effectiveFrom: z.string().refine((val) => !isNaN(Date.parse(val)), 'Invalid effective date'),
    effectiveUntil: z.string().optional().nullable().refine((val) => !val || !isNaN(Date.parse(val)), 'Invalid expiry date'),
});

export const isValidCalendarDate = (value) => {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
        return false;
    }
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year
        && dt.getUTCMonth() === month - 1
        && dt.getUTCDate() === day
    );
};

export const getKycCalendarDate = (value) => {
    if (value === undefined || value === null) return null;
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return undefined;
        const calendarDate = value.toISOString().slice(0, 10);
        return isValidCalendarDate(calendarDate) ? calendarDate : undefined;
    }

    if (typeof value !== 'string') return undefined;
    const calendarDate = value.trim();
    if (!calendarDate) return null;
    return isValidCalendarDate(calendarDate) ? calendarDate : undefined;
};

export const validateKycDocumentDateFields = ({ issueDate, expiryDate }) => {
    const trimmedIssue = issueDate !== undefined && issueDate !== null ? String(issueDate).trim() : '';
    const trimmedExpiry = expiryDate !== undefined && expiryDate !== null ? String(expiryDate).trim() : '';

    if (trimmedIssue && !isValidCalendarDate(trimmedIssue)) {
        return 'Issue date must be a valid calendar date in YYYY-MM-DD format.';
    }
    if (trimmedExpiry && !isValidCalendarDate(trimmedExpiry)) {
        return 'Expiry date must be a valid calendar date in YYYY-MM-DD format.';
    }
    if (trimmedIssue && trimmedExpiry && trimmedIssue > trimmedExpiry) {
        return 'Expiry date cannot be earlier than the issue date.';
    }
    return null;
};
