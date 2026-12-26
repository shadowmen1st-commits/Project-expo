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
import { LocationPickerModal, type CustomerAddressData } from '../../components/LocationPickerModal';
import { WorkerSwipeStack } from '../../components/WorkerSwipeStack';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import api from '../../config/api';
import { CACHE_TTL, buildCacheKey, fetchWithCache, getPersistedCache } from '../../services/dataCache';
import { colors, spacing, typography, radius, shadows } from '../../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getCanonicalWorkerId } from '../../utils/workerUtils';
import { LinearGradient } from 'expo-linear-gradient';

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
    setManualLocation,
    latitude,
    longitude,
  } = useLocationContext();

  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const [workers, setWorkers] = useState<any[]>([]);
  const [_shortlistedWorkers, setShortlistedWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [marqueeItemWidth, setMarqueeItemWidth] = useState(0);
  const [marqueeViewportWidth, setMarqueeViewportWidth] = useState(0);
  const marqueeProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (marqueeItemWidth <= 0) return;

    marqueeProgress.setValue(0);
    const duration = Math.max(3500, Math.round(marqueeItemWidth * 24));

    const loop = Animated.loop(
      Animated.timing(marqueeProgress, {
        toValue: 1,
        duration,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    loop.start();
    return () => {
      loop.stop();
      marqueeProgress.stopAnimation();
    };
  }, [marqueeItemWidth, marqueeProgress]);

  const fetchData = useCallback(async (forceRefresh = false) => {
    try {
      const searchParams = latitude && longitude ? { lat: latitude, lng: longitude } : {};
      const cacheKey = buildCacheKey('workers:search', searchParams);

      if (!forceRefresh) {
        const cached = await getPersistedCache<any[]>(cacheKey);
        if (cached?.data) {
          setWorkers(cached.data);
          setLoading(false);
        }
      }

      const { data: wList } = await fetchWithCache(
        cacheKey,
        async () => {
          const workerRes = await api.get('/workers/search', { params: searchParams });
          const raw = workerRes?.data;
          return Array.isArray(raw) ? raw : raw?.workers || raw?.data || [];
        },
        { ttlMs: CACHE_TTL.WORKERS_LIST, persist: true, forceRefresh }
      );
      setWorkers(wList);
    } catch {
      // Ignore dashboard fetch error safely
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [latitude, longitude]);

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    refreshLocation(true);
    fetchData(true);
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
  const marqueeCount =
    marqueeItemWidth > 0 && marqueeViewportWidth > 0
      ? Math.max(4, Math.ceil(marqueeViewportWidth / marqueeItemWidth) + 2)
      : 4;
  const marqueeTranslateX =
    marqueeItemWidth > 0
      ? marqueeProgress.interpolate({
          inputRange: [0, 1],
          outputRange: [-marqueeItemWidth, 0],
        })
      : 0;

  return (
    <View style={styles.container}>
      {/* 1. Location Header */}
      <LinearGradient
        colors={['#FAE6CE', '#FEECD6', '#FFD098']}
        locations={[0, 0.62, 1]}
        start={{ x: 0, y: 0.2 }}
        end={{ x: 1, y: 0.8 }}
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
            onPress={() => setShowLocationPicker(true)}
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
                <Ionicons name="location-sharp" size={14} color={colors.textPrimary} />
                <Text style={styles.locationTextError} numberOfLines={1}>
                  Location Unavailable
                </Text>
                <Ionicons name="chevron-down" size={13} color={colors.textPrimary} />
              </>
            ) : (
              <>
                <Ionicons name="location-sharp" size={14} color={colors.textPrimary} />
                <Text style={styles.locationText} numberOfLines={1}>
                  {displayName || city || 'Current Location'}
                </Text>
                <Ionicons name="chevron-down" size={13} color={colors.textPrimary} />
              </>
            )}
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
        }
      >
        {/* Continuous Peach-to-Orange/Yellow Wave Upper Home Container */}
        <LinearGradient
          colors={['#FCEFDC', '#FEEFDC', '#FEDAA8', '#FFE5B6']}
          locations={[0, 0.32, 0.7, 1]}
          start={{ x: 0.05, y: 0 }}
          end={{ x: 0.95, y: 1 }}
          style={styles.upperNavyWrapper}
        >
          {/* Smooth Curved Yellow & Orange Waves across lower hero */}
          <LinearGradient
            colors={['#FED291', '#FFE9C2', '#FBAF28']}
            locations={[0, 0.45, 1]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.2 }}
            style={styles.heroWaveBack}
            pointerEvents="none"
          />
          <LinearGradient
            colors={['#FEA219', '#FBAF28', '#FF9C09']}
            locations={[0, 0.55, 1]}
            start={{ x: 0, y: 0.8 }}
            end={{ x: 1, y: 0.1 }}
            style={styles.heroWaveFront}
            pointerEvents="none"
          />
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
          <View
            style={styles.marqueeViewport}
            pointerEvents="none"
            onLayout={(e) => {
              const vw = e.nativeEvent.layout.width;
              if (vw > 0 && Math.abs(vw - marqueeViewportWidth) > 1) {
                setMarqueeViewportWidth(vw);
              }
            }}
          >
            <Animated.View
              style={[
                styles.marqueeTrack,
                marqueeItemWidth > 0 ? { width: marqueeItemWidth * marqueeCount } : null,
                { transform: [{ translateX: marqueeTranslateX }] },
              ]}
            >
              {Array.from({ length: marqueeCount }).map((_, idx) => (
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
                  <Text style={styles.helpSectionTitle} numberOfLines={1}>
                    How May I Help You?
                  </Text>
                </View>
              ))}
            </Animated.View>
          </View>
        </View>

        {/* 5. Emergency Search Card */}
        <TouchableOpacity
          style={styles.emergencyCard}
          onPress={() => router.push('/(customer)/emergency-safety')}
          activeOpacity={0.9}
          accessibilityRole="button"
          accessibilityLabel="Open emergency and safety numbers"
        >
          <View style={styles.emergencyMain}>
            <View style={styles.emergencyIconWrap}>
              <MaterialCommunityIcons name="alarm-light" size={26} color="#EA580C" />
            </View>
            <View style={styles.emergencyDivider} />
            <View style={styles.emergencyTextWrap}>
              <Text style={styles.emergencyTitle}>Any Type of Emergency</Text>
              <Text style={styles.emergencySub}>Quick access to emergency numbers</Text>
            </View>
          </View>
          <View style={styles.emergencySearchBtn}>
            <Ionicons name="call-outline" size={15} color={colors.accentDark} />
            <Text style={styles.emergencySearchText}>Explore</Text>
          </View>
        </TouchableOpacity>

        {/* 6. Navy-Blue Hero Section with Professional Image & Booking Cards */}
        <View style={styles.heroContainer}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroTextCol}>
              <Text style={styles.heroHeading}>
                Police-verified and well-mannered partners in minutes.
              </Text>
              <Text style={styles.heroSubtitle}>
                 Book part-time men or women for your type of need.
              </Text>
            </View>
            <Image
              source={require('../../../assets/images/hero-professional.png')}
              style={styles.heroImage}
              resizeMode="contain"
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
                <Text style={styles.heroCardTitle}>Book Now</Text>
                <Ionicons name="flash" size={24} color="#F59E0B" />
              </View>
              <View style={styles.heroCardPill}>
                <Ionicons name="flash" size={11} color="#F59E0B" />
                <Text style={styles.heroCardPillText}>50–60 Mins</Text>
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
                <Text style={styles.heroCardTitle}>Plan for Later</Text>
                <Ionicons name="calendar" size={24} color="#F59E0B" />
              </View>
              <View style={styles.heroCardPill}>
                <Text style={styles.heroCardPillText}>Today, 4:00 PM</Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
        </LinearGradient>

        {/* 7. SHADOWMEN Family Banner */}
        <View style={styles.familyBanner}>
          <Ionicons name="people" size={26} color={colors.accent} />
          <Text style={styles.familyText}>
            <Text style={styles.familyBold}>SHADOWMEN FAMILY</Text>
            <Text style={styles.familyBold}> WILL TAKE CARE {"\n"}OF AS A FAMILY</Text>
            <Text style={styles.familyBold}> FOR YOUR FAMILY</Text>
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

      <LocationPickerModal
        visible={showLocationPicker}
        onClose={() => setShowLocationPicker(false)}
        onConfirm={(address: CustomerAddressData) => {
          setShowLocationPicker(false);
          if (address.source === 'GPS') {
            void refreshLocation(true);
            return;
          }
          if (typeof address.latitude === 'number' && typeof address.longitude === 'number') {
            setManualLocation({
              latitude: address.latitude,
              longitude: address.longitude,
              city: address.city,
              state: address.state,
              postalCode: address.pincode,
              street: address.street,
              formattedAddress: address.formattedAddress,
              displayName: [address.street || address.landmark, address.city].filter(Boolean).join(', ') || address.city || address.formattedAddress,
              selectionType: 'MANUAL',
            });
          }
        }}
      />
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
    color: colors.textPrimary,
    maxWidth: 210,
  },
  locationTextError: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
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
    marginHorizontal: -spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: 2,
    paddingBottom: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    marginBottom: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  heroWaveBack: {
    position: 'absolute',
    left: -60,
    right: -60,
    bottom: -30,
    height: 235,
    borderTopLeftRadius: 260,
    borderTopRightRadius: 180,
    transform: [{ rotate: '-5deg' }],
    opacity: 0.9,
  },
  heroWaveFront: {
    position: 'absolute',
    left: -50,
    right: -70,
    bottom: -45,
    height: 195,
    borderTopLeftRadius: 300,
    borderTopRightRadius: 140,
    transform: [{ rotate: '-4deg' }],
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
    color: colors.textPrimary,
  },
  welcomeName: {
    color: colors.accentDark,
  },
  assuranceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FDE68A',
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
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  assuranceText: {
    fontSize: 10.5,
    lineHeight: 15,
    fontFamily: 'Montserrat_600SemiBold',
    color: colors.textPrimary,
    flex: 1,
    textAlign: 'left',
  },
  assuranceBold: {
    fontFamily: 'Montserrat_600SemiBold',
    color: colors.textPrimary,
  },
  assuranceMid: {
    fontFamily: 'Montserrat_600SemiBold',
    color: colors.textPrimary,
  },
  assuranceHighlight: {
    fontFamily: 'Montserrat_600SemiBold',
    color: '#C2410C',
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
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  emergencyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#FDBA74',
    ...shadows.sm,
    marginBottom: 10,
    gap: 10,
  },
  emergencyMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  emergencyIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFF5EE',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  emergencyDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#FED7AA',
  },
  emergencyTextWrap: {
    flex: 1,
    flexShrink: 1,
  },
  emergencyTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  emergencySub: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
  },
  emergencySearchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.3,
    borderColor: colors.accent,
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.surface,
    flexShrink: 0,
  },
  emergencySearchText: {
    fontSize: 12,
    fontWeight: '800',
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
    color: colors.textPrimary,
    lineHeight: 25,
    marginBottom: 4,
  },
  heroSubtitle: {
    fontSize: 12,
    color: '#343434',
    fontWeight: '600',
    lineHeight: 17,
    marginTop: 2,
  },
  heroImage: {
    width: 142,
    height: 184,
    alignSelf: 'flex-end',
    marginRight: -8,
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
    fontFamily: 'Montserrat_600SemiBold',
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
