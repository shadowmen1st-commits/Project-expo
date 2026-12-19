/**
 * Centralized Platform Service Area Configuration
 * Main Service Location: Rajouri Garden, New Delhi, Delhi, India
 * Coverage Radius: 40 KM (circular Haversine distance)
 */

export const PLATFORM_SERVICE_AREA = {
  name: 'Rajouri Garden',
  city: 'New Delhi',
  state: 'Delhi',
  country: 'India',
  latitude: Number(process.env.EXPO_PUBLIC_SERVICE_CENTER_LAT) || 28.6423,
  longitude: Number(process.env.EXPO_PUBLIC_SERVICE_CENTER_LNG) || 77.1160,
  radiusKm: Number(process.env.EXPO_PUBLIC_SERVICE_RADIUS_KM) || 40,
  status: 'ACTIVE' as const,
};

const EARTH_RADIUS_KM = 6371;
const toRadians = (deg: number) => (deg * Math.PI) / 180;

export function isValidServiceCoordinate(latitude: unknown, longitude: unknown): boolean {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function calculateServiceDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function getServiceAreaMode(): 'CUSTOMER_CENTERED' | 'FIXED_CENTER' {
  return String(process.env.EXPO_PUBLIC_SERVICE_AREA_MODE || 'FIXED_CENTER').trim().toUpperCase() === 'CUSTOMER_CENTERED'
    ? 'CUSTOMER_CENTERED'
    : 'FIXED_CENTER';
}

export function checkPlatformServiceArea(latitude: unknown, longitude: unknown) {
  if (!isValidServiceCoordinate(latitude, longitude)) {
    return {
      valid: false,
      serviceable: false,
      distanceKm: null as number | null,
      radiusKm: PLATFORM_SERVICE_AREA.radiusKm,
      statusLabel: 'OUT OF SERVICE AREA' as const,
      message: `Service is currently available only within ${PLATFORM_SERVICE_AREA.radiusKm} km of ${PLATFORM_SERVICE_AREA.name}, ${PLATFORM_SERVICE_AREA.state}.`,
    };
  }

  if (getServiceAreaMode() === 'CUSTOMER_CENTERED') {
    return {
      valid: true,
      serviceable: true,
      distanceKm: 0,
      radiusKm: PLATFORM_SERVICE_AREA.radiusKm,
      statusLabel: 'IN SERVICE AREA' as const,
      message: '',
    };
  }

  const distanceKm = calculateServiceDistanceKm(
    PLATFORM_SERVICE_AREA.latitude,
    PLATFORM_SERVICE_AREA.longitude,
    Number(latitude),
    Number(longitude)
  );
  const serviceable = distanceKm <= PLATFORM_SERVICE_AREA.radiusKm;

  return {
    valid: true,
    serviceable,
    distanceKm: Number(distanceKm.toFixed(2)),
    radiusKm: PLATFORM_SERVICE_AREA.radiusKm,
    statusLabel: serviceable ? ('AVAILABLE SERVICE' as const) : ('OUT OF SERVICE AREA' as const),
    message: serviceable
      ? `Service available (${distanceKm.toFixed(1)} km from ${PLATFORM_SERVICE_AREA.name}, ${PLATFORM_SERVICE_AREA.state}).`
      : `Service is currently available only within ${PLATFORM_SERVICE_AREA.radiusKm} km of ${PLATFORM_SERVICE_AREA.name}, ${PLATFORM_SERVICE_AREA.state}.`,
  };
}
