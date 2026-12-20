import { getCanonicalBookingStatus } from './bookingLifecycle.js';
import { getFinalBillingSnapshot } from '../services/WorkTimerService.js';

/**
 * Safe DTO transformations to prevent private data leakage
 */

export const toSafeUserDTO = (user, profile = null) => {
    if (!user) return null;
    const doc = user.toObject ? user.toObject() : user;
    const id = (doc._id || doc.id)?.toString();
    const vStatus = profile?.verificationStatus || doc.verificationStatus || (doc.role === 'WORKER' ? 'NOT_SUBMITTED' : (doc.role === 'COMPANY' ? 'PENDING' : undefined));
    return {
        id,
        _id: id,
        name: doc.name || 'User',
        phone: doc.phone || null,
        email: doc.email || null,
        profileImage: doc.profileImage || null,
        role: doc.role,
        status: doc.status,
        emailVerified: !!doc.emailVerified,
        phoneVerified: !!doc.phoneVerified,
        verificationStatus: vStatus,
        kycStatus: vStatus,
        isKycVerified: vStatus === 'APPROVED' || vStatus === 'VERIFIED',
    };
};

export const toSafeBookingDTO = (booking) => {
    if (!booking) return null;
    const b = booking.toObject ? booking.toObject() : booking;
    const bookingId = (b._id || b.id)?.toString();
    const bookingStatus = getCanonicalBookingStatus(b);
    const finalBillingSnapshot = getFinalBillingSnapshot(b);

    const customer = b.customerId && typeof b.customerId === 'object' ? toSafeUserDTO(b.customerId) : b.customerId;
    const worker = b.workerId && typeof b.workerId === 'object' ? toSafeUserDTO(b.workerId) : b.workerId;
    const category = b.serviceCategoryId && typeof b.serviceCategoryId === 'object'
        ? {
            id: (b.serviceCategoryId._id || b.serviceCategoryId.id)?.toString(),
            _id: (b.serviceCategoryId._id || b.serviceCategoryId.id)?.toString(),
            name: b.serviceCategoryId.name,
            icon: b.serviceCategoryId.icon,
            description: b.serviceCategoryId.description,
        }
        : b.serviceCategoryId;

    return {
        id: bookingId,
        _id: bookingId,
        bookingNumber: b.bookingNumber,
        customer,
        worker,
        category,
        serviceAddress: b.serviceAddress,
        addressSnapshot: b.addressSnapshot,
        scheduledStart: b.scheduledStart,
        scheduledEnd: b.scheduledEnd,
        bookingDate: b.bookingDate,
        bookingTime: b.bookingTime,
        timezone: b.timezone,
        durationMinutes: b.durationMinutes,
        pricingType: b.pricingType,
        bookingType: b.bookingType,
        paymentMethod: b.paymentMethod === 'RAZORPAY' ? 'ONLINE' : (b.paymentMethod || 'ONLINE'),
        paymentMethodSelected: Boolean(b.paymentMethodSelected),
        isCustomWork: Boolean(b.isCustomWork),
        customWorkTitle: b.customWorkTitle || undefined,
        customWorkDescription: b.customWorkDescription || undefined,
        subcategoryId: b.subcategoryId || undefined,
        subcategoryName: b.subcategoryName || undefined,
        workDescription: b.workDescription || undefined,
        customerBudgetPaise: b.customerBudgetPaise ?? undefined,
        customWorkAttachments: Array.isArray(b.customWorkAttachments) ? b.customWorkAttachments : [],

        // Financial values in Paise & Rupee display
        baseAmount: b.baseAmount,
        platformFee: b.platformFee,
        taxAmount: b.taxAmount,
        discountAmount: b.discountAmount,
        totalAmount: b.totalAmount,
        commissionPercentage: b.commissionPercentage,
        commissionAmount: b.commissionAmount,
        workerEarning: b.workerEarning,
        cashCommissionSettlement: b.cashCommissionSettlement || null,
        originalBookingAmountPaise: b.pricingSnapshot?.customerTotalPaise ?? b.totalAmount,
        platformCommissionPaise: b.pricingSnapshot?.commissionAmountPaise ?? b.commissionAmount,
        workerPayoutPaise: b.pricingSnapshot?.workerEarningPaise ?? b.workerEarning,
        pricingSnapshot: b.pricingSnapshot
            ? {
                durationMinutes: b.pricingSnapshot.durationMinutes,
                customerTotalPaise: b.pricingSnapshot.customerTotalPaise,
                rawServiceAmountPaise: b.pricingSnapshot.rawServiceAmountPaise,
                minimumChargeAdjustmentPaise: b.pricingSnapshot.minimumChargeAdjustmentPaise,
                commissionAmountPaise: b.pricingSnapshot.commissionAmountPaise,
                workerEarningPaise: b.pricingSnapshot.workerEarningPaise,
                baseAmountPaise: b.pricingSnapshot.baseAmountPaise,
                platformFeeAmountPaise: b.pricingSnapshot.platformFeeAmountPaise,
                taxAmountPaise: b.pricingSnapshot.taxAmountPaise,
                discountAmountPaise: b.pricingSnapshot.discountAmountPaise,
                taxableAmountPaise: b.pricingSnapshot.taxableAmountPaise,
                serviceAmountAfterDiscountPaise: b.pricingSnapshot.serviceAmountAfterDiscountPaise,
                taxRateBps: b.pricingSnapshot.taxRateBps,
                commissionPercentageBps: b.pricingSnapshot.commissionPercentageBps,
                couponCodeMasked: b.pricingSnapshot.couponCodeMasked,
            }
            : undefined,
        currency: b.currency || 'INR',

        // Statuses
        bookingStatus,
        status: bookingStatus,
        paymentStatus: b.paymentStatus,
        escrowStatus: b.escrowStatus,
        cashCollectedAt: b.cashCollectedAt,
        cashCollectedBy: b.cashCollectedBy,
        cashConfirmedAt: b.cashConfirmedAt,
        cashConfirmedBy: b.cashConfirmedBy,
        onlinePaymentSelectedAt: b.onlinePaymentSelectedAt,
        onlinePaymentSelectedBy: b.onlinePaymentSelectedBy,

        // Notes & Reasons
        customerNotes: b.customerNotes,
        workerNotes: b.workerNotes,
        cancellationReason: b.cancellationReason,
        rejectionReason: b.rejectionReason,

        // Timestamps
        acceptedAt: b.acceptedAt,
        rejectedAt: b.rejectedAt,
        confirmedAt: b.confirmedAt,
        workerEnRouteAt: b.workerEnRouteAt,
        startedAt: b.startedAt,
        completionRequestedAt: b.completionRequestedAt,
        completedAt: b.completedAt,
        cancelledAt: b.cancelledAt,
        expiresAt: b.expiresAt,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        startOtpEligible: ['CONFIRMED', 'ACCEPTED', 'WORKER_EN_ROUTE'].includes(bookingStatus)
            && !b.actualWorkStartedAt
            && !b.startOtpUsedAt,
        startOtpVerified: Boolean(b.startOtpVerifiedAt),
        startOtpExpiresAt: b.startOtpExpiresAt,
        actualWorkStartedAt: b.actualWorkStartedAt,
        actualWorkCompletedAt: b.actualWorkCompletedAt,
        workPausedAt: b.workPausedAt,
        activeWorkDurationSeconds: b.activeWorkDurationSeconds,
        finalBillPaise: finalBillingSnapshot?.finalTotalPaise ?? b.finalBillPaise,
        finalBillingSnapshot,
        overtimeBillBreakdown: b.overtimeBillBreakdown,
        reservedLotDurationMinutes: b.durationMinutes,
        activeWorkingMinutes: b.overtimeBillBreakdown?.activeWorkingMinutes
            ?? (b.activeWorkDurationSeconds != null ? Math.ceil(Number(b.activeWorkDurationSeconds) / 60) : undefined),
        billableDurationMinutes: b.overtimeBillBreakdown?.billableMinutes,
        overtimeMinutes: b.overtimeBillBreakdown?.overtimeMinutes,
        lotOvertimeMinutes: b.overtimeBillBreakdown?.lotOvertimeMinutes,
        finalBillStatus: b.finalBillStatus,
        outstandingBalancePaise: b.outstandingBalancePaise,
        outstandingBalancePaidPaise: b.outstandingBalancePaidPaise,
        outstandingPaymentStatus: b.outstandingPaymentStatus,
    };
};
