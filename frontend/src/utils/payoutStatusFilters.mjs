export const PAYOUT_STATUS_FILTERS = [
    { key: 'PENDING', label: 'Pending' },
    { key: 'PROCESSING', label: 'Processing' },
    { key: 'COMPLETED', label: 'Completed' },
    { key: 'REJECTED', label: 'Rejected' },
];

export const getPayoutStatusGroup = (status) => {
    const normalized = String(status || '').toUpperCase();
    if (['REQUESTED', 'UNDER_REVIEW', 'PENDING'].includes(normalized)) return 'PENDING';
    if (['RESERVING', 'APPROVED', 'RESERVED', 'PROVIDER_SUBMITTED', 'QUEUED', 'PROCESSING'].includes(normalized)) return 'PROCESSING';
    if (normalized === 'PROCESSED') return 'COMPLETED';
    if (normalized === 'REJECTED') return 'REJECTED';
    return null;
};

export const filterPayoutsByStatus = (payouts, filter) => (
    Array.isArray(payouts)
        ? payouts.filter((payout) => getPayoutStatusGroup(payout?.status) === filter)
        : []
);

export const getPayoutStatusCounts = (payouts) => {
    const counts = { PENDING: 0, PROCESSING: 0, COMPLETED: 0, REJECTED: 0 };
    if (!Array.isArray(payouts)) return counts;
    for (const payout of payouts) {
        const group = getPayoutStatusGroup(payout?.status);
        if (group) counts[group] += 1;
    }
    return counts;
};
