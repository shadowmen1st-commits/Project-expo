import React from 'react';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NetworkProvider } from '../context/NetworkContext';
import { AuthProvider } from '../context/AuthContext';
import { LocationProvider } from '../context/LocationContext';
import { LocationGate } from '../components/LocationGate';
import { StatusBar } from 'expo-status-bar';
import { LogBox } from 'react-native';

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
