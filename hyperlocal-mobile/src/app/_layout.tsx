import React from 'react';
import { Stack, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NetworkProvider } from '../context/NetworkContext';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { LocationProvider } from '../context/LocationContext';
import { LocationGate } from '../components/LocationGate';
import { StatusBar } from 'expo-status-bar';
import { FlatList, LogBox, Platform, ScrollView, SectionList } from 'react-native';
import {
  configureForegroundNotificationHandler,
  registerPushTokenForUser,
  resolveNotificationRoute,
  setupAndroidNotificationChannels,
} from '../services/pushNotificationService';

const applyDefaultScrollIndicatorProps = (Component: any) => {
  Component.defaultProps = {
    ...(Component.defaultProps || {}),
    showsVerticalScrollIndicator: false,
    showsHorizontalScrollIndicator: false,
  };
};

applyDefaultScrollIndicatorProps(ScrollView);
applyDefaultScrollIndicatorProps(FlatList);
applyDefaultScrollIndicatorProps(SectionList);

if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const styleId = 'hide-scrollbars-global';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      * {
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      *::-webkit-scrollbar {
        display: none;
      }
    `;
    document.head.appendChild(style);
  }
}

import * as SplashScreen from 'expo-splash-screen';
import { useFonts, Montserrat_600SemiBold } from '@expo-google-fonts/montserrat';

// Suppress React Native Web deprecation warnings from internal Expo/RN components.
// These are from library internals (not our code) and will be fixed upstream.
LogBox.ignoreLogs([
  // RN Web: shadow* style props → boxShadow (our theme already uses boxShadow on web)
  'shadow* style props are deprecated',
  // RN Web: props.pointerEvents → style.pointerEvents (expo-router / RN internals)
  'props.pointerEvents is deprecated',
]);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Montserrat_600SemiBold,
  });

  React.useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <NetworkProvider>
        <LocationGate>
          <LocationProvider>
            <AuthProvider>
              <PushNotificationCoordinator />
              <StatusBar style="dark" />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="payment-callback" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="(customer)" />
                <Stack.Screen name="(worker)" />
                <Stack.Screen name="(company)" />
                <Stack.Screen name="(admin)" />
                <Stack.Screen name="account" />
                <Stack.Screen name="worker" />
              </Stack>
            </AuthProvider>
          </LocationProvider>
        </LocationGate>
      </NetworkProvider>
    </SafeAreaProvider>
  );
}

function PushNotificationCoordinator() {
  const router = useRouter();
  const { user } = useAuth();
  const handledResponseIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (Platform.OS === 'web') return;
    configureForegroundNotificationHandler();
    setupAndroidNotificationChannels().catch(() => {});
  }, []);

  React.useEffect(() => {
    if (Platform.OS === 'web') return;
    const uid = user?._id || user?.id;
    if (!uid) return;

    const tokenSub = Notifications.addPushTokenListener(() => {
      registerPushTokenForUser(String(uid)).catch(() => {});
    });
    return () => {
      tokenSub.remove();
    };
  }, [user?._id, user?.id]);

  React.useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const responseId = response.notification?.request?.identifier;
      if (responseId && handledResponseIdRef.current === responseId) return;
      if (responseId) handledResponseIdRef.current = responseId;

      const data = response.notification?.request?.content?.data as Record<string, unknown> | undefined;
      const targetRoute = resolveNotificationRoute(data, user?.role);
      if (targetRoute) {
        router.push(targetRoute as any);
      }
    };

    Notifications.getLastNotificationResponseAsync()
      .then((lastResponse) => handleResponse(lastResponse))
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleResponse(response);
    });

    return () => {
      sub.remove();
    };
  }, [router, user?.role]);

  return null;
}
