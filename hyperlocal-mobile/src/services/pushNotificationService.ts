import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import api from '../config/api';
import { storage } from '../utils/storage';

const CACHED_FCM_TOKEN_KEY = 'shadowmen_fcm_token';
const CACHED_FCM_USER_KEY = 'shadowmen_fcm_user_id';

export const BOOKING_CHANNEL_ID = 'shadowmen_bookings';
export const GENERAL_CHANNEL_ID = 'shadowmen_general';

const recentDedupeKeys = new Map<string, number>();
const DEDUPE_TTL_MS = 30_000;

export function markNotificationEventSeen(dedupeKey?: string): boolean {
  if (!dedupeKey) return false;
  const now = Date.now();
  for (const [k, ts] of recentDedupeKeys.entries()) {
    if (now - ts > DEDUPE_TTL_MS) {
      recentDedupeKeys.delete(k);
    }
  }
  if (recentDedupeKeys.has(dedupeKey)) {
    return true;
  }
  recentDedupeKeys.set(dedupeKey, now);
  return false;
}

let handlerConfigured = false;
export function configureForegroundNotificationHandler(): void {
  if (handlerConfigured || Platform.OS === 'web') return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = (notification?.request?.content?.data || {}) as Record<string, unknown>;
      const dedupeKey = typeof data.dedupeKey === 'string' ? data.dedupeKey : undefined;
      const isDuplicate = markNotificationEventSeen(dedupeKey);

      return {
        shouldShowBanner: !isDuplicate,
        shouldShowList: !isDuplicate,
        shouldPlaySound: !isDuplicate,
        shouldSetBadge: !isDuplicate,
      };
    },
  });
}

export async function setupAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Notifications.setNotificationChannelAsync(BOOKING_CHANNEL_ID, {
    name: 'Booking Updates',
    description: 'Instant alerts for booking requests, confirmations, and status updates',
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    enableVibrate: true,
    lightColor: '#F7941D',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });

  await Notifications.setNotificationChannelAsync(GENERAL_CHANNEL_ID, {
    name: 'General Notifications',
    description: 'Account and general SHADOWMEN updates',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    enableVibrate: true,
    lightColor: '#F7941D',
  });
}

export async function getNativeFcmToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== 'granted') {
    return null;
  }

  if (!Device.isDevice && Platform.OS !== 'android') {
    return null;
  }

  try {
    const tokenResult = await Notifications.getDevicePushTokenAsync();
    const token = typeof tokenResult?.data === 'string' ? tokenResult.data.trim() : '';
    return token || null;
  } catch (err: any) {
    if (__DEV__) {
      console.warn('[FCM] Failed to get native device push token:', err?.message || err);
    }
    return null;
  }
}

export async function registerPushTokenForUser(userId: string): Promise<string | null> {
  if (!userId || Platform.OS === 'web') return null;

  await setupAndroidNotificationChannels();
  const token = await getNativeFcmToken();
  if (!token) return null;

  const [cachedToken, cachedUserId] = await Promise.all([
    storage.getItem(CACHED_FCM_TOKEN_KEY),
    storage.getItem(CACHED_FCM_USER_KEY),
  ]);

  if (cachedToken === token && cachedUserId === userId) {
    return token;
  }

  try {
    const appVersion = Constants.expoConfig?.version || '1.0.1';
    await api.post('/notifications/device-tokens', {
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion,
    });
    await Promise.all([
      storage.setItem(CACHED_FCM_TOKEN_KEY, token),
      storage.setItem(CACHED_FCM_USER_KEY, userId),
    ]);
    return token;
  } catch (err: any) {
    if (__DEV__) {
      console.warn('[FCM] Device token registration failed:', err?.response?.data || err?.message);
    }
    return null;
  }
}

export async function unregisterPushToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const token = await storage.getItem(CACHED_FCM_TOKEN_KEY);
    if (token) {
      await api.delete('/notifications/device-tokens', { data: { token } });
    }
  } catch {
    // Best-effort unregister on logout
  } finally {
    await Promise.all([
      storage.removeItem(CACHED_FCM_TOKEN_KEY),
      storage.removeItem(CACHED_FCM_USER_KEY),
    ]);
  }
}

export function resolveNotificationRoute(
  data: Record<string, unknown> | undefined,
  currentUserRole?: string
): string | null {
  if (!data) return null;
  const bookingId = typeof data.bookingId === 'string' ? data.bookingId.trim() : '';
  if (!bookingId) return null;

  const role = String(data.recipientRole || currentUserRole || '').toUpperCase();
  if (role === 'WORKER' || data.targetScreen === 'worker_booking') {
    return `/(worker)/bookings?bookingId=${encodeURIComponent(bookingId)}`;
  }
  return `/(customer)/booking/details/${encodeURIComponent(bookingId)}`;
}
