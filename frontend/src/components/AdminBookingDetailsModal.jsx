import React, { useEffect, useState } from 'react';
import { AlertCircle, Briefcase, Calendar, Clock, CreditCard, MapPin, User, X } from 'lucide-react';
import api from '../utils/api';

const valueOrFallback = (value) => {
    if (value === undefined || value === null || value === '') return 'Not provided';
    return String(value);
};

const formatDateTime = (value) => {
    if (!value) return 'Not provided';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Not provided' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
};

const formatMoney = (paise, currency = 'INR') => {
    if (paise === undefined || paise === null || !Number.isFinite(Number(paise))) return 'Not provided';
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: currency || 'INR',
        maximumFractionDigits: 2,
    }).format(Number(paise) / 100);
};

const getId = (value) => value?.id || value?._id || value || null;

const Section = ({ title, icon: Icon, children, className = '' }) => (
    <section className={`rounded-2xl border border-[#FEF3C7] bg-white p-4 sm:p-5 ${className}`}>
        <h3 className="mb-4 flex items-center gap-2 text-sm font-black text-[#1C1917]">
            <Icon className="h-4 w-4 text-[#F97316]" />
            {title}
        </h3>
        {children}
    </section>
);

const Detail = ({ label, value }) => (
    <div className="min-w-0">
        <dt className="text-[10px] font-bold uppercase tracking-wide text-[#78716C]">{label}</dt>
        <dd className="mt-1 break-words text-xs font-semibold text-[#1C1917]">{valueOrFallback(value)}</dd>
    </div>
);

export const AdminBookingDetailsModal = ({ bookingId, onClose }) => {
    const [details, setDetails] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [retryCount, setRetryCount] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        setDetails(null);

        api.get(`/v1/bookings/admin/${bookingId}`, { signal: controller.signal })
            .then((response) => {
                if (!response.data?.success || !response.data.booking) {
                    throw new Error(response.data?.message || 'Booking details are unavailable.');
                }
                setDetails(response.data);
            })
            .catch((requestError) => {
                if (!controller.signal.aborted) {
                    setError(requestError.response?.data?.message || requestError.message || 'Unable to load booking details.');
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [bookingId, retryCount]);

    const booking = details?.booking;
    const customer = booking?.customer;
    const worker = booking?.worker;
    const category = booking?.category;
    const transactions = details?.paymentTransactions || [];
    const paymentOrders = details?.paymentOrders || [];
    const address = booking?.addressSnapshot || {};
    const location = details?.latestLocation;
    const paymentMethods = [...new Set(transactions.map((transaction) => transaction.method).filter(Boolean))].join(', ');
    const paymentIds = [
        ...transactions.map((transaction) => [transaction.transactionNumber, transaction.providerPaymentId].filter(Boolean).join(' / ')),
        ...paymentOrders.map((order) => [order.orderNumber, order.providerOrderId].filter(Boolean).join(' / ')),
    ].filter(Boolean).join(', ');
    const totalAmount = booking?.totalAmount != null
        ? formatMoney(booking.totalAmount, booking.currency)
        : booking?.customerBudgetPaise != null
            ? `Budget: ${formatMoney(booking.customerBudgetPaise, booking.currency)}`
            : null;
    const coordinates = [
        address.latitude != null && address.longitude != null
            ? `Address: ${address.latitude}, ${address.longitude}`
            : null,
        location?.latitude != null && location?.longitude != null
            ? `Latest: ${location.latitude}, ${location.longitude}`
            : null,
    ].filter(Boolean).join(' · ');

    return (
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-2 sm:p-6"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-booking-details-title"
                className="flex max-h-[96vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[#FEF3C7] bg-[#FFFDF5] shadow-2xl"
            >
                <header className="flex items-start justify-between gap-4 border-b border-[#FEF3C7] px-4 py-4 sm:px-6">
                    <div>
                        <div className="flex items-center gap-2 text-[#F97316]">
                            <Calendar className="h-4 w-4" />
                            <span className="text-[10px] font-black uppercase tracking-widest">Admin · All Bookings</span>
                        </div>
                        <h2 id="admin-booking-details-title" className="mt-1 text-lg font-black text-[#1C1917]">
                            Booking Details
                        </h2>
                        {booking && (
                            <p className="mt-0.5 text-xs text-[#78716C]">
                                #{valueOrFallback(booking.bookingNumber)} · {booking._id || booking.id}
                            </p>
                        )}
                    </div>
                    <button
                        type="button"
                        aria-label="Close booking details"
                        onClick={onClose}
                        className="rounded-full p-2 text-[#78716C] transition hover:bg-white hover:text-[#1C1917]"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </header>

                <div className="flex-1 overflow-y-auto p-3 sm:p-6">
                    {loading ? (
                        <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-xs font-bold text-[#78716C]">
                            <span className="h-8 w-8 animate-spin rounded-full border-3 border-[#F97316] border-t-transparent" />
                            Loading booking details...
                        </div>
                    ) : error ? (
                        <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-center">
                            <AlertCircle className="h-8 w-8 text-red-500" />
                            <p className="max-w-lg text-sm font-semibold text-red-700">{error}</p>
                            <button
                                type="button"
                                onClick={() => setRetryCount((count) => count + 1)}
                                className="rounded-xl bg-[#F97316] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#EA580C]"
                            >
                                Retry
                            </button>
                        </div>
                    ) : !booking ? (
                        <p className="p-8 text-center text-sm text-[#78716C]">Booking details are unavailable.</p>
                    ) : (
                        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
                            <Section title="Booking Information" icon={Calendar}>
                                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Detail label="Booking number" value={booking.bookingNumber} />
                                    <Detail label="Booking ID" value={booking._id || booking.id} />
                                    <Detail label="Booking type" value={booking.bookingType} />
                                    <Detail label="Service category" value={category?.name} />
                                    <Detail label="Booking status" value={booking.bookingStatus} />
                                    <Detail label="Created" value={formatDateTime(booking.createdAt)} />
                                    <Detail label="Scheduled start" value={formatDateTime(booking.scheduledStart)} />
                                    <Detail label="Scheduled end" value={formatDateTime(booking.scheduledEnd)} />
                                    <Detail label="Duration" value={booking.durationMinutes != null ? `${booking.durationMinutes} minutes` : null} />
                                    <Detail label="Reserved LOT duration" value={booking.reservedLotDurationMinutes != null ? `${booking.reservedLotDurationMinutes} minutes` : (booking.durationMinutes != null ? `${booking.durationMinutes} minutes` : null)} />
                                    <Detail label="Actual active working duration" value={booking.activeWorkingMinutes != null ? `${booking.activeWorkingMinutes} minutes` : (booking.activeWorkDurationSeconds != null ? `${Math.ceil(booking.activeWorkDurationSeconds / 60)} minutes` : null)} />
                                    <Detail label="Billable duration" value={booking.billableDurationMinutes != null ? `${booking.billableDurationMinutes} minutes` : null} />
                                    <Detail label="Overtime duration" value={booking.lotOvertimeMinutes != null ? `${booking.lotOvertimeMinutes} minutes beyond LOT` : (booking.overtimeMinutes != null ? `${booking.overtimeMinutes} minutes beyond grace` : null)} />
                                    <Detail label="Final bill" value={booking.finalBillPaise != null ? formatMoney(booking.finalBillPaise, booking.currency) : null} />
                                    <Detail label="Description" value={booking.customWorkDescription || booking.customWorkTitle} />
                                    <Detail label="Customer notes" value={booking.customerNotes} />
                                    <Detail label="Worker notes" value={booking.workerNotes} />
                                </dl>
                            </Section>

                            <Section title="Customer Details" icon={User}>
                                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Detail label="Name" value={customer?.name} />
                                    <Detail label="Email" value={customer?.email} />
                                    <Detail label="Phone" value={customer?.phone} />
                                    <Detail label="Customer ID" value={getId(customer)} />
                                </dl>
                            </Section>

                            <Section title="Worker Details" icon={Briefcase}>
                                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Detail label="Name" value={worker?.name} />
                                    <Detail label="Email" value={worker?.email} />
                                    <Detail label="Phone" value={worker?.phone} />
                                    <Detail label="Worker ID" value={getId(worker)} />
                                    <Detail label="Assigned worker status" value={worker?.status} />
                                </dl>
                            </Section>

                            <Section title="Payment Details" icon={CreditCard}>
                                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Detail label="Total amount / budget" value={totalAmount} />
                                    <Detail label="Payment status" value={booking.paymentStatus} />
                                    <Detail label="Payment method" value={paymentMethods || (booking.paymentMethod === 'CASH' ? 'CASH' : booking.paymentMethod === 'ONLINE' ? 'ONLINE / UPI' : 'Not recorded')} />
                                    <Detail label="Transaction / payment ID" value={paymentIds} />
                                    <Detail label="Commission" value={formatMoney(booking.commissionAmount, booking.currency)} />
                                    <Detail label="Commission rate" value={booking.commissionPercentage != null ? `${booking.commissionPercentage}%` : null} />
                                    <Detail label="Platform fee" value={formatMoney(booking.platformFee, booking.currency)} />
                                    <Detail label="Tax" value={formatMoney(booking.taxAmount, booking.currency)} />
                                </dl>
                                {transactions.length > 0 && (
                                    <div className="mt-4 space-y-2 border-t border-[#FEF3C7] pt-3">
                                        {transactions.map((transaction) => (
                                            <div key={transaction._id} className="rounded-xl bg-[#FFFDF5] p-3 text-[11px] text-[#57534E]">
                                                <span className="font-bold text-[#1C1917]">{transaction.status || 'Payment'}</span>
                                                {' · '}{transaction.provider || 'Provider not provided'}
                                                {' · '}{formatMoney(transaction.amountPaise, transaction.currency)}
                                                {transaction.failureDescriptionSafe ? ` · ${transaction.failureDescriptionSafe}` : ''}
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {paymentOrders.length > 0 && (
                                    <div className={`${transactions.length ? 'mt-2' : 'mt-4 border-t border-[#FEF3C7] pt-3'} space-y-2`}>
                                        {paymentOrders.map((order) => (
                                            <div key={order._id} className="rounded-xl bg-[#FFFDF5] p-3 text-[11px] text-[#57534E]">
                                                <span className="font-bold text-[#1C1917]">Order {order.orderNumber || 'Not provided'}</span>
                                                {' · '}{order.status || 'Status not provided'}
                                                {' · '}{formatMoney(order.amountPaise, order.currency)}
                                                {order.attemptNumber != null ? ` · Attempt ${order.attemptNumber}` : ''}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </Section>

                            <Section title="Location and Service" icon={MapPin}>
                                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Detail label="Service" value={category?.name} />
                                    <Detail label="Custom work" value={booking.customWorkTitle} />
                                    <Detail label="Service address" value={booking.serviceAddress} />
                                    <Detail label="Address line" value={address.addressLine || [address.houseNumber, address.street, address.locality].filter(Boolean).join(', ')} />
                                    <Detail label="Area" value={[address.landmark, address.city, address.state, address.pincode].filter(Boolean).join(', ')} />
                                    <Detail label="Address instructions" value={address.instructions} />
                                    <Detail label="GPS coordinates" value={coordinates} />
                                    <Detail label="Latest location time" value={formatDateTime(location?.timestamp || location?.createdAt)} />
                                    <Detail label="Service started" value={formatDateTime(booking.startedAt)} />
                                    <Detail label="Completed" value={formatDateTime(booking.completedAt)} />
                                </dl>
                            </Section>

                            <Section title="Booking History" icon={Clock}>
                                <div className="space-y-3">
                                    {(details.statusHistory || []).length === 0 ? (
                                        <p className="text-xs text-[#78716C]">No status changes recorded.</p>
                                    ) : details.statusHistory.map((entry, index) => (
                                        <div key={`${entry.createdAt}-${index}`} className="border-l-2 border-[#FED7AA] pl-3">
                                            <p className="text-xs font-bold text-[#1C1917]">
                                                {entry.fromStatus || 'Booking'} → {entry.toStatus || 'Status updated'}
                                            </p>
                                            <p className="mt-0.5 text-[10px] text-[#78716C]">{formatDateTime(entry.createdAt)}</p>
                                            {entry.reason && <p className="mt-1 text-[11px] text-[#57534E]">Reason: {entry.reason}</p>}
                                        </div>
                                    ))}
                                    <Detail label="Cancellation reason" value={booking.cancellationReason} />
                                    <Detail label="Rejection reason" value={booking.rejectionReason} />
                                </div>
                            </Section>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AdminBookingDetailsModal;
