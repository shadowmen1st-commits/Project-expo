import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { useLocationContext } from '../../context/LocationContext';
import { WorkerSwipeStack } from '../../components/WorkerSwipeStack';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import { colors, spacing, typography, radius, shadows } from '../../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getCanonicalWorkerId } from '../../utils/workerUtils';

export default function CustomerDashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    displayName,
    city,
    loading: locationLoading,
    error: locationError,
    refreshLocation,
    latitude,
    longitude,
  } = useLocationContext();

  const [workers, setWorkers] = useState<any[]>([]);
  const [_shortlistedWorkers, setShortlistedWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [marqueeItemWidth, setMarqueeItemWidth] = useState(0);
  const marqueeTranslateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (marqueeItemWidth <= 0) return;
    marqueeTranslateX.setValue(-marqueeItemWidth);
    const loop = Animated.loop(
      Animated.timing(marqueeTranslateX, {
        toValue: 0,
        duration: Math.max(3500, Math.round(marqueeItemWidth * 24)),
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [marqueeItemWidth, marqueeTranslateX]);

  const fetchData = useCallback(async () => {
    try {
      const searchParams = latitude && longitude ? { lat: latitude, lng: longitude } : {};
      const workerRes = await api.get('/workers/search', { params: searchParams });

      if (workerRes?.data) {
        const wList = Array.isArray(workerRes.data)
          ? workerRes.data
          : workerRes.data.workers || workerRes.data.data || [];
        setWorkers(wList);
      }
    } catch {
      // Ignore dashboard fetch error safely
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [latitude, longitude]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    refreshLocation(true);
    fetchData();
  };

  const handleSelectWorker = (worker: any) => {
    const canonicalId = getCanonicalWorkerId(worker);
    if (canonicalId) {
      router.push(`/(customer)/worker/${canonicalId}`);
    }
  };

  const handleBookWorker = (worker: any) => {
    const canonicalId = getCanonicalWorkerId(worker);
    if (canonicalId) {
      router.push(`/(customer)/booking/${canonicalId}`);
    }
  };

  const handleShortlistWorker = (worker: any) => {
    const wid = getCanonicalWorkerId(worker);
    if (!wid) return;
    setShortlistedWorkers((prev) => {
      if (prev.some((w) => getCanonicalWorkerId(w) === wid)) return prev;
      return [...prev, worker];
    });
  };

  const handleHelpPress = () => {
    if (user) {
      router.push('/(customer)/settings');
    } else {
      Alert.alert('SHADOWMEN Support', 'Need help? Sign in or browse verified professionals anytime.');
    }
  };

  const firstName = user?.name ? String(user.name).trim().split(/\s+/)[0] : 'Guest';

  return (
    <View style={styles.container}>
      {/* 1. Location Header & SHADOWMEN Logo + Notification & Help Icons */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 14),
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <TouchableOpacity
            style={styles.locationPill}
            onPress={() => refreshLocation(true)}
            activeOpacity={0.75}
          >
            {locationLoading ? (
              <>
                <ActivityIndicator
                  size="small"
                  color={colors.accent}
                  style={{ transform: [{ scale: 0.72 }], marginRight: 2 }}
                />
                <Text style={styles.locationText}>Detecting location...</Text>
              </>
            ) : locationError ? (
              <>
                <Ionicons name="location-sharp" size={14} color="#FFFFFF" />
                <Text style={styles.locationTextError} numberOfLines={1}>
                  Location Unavailable
                </Text>
                <Ionicons name="chevron-down" size={13} color="#FFFFFF" />
              </>
            ) : (
              <>
                <Ionicons name="location-sharp" size={14} color="#FFFFFF" />
                <Text style={styles.locationText} numberOfLines={1}>
                  {displayName || city || 'Current Location'}
                </Text>
                <Ionicons name="chevron-down" size={13} color="#FFFFFF" />
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
        }
      >
        {/* Continuous Navy-Blue Upper Home Container */}
        <View style={styles.upperNavyWrapper}>
          {/* 2. Welcome Back Greeting + Notification & Support Icons */}
          <View style={styles.welcomeRow}>
            <View style={styles.welcomeTextCol}>
              <Text style={styles.welcomeText} numberOfLines={1}>
                Welcome Back,
              </Text>
              <Text style={styles.welcomeText} numberOfLines={1}>
                <Text style={styles.welcomeName}>{firstName}</Text> 👋
              </Text>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.headerIconBtn}
                onPress={() => router.push('/(customer)/bookings')}
                activeOpacity={0.8}
              >
                <Ionicons name="notifications-outline" size={20} color={colors.textPrimary} />
                <View style={styles.notifDot} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.headerIconBtn}
                onPress={handleHelpPress}
                activeOpacity={0.8}
              >
                <Ionicons name="help-circle-outline" size={21} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

        {/* 3. SHADOWMEN Availability Banner */}
        <View style={styles.assuranceBanner}>
          <View style={styles.assuranceIconBox}>
            <Ionicons name="shield-checkmark" size={15} color={colors.accentDark} />
          </View>
          <Text style={styles.assuranceText}>
            <Text style={styles.assuranceBold}>SHADOWMEN</Text>{' '}
            <Text style={styles.assuranceMid}>ASSURES YOUR</Text>{' '}
            <Text style={styles.assuranceHighlight}>AVAILABILITY EVERYWHERE</Text>
          </Text>
        </View>

        {/* 4. How May I Help You? Section (Seamless Left-to-Right Marquee) */}
        <View style={styles.helpHeaderRow}>
          <View style={styles.verticalAccentBar} />
          <View style={styles.marqueeViewport} pointerEvents="none">
            <Animated.View
              style={[
                styles.marqueeTrack,
                { transform: [{ translateX: marqueeTranslateX }] },
              ]}
            >
              {[0, 1, 2].map((idx) => (
                <View
                  key={idx}
                  style={styles.marqueeItem}
                  onLayout={
                    idx === 0
                      ? (e) => {
                          const w = e.nativeEvent.layout.width;
                          if (w > 0 && Math.abs(w - marqueeItemWidth) > 1) {
                            setMarqueeItemWidth(w);
                          }
                        }
                      : undefined
                  }
                >
                  <Text style={styles.helpSectionTitle}>How May I Help You?</Text>
                </View>
              ))}
            </Animated.View>
          </View>
        </View>

        {/* 5. Navy-Blue Hero Section with Professional Image & Booking Cards */}
        <View style={styles.heroContainer}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroTextCol}>
              <Text style={styles.heroHeading}>A trusted assistant.{'\n'}In minutes!</Text>
              <Text style={styles.heroSubtitle}>
                Police-verified caregivers & professionals for hospital, elderly care and more.
              </Text>
            </View>
            <Image
              source={require('../../../assets/images/hero-professional.jpg')}
              style={styles.heroImage}
              resizeMode="cover"
            />
          </View>

          <View style={styles.heroBookingRow}>
            <TouchableOpacity
              style={styles.heroBookingCard}
              onPress={() =>
                router.push({
                  pathname: '/(customer)/workers',
                  params: { bookingType: 'INSTANT' },
                } as any)
              }
              activeOpacity={0.9}
            >
              <View style={styles.heroCardTopRow}>
                <Text style={styles.heroCardTitle}>Book{'\n'}Now</Text>
                <Ionicons name="flash" size={24} color="#F59E0B" />
              </View>
              <View style={styles.heroCardPill}>
                <Ionicons name="flash" size={11} color="#F59E0B" />
                <Text style={styles.heroCardPillText}>30 Mins</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.heroBookingCard}
              onPress={() =>
                router.push({
                  pathname: '/(customer)/services',
                  params: { bookingType: 'SCHEDULED' },
                } as any)
              }
              activeOpacity={0.9}
            >
              <View style={styles.heroCardTopRow}>
                <Text style={styles.heroCardTitle}>Schedule{'\n'}for Later</Text>
                <Ionicons name="calendar" size={24} color="#F59E0B" />
              </View>
              <View style={styles.heroCardPill}>
                <Text style={styles.heroCardPillText}>Today, 4:00 PM</Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
        </View>

        {/* 6. Emergency Search Card */}
        <TouchableOpacity
          style={styles.emergencyCard}
          onPress={() => router.push('/(customer)/workers')}
          activeOpacity={0.9}
        >
          <View style={styles.emergencyIconWrap}>
            <Ionicons name="alert-circle" size={26} color={colors.accentDark} />
          </View>
          <View style={styles.emergencyTextWrap}>
            <Text style={styles.emergencyTitle}>Any Type of Emergency</Text>
            <Text style={styles.emergencySub}>You Need a Part Time Men/Women?</Text>
          </View>
          <TouchableOpacity
            style={styles.emergencySearchBtn}
            onPress={() => router.push('/(customer)/workers')}
            activeOpacity={0.85}
          >
            <Ionicons name="search-outline" size={15} color={colors.accentDark} />
            <Text style={styles.emergencySearchText}>Search</Text>
          </TouchableOpacity>
        </TouchableOpacity>

        {/* 7. SHADOWMEN Family Banner */}
        <View style={styles.familyBanner}>
          <Ionicons name="people" size={26} color={colors.accent} />
          <Text style={styles.familyText}>
            <Text style={styles.familyBold}>SHADOWMEN</Text> FAMILY WILL TAKE{'\n'}
            CARE OF AS A FAMILY <Text style={styles.familyBold}>FOR YOUR FAMILY</Text>
          </Text>
          <Ionicons name="heart" size={24} color="#FDBA74" />
        </View>

        {/* 8. Top Professionals Swipe Section */}
        <View style={styles.topProsSection}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Text style={styles.sectionTitle}>Top Professionals</Text>
              <View style={styles.verifiedBadge}>
                <Ionicons name="shield-checkmark" size={11} color="#16A34A" />
                <Text style={styles.verifiedBadgeText}>VERIFIED</Text>
              </View>
            </View>
            <Text style={styles.sectionSubtitle}>Swipe right to view more, left to view</Text>
          </View>

          {loading && workers.length === 0 ? (
            <View style={styles.loaderArea}>
              <ActivityIndicator size="large" color={colors.accent} />
              <Text style={styles.loaderText}>Finding top professionals nearby...</Text>
            </View>
          ) : workers.length > 0 ? (
            <WorkerSwipeStack
              workers={workers}
              onSelectWorker={handleSelectWorker}
              onBookWorker={handleBookWorker}
              onShortlist={handleShortlistWorker}
            />
          ) : (
            <View style={styles.emptyCard}>
              <Ionicons name="people-outline" size={36} color={colors.textMuted} />
              <Text style={styles.emptyText}>No available verified workers found right now.</Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: 6,
    backgroundColor: '#0B2245',
  },
  headerLeft: {
    flex: 1,
  },
  locationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  locationText: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: '#FFFFFF',
    maxWidth: 210,
  },
  locationTextError: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: '#FFFFFF',
    maxWidth: 200,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
    position: 'relative',
  },
  notifDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.accent,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 24,
  },
  upperNavyWrapper: {
    backgroundColor: '#0B2245',
    marginHorizontal: -spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: 2,
    paddingBottom: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    marginBottom: 12,
    overflow: 'hidden',
  },
  welcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 0,
    marginBottom: 8,
  },
  welcomeTextCol: {
    flexShrink: 1,
    alignItems: 'center',
  },
  welcomeText: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 20,
    color: '#FFFFFF',
  },
  welcomeName: {
    color: colors.accent,
  },
  assuranceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF5EE',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    marginBottom: 14,
  },
  assuranceIconBox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFEDD5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  assuranceText: {
    fontSize: 10.5,
    lineHeight: 15,
    color: colors.textPrimary,
    flex: 1,
    textAlign: 'left',
  },
  assuranceBold: {
    fontWeight: '800',
    color: colors.textPrimary,
  },
  assuranceMid: {
    fontWeight: '700',
    color: colors.textPrimary,
  },
  assuranceHighlight: {
    fontWeight: '800',
    color: colors.accentDark,
  },
  helpHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  verticalAccentBar: {
    width: 3,
    height: 16,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  marqueeViewport: {
    flex: 1,
    height: 22,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  marqueeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 2000,
  },
  marqueeItem: {
    paddingRight: 28,
    justifyContent: 'center',
  },
  helpSectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 22,
    color: '#FFFFFF',
    includeFontPadding: false,
  },
  emergencyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
    marginBottom: 10,
    gap: 10,
  },
  emergencyIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFF5EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emergencyTextWrap: {
    flex: 1,
  },
  emergencyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emergencySub: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
    marginTop: 1,
  },
  emergencySearchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.2,
    borderColor: colors.accent,
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.surface,
  },
  emergencySearchText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accentDark,
  },
  heroContainer: {
    backgroundColor: 'transparent',
    paddingTop: 4,
    overflow: 'hidden',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    minHeight: 158,
  },
  heroTextCol: {
    flex: 1,
    paddingTop: 18,
    paddingRight: 8,
    paddingBottom: 9,
    zIndex: 2,
  },
  heroHeading: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 25,
    marginBottom: 4,
  },
  heroSubtitle: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 17,
    marginTop: 2,
  },
  heroImage: {
    width: 138,
    height: 174,
    alignSelf: 'flex-end',
    marginRight: -6,
    marginBottom: -14,
  },
  heroBookingRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
    zIndex: 3,
  },
  heroBookingCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 12,
    justifyContent: 'space-between',
    minHeight: 92,
    ...shadows.sm,
  },
  heroCardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  heroCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
    lineHeight: 19,
  },
  heroCardPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
    gap: 4,
  },
  heroCardPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  familyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF5EE',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
    marginBottom: 14,
  },
  familyText: {
    flex: 1,
    fontSize: 10.5,
    color: colors.textPrimary,
    lineHeight: 15,
  },
  familyBold: {
    fontWeight: '800',
  },
  topProsSection: {
    marginTop: 2,
  },
  sectionHeader: {
    marginBottom: 6,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    gap: 4,
  },
  verifiedBadgeText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#16A34A',
    letterSpacing: 0.3,
  },
  sectionSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  loaderArea: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xl,
  },
  loaderText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    padding: spacing.lg,
    borderRadius: radius.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
  },
  emptyText: {
    fontSize: typography.sizes.sm,
    color: colors.textMuted,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
});
