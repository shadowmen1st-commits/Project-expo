/**
 * Centralized Platform Service Area Configuration
 * Main Service Location: Rajouri Garden, New Delhi, Delhi, India
 * Coverage Radius: 40 KM (circular Haversine distance)
 */

export const PLATFORM_SERVICE_AREA = Object.freeze({
    name: 'Rajouri Garden',
    city: 'New Delhi',
    state: 'Delhi',
    country: 'India',
    latitude: Number(process.env.SERVICE_CENTER_LAT) || 28.6423,
    longitude: Number(process.env.SERVICE_CENTER_LNG) || 77.1160,
    radiusKm: Number(process.env.SERVICE_RADIUS_KM) || 40,
    status: 'ACTIVE',
});

const EARTH_RADIUS_KM = 6371;

const toRadians = (deg) => (deg * Math.PI) / 180;

export const isValidLatLng = (latitude, longitude) => {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
    if (lat === 0 && lng === 0) return false;
    return true;
};

export const calculateDistanceKm = (lat1, lng1, lat2, lng2) => {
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
};

export const getServiceAreaMode = () =>
    String(process.env.SERVICE_AREA_MODE || 'FIXED_CENTER').trim().toUpperCase() === 'CUSTOMER_CENTERED'
        ? 'CUSTOMER_CENTERED'
        : 'FIXED_CENTER';

export const checkPlatformServiceArea = (latitude, longitude) => {
    if (!isValidLatLng(latitude, longitude)) {
        return {
            valid: false,
            serviceable: false,
            distanceKm: null,
            radiusKm: PLATFORM_SERVICE_AREA.radiusKm,
            reason: 'INVALID_COORDINATES',
        };
    }

    if (getServiceAreaMode() === 'CUSTOMER_CENTERED') {
        return {
            valid: true,
            serviceable: true,
            distanceKm: 0,
            radiusKm: PLATFORM_SERVICE_AREA.radiusKm,
            mode: 'CUSTOMER_CENTERED',
        };
    }

    const distanceKm = calculateDistanceKm(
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
        reason: serviceable ? 'IN_SERVICE_AREA' : 'OUT_OF_SERVICE_AREA',
    };
};
