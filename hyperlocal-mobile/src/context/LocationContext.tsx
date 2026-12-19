import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState, AppStateStatus, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import {
  classifyLocationError,
  getLocationFailureMessage,
  getPositionWithTimeout,
  isValidCoordinate,
  LOCATION_TIMEOUT_MS,
  type LocationFailureKind,
} from '../utils/locationDetection';
export { isValidCoordinate } from '../utils/locationDetection';

export type LocationSelectionType = 'CURRENT_LOCATION' | 'SAVED_ADDRESS' | 'MANUAL';

export interface ManualLocationInput {
  latitude: number;
  longitude: number;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  postalCode?: string | null;
  street?: string | null;
  formattedAddress?: string | null;
  displayName?: string | null;
  selectionType?: 'SAVED_ADDRESS' | 'MANUAL';
}

export interface LocationState {
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  district: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  street: string | null;
  formattedAddress: string | null;
  displayName: string;
  selectionType: LocationSelectionType;
  accuracy: number | null;
  loading: boolean;
  error: string | null;
  permissionStatus: Location.PermissionStatus | null;
  updatedAt: number | null;
  refreshLocation: (forceHighAccuracy?: boolean) => Promise<DetectedLocation | null>;
  setManualLocation: (location: ManualLocationInput) => void;
  openSettings: () => Promise<void>;
}

export interface DetectedLocation {
  latitude: number;
  longitude: number;
  city: string | null;
  district: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  street: string | null;
  formattedAddress: string;
  displayName: string;
}

const LocationContext = createContext<LocationState | undefined>(undefined);

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [district, setDistrict] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [postalCode, setPostalCode] = useState<string | null>(null);
  const [street, setStreet] = useState<string | null>(null);
  const [formattedAddress, setFormattedAddress] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string>('Detecting location...');
  const [selectionType, setSelectionType] = useState<LocationSelectionType>('CURRENT_LOCATION');
  const selectionTypeRef = useRef<LocationSelectionType>('CURRENT_LOCATION');
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<Location.PermissionStatus | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const isFetchingRef = useRef(false);
  const lastFetchedRef = useRef<number>(0);
  const lastAttemptedRef = useRef<number>(0);

  const openSettings = useCallback(async () => {
    try {
      if (Platform.OS === 'ios') {
        await Linking.openURL('app-settings:');
      } else {
        await Linking.openSettings();
      }
    } catch {
      await Linking.openURL('app-settings:');
    }
  }, []);

  const fetchRealLocation = useCallback(
    async (forceHighAccuracy = true, requestPermission = false): Promise<DetectedLocation | null> => {
      if (isFetchingRef.current) return null;
      isFetchingRef.current = true;
      lastAttemptedRef.current = Date.now();
      setLoading(true);
      setError(null);

      try {
        // 1. Check services
        const isServicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
        if (!isServicesEnabled) {
          const errText = 'Location services are disabled. Enable GPS in device settings or select an address manually.';
          console.warn('[LOCATION_UNAVAILABLE]', errText);
          setError(errText);
          setDisplayName('Location Unavailable');
          return null;
        }

        // 2. Request Foreground Permission
        let perm = await Location.getForegroundPermissionsAsync().catch(() => null);
        if ((!perm || perm.status !== Location.PermissionStatus.GRANTED) && requestPermission) {
          perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
        }

        const currentPermStatus = perm?.status || Location.PermissionStatus.DENIED;
        setPermissionStatus(currentPermStatus);
        console.log(`[LOCATION_PERMISSION] status=${currentPermStatus}`);

        if (currentPermStatus !== Location.PermissionStatus.GRANTED) {
          const isPermanentlyDenied = perm?.canAskAgain === false;
          const errText = isPermanentlyDenied
            ? 'Location permission is permanently denied. Enable it in device settings or select an address manually.'
            : 'Location permission is required to detect your current location. You can also select an address manually.';
          console.warn('[LOCATION_PERMISSION_DENIED]', errText);
          setError(errText);
          setDisplayName('Location Unavailable');
          return null;
        }

        // 3. Get Fresh GPS Position with timeout + recent last-known fallback
        let pos: Location.LocationObject | null = null;
        let positionFailure: LocationFailureKind | null = null;
        try {
          pos = await getPositionWithTimeout(
            () => Location.getCurrentPositionAsync({
              accuracy: forceHighAccuracy ? Location.Accuracy.High : Location.Accuracy.Balanced,
            }),
            LOCATION_TIMEOUT_MS
          );
        } catch (posErr: unknown) {
          positionFailure = classifyLocationError(posErr);
          if (positionFailure === 'permission-denied') {
            console.warn('[LOCATION_GPS_PERMISSION_ERROR]', (posErr as Error)?.message);
          } else if (positionFailure === 'timeout') {
            console.warn('[LOCATION_GPS_TIMEOUT]', (posErr as Error)?.message);
          } else {
            console.warn('[LOCATION_GPS_UNAVAILABLE]', (posErr as Error)?.message);
          }
        }

        if (!pos && positionFailure !== 'permission-denied') {
          const lastKnown = await Location.getLastKnownPositionAsync({
            maxAge: 5 * 60 * 1000,
            requiredAccuracy: 500,
          }).catch(() => null);
          if (lastKnown && isValidCoordinate(lastKnown.coords?.latitude, lastKnown.coords?.longitude)) {
            pos = lastKnown;
          }
        }

        if (!pos || !isValidCoordinate(pos.coords?.latitude, pos.coords?.longitude)) {
          const kind = positionFailure || 'unavailable';
          const errText = getLocationFailureMessage(kind);
          setError(errText);
          setDisplayName('Location Unavailable');
          return null;
        }

        /*
         * Position lookup is performed once per explicit request. A cached location
         * is only used for timeout/unavailable errors, never after permission denial.
         */

        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const acc = pos.coords.accuracy || null;
        const now = Date.now();

        console.log(`[LOCATION_GPS] latitude=${lat} longitude=${lng} accuracy=${acc ? acc.toFixed(1) : 'unknown'}m`);

        setLatitude(lat);
        setLongitude(lng);
        setAccuracy(acc);
        setUpdatedAt(now);
        lastFetchedRef.current = now;

        // 4. Reverse Geocode Coordinates with timeout
        let detectedCity: string | null = null;
        let detectedDistrict: string | null = null;
        let detectedState: string | null = null;
        let detectedCountry: string | null = null;
        let detectedPostalCode: string | null = null;
        let detectedStreet: string | null = null;
        let constructedDisplay = 'Current location';
        let constructedFormatted = '';

        try {
          const geocodeResults = await Promise.race([
            Location.reverseGeocodeAsync({
              latitude: lat,
              longitude: lng,
            }),
            new Promise<any>((res) => setTimeout(() => res(null), 1500)),
          ]);

          if (geocodeResults && geocodeResults.length > 0) {
            const first = geocodeResults[0];
            detectedCity = first.city || first.subregion || first.district || first.region || null;
            detectedDistrict = first.district || first.subregion || first.name || null;
            detectedState = first.region || null;
            detectedCountry = first.country || 'India';
            detectedPostalCode = first.postalCode || null;
            detectedStreet = first.street || first.name || null;

            console.log(
              `[LOCATION_REVERSE_GEOCODE] city=${first.city} district=${first.district} subregion=${first.subregion} state=${first.region} postalCode=${first.postalCode}`
            );

            // Construct smart readable display name
            const primaryArea = first.district || first.subregion || first.name || first.street;
            const primaryCity = first.city || first.region;

            if (primaryArea && primaryCity && primaryArea.toLowerCase() !== primaryCity.toLowerCase()) {
              constructedDisplay = `${primaryArea}, ${primaryCity}`;
            } else if (primaryCity) {
              constructedDisplay = primaryCity;
            } else if (primaryArea) {
              constructedDisplay = primaryArea;
            }

            const addressParts = [
              first.name,
              first.street,
              first.district || first.subregion,
              first.city,
              first.region,
              first.postalCode,
            ].filter(Boolean);
            constructedFormatted = addressParts.join(', ');
          }
        } catch (geoErr: any) {
          console.log('[LOCATION_REVERSE_GEOCODE_FAIL]', geoErr?.message);
        }

        const finalCity = detectedCity || '';
        console.log(`[LOCATION_CITY] ${finalCity}`);

        setCity(finalCity);
        setDistrict(detectedDistrict);
        setState(detectedState);
        setCountry(detectedCountry);
        setPostalCode(detectedPostalCode);
        setStreet(detectedStreet);
        setFormattedAddress(constructedFormatted);
        setDisplayName(constructedDisplay);
        setError(null);
        return {
          latitude: lat,
          longitude: lng,
          city: finalCity,
          district: detectedDistrict,
          state: detectedState,
          country: detectedCountry,
          postalCode: detectedPostalCode,
          street: detectedStreet,
          formattedAddress: constructedFormatted,
          displayName: constructedDisplay,
        };
      } catch (err: any) {
        const errText = err?.message || 'Unable to detect your current location. You can select an address manually.';
        console.error('[LOCATION_ERROR]', errText);
        setError(errText);
        setDisplayName('Location Unavailable');
        return null;
      } finally {
        setLoading(false);
        isFetchingRef.current = false;
      }
    },
    []
  );

  // Detect silently on mount; permission prompts are triggered by an explicit user action.
  useEffect(() => {
    void fetchRealLocation(true, false);
  }, [fetchRealLocation]);

  // Refresh on app resume
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        const elapsed = Date.now() - Math.max(lastFetchedRef.current, lastAttemptedRef.current);
        // Refresh if older than 45 seconds and user hasn't picked a manual service location
        if (elapsed > 45000 && selectionTypeRef.current === 'CURRENT_LOCATION') {
          void fetchRealLocation(false, false);
        }
      }
    });

    return () => {
      sub.remove();
    };
  }, [fetchRealLocation]);

  const refreshLocation = useCallback(
    async (forceHighAccuracy = true) => {
      selectionTypeRef.current = 'CURRENT_LOCATION';
      setSelectionType('CURRENT_LOCATION');
      return fetchRealLocation(forceHighAccuracy, true);
    },
    [fetchRealLocation]
  );

  const setManualLocation = useCallback((loc: ManualLocationInput) => {
    const nextType: LocationSelectionType = loc.selectionType || 'MANUAL';
    selectionTypeRef.current = nextType;
    setSelectionType(nextType);
    setLatitude(loc.latitude);
    setLongitude(loc.longitude);
    setCity(loc.city ?? null);
    setDistrict(loc.district ?? null);
    setState(loc.state ?? null);
    setPostalCode(loc.postalCode ?? null);
    setStreet(loc.street ?? null);
    setFormattedAddress(loc.formattedAddress ?? null);
    setDisplayName(loc.displayName || [loc.city, loc.state].filter(Boolean).join(', ') || loc.formattedAddress || 'Selected Location');
    setError(null);
    setLoading(false);
    setUpdatedAt(Date.now());
  }, []);

  return (
    <LocationContext.Provider
      value={{
        latitude,
        longitude,
        city,
        district,
        state,
        country,
        postalCode,
        street,
        formattedAddress,
        displayName,
        selectionType,
        accuracy,
        loading,
        error,
        permissionStatus,
        updatedAt,
        refreshLocation,
        setManualLocation,
        openSettings,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};

export const useLocationContext = (): LocationState => {
  const context = useContext(LocationContext);
  if (!context) {
    throw new Error('useLocationContext must be used within a LocationProvider');
  }
  return context;
};

export default LocationContext;
