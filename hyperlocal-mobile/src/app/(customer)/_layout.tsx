import React, { useEffect, useRef } from 'react';
import { TouchableOpacity, View, Text, StyleSheet } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { LoadingState } from '../../components/LoadingState';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, getTabBarStyle } from '../../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function CustomerLayout() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    if (loading) return;
    if (user?.role === 'ADMIN') {
      routerRef.current.replace('/(admin)/dashboard');
    } else if (user?.role === 'WORKER') {
      routerRef.current.replace('/(worker)/dashboard');
    } else if (user?.role === 'COMPANY') {
      routerRef.current.replace('/(company)/dashboard');
    }
  }, [user?.role, loading]);

  if (loading) {
    return <LoadingState message="Loading SHADOWMEN..." />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: getTabBarStyle(insets),
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: typography.weights.bold,
        },
      }}
    >
      {/* 1. Home / Dashboard */}
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'home' : 'home-outline'} size={22} color={color} />
          ),
        }}
      />

      {/* 2. Categories / Services */}
      <Tabs.Screen
        name="services"
        options={{
          title: 'Categories',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'grid' : 'grid-outline'} size={22} color={color} />
          ),
        }}
      />

      {/* 3. WhatsApp Support Tab */}
      <Tabs.Screen
        name="whatsapp"
        options={{
          title: 'WhatsApp',
          tabBarButton: ({ style, accessibilityState }) => {
            const focused = !!accessibilityState?.selected;
            return (
              <TouchableOpacity
                onPress={() => router.push('/(customer)/whatsapp')}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel="Open WhatsApp Support"
                style={[style, styles.whatsappTabBtn]}
              >
                <View style={[styles.whatsappCircle, focused && styles.whatsappCircleActive]}>
                  <Ionicons name="logo-whatsapp" size={25} color="#0B192C" />
                </View>
                <Text
                  style={[styles.whatsappLabel, focused && styles.whatsappLabelActive]}
                  numberOfLines={1}
                >
                  WhatsApp
                </Text>
              </TouchableOpacity>
            );
          },
        }}
      />

      {/* 4. Customer Bookings */}
      <Tabs.Screen
        name="bookings"
        options={{
          title: 'Bookings',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'calendar' : 'calendar-outline'} size={22} color={color} />
          ),
        }}
      />

      {/* 5. Customer Profile */}
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? 'person' : 'person-outline'} size={22} color={color} />
          ),
        }}
      />

      {/* Hidden routes without bottom tabs */}
      <Tabs.Screen name="workers" options={{ href: null }} />
      <Tabs.Screen name="custom-work" options={{ href: null }} />
      <Tabs.Screen name="worker/[id]" options={{ href: null }} />
      <Tabs.Screen name="booking/[workerId]" options={{ href: null }} />
      <Tabs.Screen name="booking/details/[id]" options={{ href: null }} />
      <Tabs.Screen name="booking/tracking/[id]" options={{ href: null }} />
      <Tabs.Screen name="booking/payment/[id]" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen
        name="emergency-safety"
        options={{ href: null, tabBarStyle: { display: 'none' } }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  whatsappTabBtn: {
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  whatsappCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FFC928',
    borderWidth: 2,
    borderColor: '#FF7A00',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -18,
    marginBottom: 2,
    shadowColor: '#0B192C',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 5,
  },
  whatsappCircleActive: {
    backgroundColor: '#FF7A00',
    borderColor: '#0B192C',
  },
  whatsappLabel: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: '#0B192C',
  },
  whatsappLabelActive: {
    color: colors.accent,
  },
});
