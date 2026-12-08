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
  const inner = payload.data && typeof payload.data === 'object' && payload.data.balances
    ? payload.data
    : payload;
  return inner && typeof inner === 'object' ? inner : null;
}
