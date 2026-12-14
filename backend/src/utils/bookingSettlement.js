const SETTLED_INITIAL_PAYMENT_STATUSES = new Set(['PAID', 'CAPTURED']);

export function isInitialPaymentSettled(paymentStatus) {
    return SETTLED_INITIAL_PAYMENT_STATUSES.has(paymentStatus);
}

export function getSettledIncrementalChargePaise(booking) {
    if (!isInitialPaymentSettled(booking?.paymentStatus)) return null;
    if (booking?.finalBillPaise == null || booking?.totalAmount == null) return null;

    const finalBillPaise = Number(booking.finalBillPaise);
    const initialTotalPaise = Number(booking.totalAmount);
    if (
        !Number.isSafeInteger(finalBillPaise)
        || !Number.isSafeInteger(initialTotalPaise)
        || finalBillPaise < 0
        || initialTotalPaise < 0
    ) {
        return null;
    }

    return Math.max(0, finalBillPaise - initialTotalPaise);
}
