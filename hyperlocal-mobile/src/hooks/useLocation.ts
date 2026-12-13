import { useState, useCallback, useEffect } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import { isValidCoordinate } from '../utils/trackingMapGeometry';
import {
  classifyLocationError,
  getLocationFailureMessage,
  getPositionWithTimeout,
  LOCATION_TIMEOUT_MS,
} from '../utils/locationDetection';

export { isValidCoordinate } from '../utils/trackingMapGeometry';

export interface LocationCoords {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  timestamp?: number;
}

export interface UseLocationResult {
  location: LocationCoords | null;
  loading: boolean;
  error: string | null;
  permissionStatus: Location.PermissionStatus | null;
  canAskAgain: boolean;
  requestLocation: (options?: { forceHighAccuracy?: boolean; promptIfDenied?: boolean }) => Promise<LocationCoords | null>;
  openSettings: () => Promise<void>;
}

export function useLocation(autoRequest = false): UseLocationResult {
  const [location, setLocation] = useState<LocationCoords | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<Location.PermissionStatus | null>(null);
  const [canAskAgain, setCanAskAgain] = useState(true);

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

  const requestLocation = useCallback(
    async (options?: { forceHighAccuracy?: boolean; promptIfDenied?: boolean }): Promise<LocationCoords | null> => {
      const { forceHighAccuracy = true, promptIfDenied = true } = options || {};
      setLoading(true);
      setError(null);

      try {
        // 1. Check if location services are enabled on device
        console.log('[LOCATION_SERVICES_CHECK]');
        const isServicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
        console.log('[LOCATION_SERVICES]', { isServicesEnabled });

        if (!isServicesEnabled) {
          const msg = 'Location services are disabled on your device. Please turn ON GPS in device settings.';
          setError(msg);
          if (promptIfDenied) {
            Alert.alert('Location Services Disabled', msg, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: openSettings },
            ]);
          }
          return null;
        }

        // 2. Request Foreground Permission
        console.log('[LOCATION_PERMISSION_REQUEST]');
        let perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== Location.PermissionStatus.GRANTED) {
          perm = await Location.requestForegroundPermissionsAsync();
        }

        console.log('[LOCATION_PERMISSION_RESULT]', perm.status);
        setPermissionStatus(perm.status);
        setCanAskAgain(perm.canAskAgain);

        if (perm.status !== Location.PermissionStatus.GRANTED) {
          const msg = 'Location permission is required to detect your location and track services.';
          setError(msg);

          if (promptIfDenied) {
            if (!perm.canAskAgain) {
              Alert.alert(
                'Location Permission Required',
                `${msg}\n\nPlease tap "Open Settings" to grant location access.`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Open Settings', onPress: openSettings },
                ]
              );
            } else {
              Alert.alert('Location Access Denied', msg, [{ text: 'OK' }]);
            }
          }
          return null;
        }

        // 3. Obtain fresh real GPS position
        let pos: Location.LocationObject | null = null;
        let positionFailure: ReturnType<typeof classifyLocationError> | null = null;
        try {
          pos = await getPositionWithTimeout(
            () => Location.getCurrentPositionAsync({
              accuracy: forceHighAccuracy ? Location.Accuracy.High : Location.Accuracy.Balanced,
            }),
            LOCATION_TIMEOUT_MS
          );
        } catch (positionError: unknown) {
          positionFailure = classifyLocationError(positionError);
          if (positionFailure === 'permission-denied') {
            setPermissionStatus(Location.PermissionStatus.DENIED);
          }
          console.warn(`[GPS_${positionFailure.toUpperCase().replace('-', '_')}]`, (positionError as Error)?.message);
        }

        if (!pos && positionFailure !== 'permission-denied') {
          pos = await Location.getLastKnownPositionAsync().catch(() => null);
        }

        if (pos && isValidCoordinate(pos.coords.latitude, pos.coords.longitude)) {
          const coords: LocationCoords = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp,
          };
          console.log('[GPS_UPDATE]', {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy,
            timestamp: coords.timestamp,
          });
          setLocation(coords);
          setError(null);
          return coords;
        }

        // No valid GPS signal acquired
        setError(positionFailure
          ? getLocationFailureMessage(positionFailure)
          : getLocationFailureMessage('unavailable'));
        return null;
      } catch (err: any) {
        const failure = classifyLocationError(err);
        const msg = getLocationFailureMessage(failure);
        console.log('[GPS_ERROR]', msg);
        if (failure === 'permission-denied') setPermissionStatus(Location.PermissionStatus.DENIED);
        setError(msg);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [openSettings]
  );

  useEffect(() => {
    if (autoRequest) {
      requestLocation({ promptIfDenied: Platform.OS !== 'web' });
    }
  }, [autoRequest, requestLocation]);

  return {
    location,
    loading,
    error,
    permissionStatus,
    canAskAgain,
    requestLocation,
    openSettings,
  };
}

export default useLocation;
