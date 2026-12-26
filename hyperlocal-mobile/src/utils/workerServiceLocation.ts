import { storage } from './storage';
import { isValidCoordinate } from './locationDetection';
import type { CustomerAddressData } from '../components/LocationPickerModal';

export interface WorkerServiceLocation {
  latitude: number;
  longitude: number;
  city: string;
  state: string;
  street: string;
  landmark: string;
  houseNumber: string;
  pincode: string;
  addressType: 'HOME' | 'OFFICE' | 'OTHER';
  formattedAddress: string;
  displayName: string;
  source: 'GPS' | 'MANUAL';
  updatedAt: number;
}

const WORKER_LOCATION_KEY_PREFIX = 'shadowmen_worker_service_location:';

export function getWorkerLocationStorageKey(workerId: string): string {
  return `${WORKER_LOCATION_KEY_PREFIX}${workerId}`;
}

export function formatWorkerLocationDisplayName(loc: {
  street?: string;
  city?: string;
  state?: string;
  formattedAddress?: string;
}): string {
  const parts = [loc.street, loc.city].map((s) => (s || '').trim()).filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  const cityState = [loc.city, loc.state].map((s) => (s || '').trim()).filter(Boolean);
  if (cityState.length > 0) return cityState.join(', ');
  return (loc.formattedAddress || '').trim() || 'Selected Service Location';
}

export function toWorkerLocationSyncPayload(loc: {
  latitude: number;
  longitude: number;
  city?: string | null;
  state?: string | null;
}) {
  // Intentionally omit `address` so worker's registered business/profile address is never overwritten.
  return {
    latitude: loc.latitude,
    longitude: loc.longitude,
    city: loc.city ? String(loc.city).trim() : undefined,
    state: loc.state ? String(loc.state).trim() : undefined,
  };
}

export async function loadWorkerServiceLocation(workerId: string): Promise<WorkerServiceLocation | null> {
  if (!workerId) return null;
  try {
    const raw = await storage.getItem(getWorkerLocationStorageKey(workerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkerServiceLocation;
    if (parsed && isValidCoordinate(parsed.latitude, parsed.longitude)) {
      return parsed;
    }
  } catch {
    // Ignore malformed persisted worker location
  }
  return null;
}

export async function saveWorkerServiceLocation(
  workerId: string,
  address: CustomerAddressData
): Promise<WorkerServiceLocation | null> {
  if (!workerId || !isValidCoordinate(address.latitude, address.longitude)) {
    return null;
  }
  const next: WorkerServiceLocation = {
    latitude: address.latitude as number,
    longitude: address.longitude as number,
    city: address.city || '',
    state: address.state || '',
    street: address.street || '',
    landmark: address.landmark || '',
    houseNumber: address.houseNumber || '',
    pincode: address.pincode || '',
    addressType: address.addressType || 'OTHER',
    formattedAddress: address.formattedAddress || '',
    displayName: formatWorkerLocationDisplayName(address),
    source: address.source || 'MANUAL',
    updatedAt: Date.now(),
  };
  await storage.setItem(getWorkerLocationStorageKey(workerId), JSON.stringify(next));
  return next;
}

export async function clearWorkerServiceLocation(workerId: string): Promise<void> {
  if (!workerId) return;
  await storage.removeItem(getWorkerLocationStorageKey(workerId)).catch(() => {});
}
