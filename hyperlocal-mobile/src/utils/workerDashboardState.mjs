export function normalizeVerificationProfileResponse(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if ('data' in payload) {
    const inner = payload.data;
    if (!inner || typeof inner !== 'object') return null;
    return inner.profile && typeof inner.profile === 'object' ? inner.profile : null;
  }
  if (payload.profile && typeof payload.profile === 'object') {
    return payload.profile;
  }
  return !('success' in payload) ? payload : null;
}

export function normalizeWorkerBookingsResponse(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload.filter(Boolean);
  if (typeof payload !== 'object') return [];
  const candidate = payload.bookings ?? payload.jobs ?? payload.data;
  return Array.isArray(candidate) ? candidate.filter(Boolean) : [];
}

export function normalizeWalletDetailsResponse(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const candidates = [
    payload,
    payload.data,
    payload.data?.data,
  ];
  const inner = candidates.find((candidate) =>
    candidate && typeof candidate === 'object' && candidate.balances && typeof candidate.balances === 'object'
  );
  if (!inner) return null;
  const balances = inner.balances;
  return {
    success: inner.success ?? payload.success,
    balances: {
      available: Number(balances.available ?? 0),
      pending: Number(balances.pending ?? 0),
      reserved: Number(balances.reserved ?? balances.processing ?? 0),
      totalEarned: Number(balances.totalEarned ?? 0),
      totalWithdrawn: Number(balances.totalWithdrawn ?? 0),
      outstandingCommission: Number(balances.outstandingCommission ?? 0),
      totalCommissionDeducted: Number(balances.totalCommissionDeducted ?? 0),
    },
    payoutPolicy: inner.payoutPolicy && typeof inner.payoutPolicy === 'object' ? {
      available: Boolean(inner.payoutPolicy.available),
      minimumPayoutPaise: Number(inner.payoutPolicy.minimumPayoutPaise ?? 0),
      maximumPayoutPaise: Number(inner.payoutPolicy.maximumPayoutPaise ?? 0),
      supportedModes: Array.isArray(inner.payoutPolicy.supportedModes) ? inner.payoutPolicy.supportedModes : [],
    } : null,
    history: Array.isArray(inner.history) ? inner.history.filter(Boolean) : [],
  };
}

export function normalizeCollectionResponse(payload) {
  if (Array.isArray(payload)) return payload.filter(Boolean);
  if (!payload || typeof payload !== 'object') return [];
  const candidates = [payload.data, payload.data?.data, payload.items, payload.results];
  const list = candidates.find(Array.isArray);
  return Array.isArray(list) ? list.filter(Boolean) : [];
}

export function paiseToRupees(paise) {
  const numeric = Number(paise);
  return Number.isFinite(numeric) ? numeric / 100 : 0;
}

export function formatPaiseAsInr(paise) {
  const numeric = paiseToRupees(paise);
  const [whole, fraction] = numeric.toFixed(2).split('.');
  const sign = numeric < 0 ? '-' : '';
  const absoluteWhole = sign ? whole.slice(1) : whole;
  const lastThree = absoluteWhole.slice(-3);
  const leading = absoluteWhole.slice(0, -3);
  const groupedLeading = leading
    ? leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',')
    : '';
  const groupedWhole = leading ? `${groupedLeading},${lastThree}` : lastThree;
  return `${sign}₹${groupedWhole}.${fraction}`;
}

export function formatPayoutDisplayStatus(payout) {
  if (!payout || typeof payout !== 'object') return 'Unknown';
  if (typeof payout.displayStatus === 'string' && payout.displayStatus.trim()) {
    return payout.displayStatus.trim();
  }
  const status = String(payout.status || '').toUpperCase();
  const transferConfirmed = Boolean(
    payout.transferConfirmed ||
    (status === 'PROCESSED' && (
      (payout.paymentMethod === 'PROVIDER' && payout.providerPayoutId) ||
      payout.utr ||
      payout.transferReference
    ))
  );
  if (status === 'PROCESSED') {
    return transferConfirmed ? 'Paid' : 'Processed – Awaiting Payment Confirmation';
  }
  if (status === 'REQUESTED' || status === 'UNDER_REVIEW') return 'Requested';
  if (status === 'APPROVED' || status === 'RESERVING' || status === 'RESERVED') return 'Approved';
  if (['PROVIDER_SUBMITTED', 'QUEUED', 'PENDING', 'PROCESSING'].includes(status)) return 'Processing';
  if (status === 'FAILED') return 'Failed';
  if (status === 'REVERSED') return 'Reversed';
  if (status === 'CANCELLED') return 'Cancelled';
  if (status === 'REJECTED') return 'Rejected';
  if (status === 'MANUAL_REVIEW') return 'Manual Review';
  return status || 'Unknown';
}

export function normalizeLedgerHistory(payload) {
  const history = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? payload.history
      : [];
  if (!Array.isArray(history)) return [];
  const seen = new Set();
  return history.filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const key = String(entry.id ?? entry._id ?? entry.reference ?? '');
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
