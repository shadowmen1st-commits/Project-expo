import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { useLocationContext } from '../../context/LocationContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import ProfileAvatar from '../../components/ProfileAvatar';
import { BrandLogo } from '../../components/BrandLogo';
import Badge from '../../components/Badge';
import { LocationPickerModal, type CustomerAddressData } from '../../components/LocationPickerModal';
import { Ionicons } from '@expo/vector-icons';
import api, { SOCKET_BASE_URL } from '../../config/api';
import { storage } from '../../utils/storage';
import { WorkerLocationService } from '../../utils/WorkerLocationService';
import {
  loadWorkerServiceLocation,
  saveWorkerServiceLocation,
  toWorkerLocationSyncPayload,
  type WorkerServiceLocation,
} from '../../utils/workerServiceLocation';
import {
  normalizeVerificationProfileResponse,
  normalizeWalletDetailsResponse,
  normalizeWorkerBookingsResponse,
} from '../../utils/workerDashboardState.mjs';
import { io, Socket } from 'socket.io-client';
import { formatInrFromPaise } from '../../utils/formatters';

export default function WorkerDashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const {
    displayName,
    city,
    state,
    latitude,
    longitude,
    loading: locationLoading,
    error: locationError,
    refreshLocation,
  } = useLocationContext();

  const [isAvailable, setIsAvailable] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [wallet, setWallet] = useState<any>(null);
  const [assignedJobs, setAssignedJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [workerLocation, setWorkerLocation] = useState<WorkerServiceLocation | null>(null);
  const [workerLocationLoaded, setWorkerLocationLoaded] = useState(false);

  const socketRef = useRef<Socket | null>(null);

  const workerId = user?._id || user?.id || (user as any)?.userId;

  const fetchWorkerData = useCallback(async () => {
    console.log('[WORKER_DASHBOARD_START]', { timestamp: new Date().toISOString() });
    console.log('[WORKER_ID_RESOLVED]', { workerId, email: user?.email, role: user?.role });

    try {
      console.log('[WORKER_BOOKINGS_REQUEST] endpoint=/bookings/worker');

      const [profRes, jobRes, walletRes] = await Promise.allSettled([
        api.get('/v1/worker/verification').catch(() => null),
        api.get('/bookings/worker').catch(async () => {
          return api.get('/bookings');
        }),
        api.get('/wallet/details').catch(async () => {
          return api.get('/v1/wallet/details');
        }),
      ]);

      if (profRes.status === 'fulfilled' && profRes.value?.data) {
        const nextProfile = normalizeVerificationProfileResponse(profRes.value.data);
        setProfile(nextProfile);
        const approved = nextProfile?.verificationStatus === 'APPROVED'
          && nextProfile?.superAdminVerificationStatus === 'APPROVED'
          && (nextProfile?.driverType !== 'AGENCY' || nextProfile?.agencyVerificationStatus === 'APPROVED');
        setIsAvailable(approved && nextProfile?.isOnline === true);
      }

      if (jobRes.status === 'fulfilled' && jobRes.value?.data) {
        const list = normalizeWorkerBookingsResponse(jobRes.value.data);

        console.log('[WORKER_BOOKINGS_RESPONSE]', { count: list.length });
        setAssignedJobs(list);

        // Synchronize background location tracking for any active job safely
        const token = await storage.getItem('accessToken');
        if (token && workerId) {
          WorkerLocationService.syncWorkerTracking(list, token, workerId).catch(() => {});
        }
      } else {
        console.warn('[WORKER_BOOKINGS_ERROR] Failed resolving bookings', (jobRes as any)?.reason);
      }

      if (walletRes.status === 'fulfilled' && walletRes.value?.data) {
        setWallet(normalizeWalletDetailsResponse(walletRes.value.data));
      }
    } catch (err: any) {
      console.error('[WORKER_DASHBOARD_ERROR]', err?.message || err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [workerId, user?.email, user?.role]);

  // Load persisted worker service location (kept separate from Customer LocationContext)
  useEffect(() => {
    let active = true;
    const loadSaved = async () => {
      if (!workerId) {
        if (active) setWorkerLocationLoaded(true);
        return;
      }
      const saved = await loadWorkerServiceLocation(String(workerId));
      if (active) {
        setWorkerLocation(saved);
        setWorkerLocationLoaded(true);
      }
    };
    void loadSaved();
    return () => {
      active = false;
    };
  }, [workerId]);

  const activeLatitude = workerLocation?.latitude ?? latitude;
  const activeLongitude = workerLocation?.longitude ?? longitude;
  const activeCity = workerLocation?.city || city || displayName;
  const activeState = workerLocation?.state || state;

  // Synchronize Worker Service Location (manual or GPS) to backend safely without overwriting profile.address
  useEffect(() => {
    if (!workerLocationLoaded) return;
    if (activeLatitude && activeLongitude && Number.isFinite(activeLatitude) && Number.isFinite(activeLongitude)) {
      api.post(
        '/worker/location',
        toWorkerLocationSyncPayload({
          latitude: activeLatitude,
          longitude: activeLongitude,
          city: activeCity,
          state: activeState,
        })
      ).catch((err) => {
        console.log('[WORKER_LOCATION_SYNC_FAIL]', err?.message);
      });
    }
  }, [workerLocationLoaded, activeLatitude, activeLongitude, activeCity, activeState]);

  const handleConfirmWorkerLocation = useCallback(
    async (address: CustomerAddressData) => {
      setShowLocationPicker(false);
      if (address.latitude == null || address.longitude == null) return;

      if (workerId) {
        const saved = await saveWorkerServiceLocation(String(workerId), address);
        if (saved) {
          setWorkerLocation(saved);
        }
      }

      api.post(
        '/worker/location',
        toWorkerLocationSyncPayload({
          latitude: address.latitude,
          longitude: address.longitude,
          city: address.city,
          state: address.state,
        })
      ).catch((err) => {
        console.log('[WORKER_LOCATION_SYNC_FAIL]', err?.message);
      });
    },
    [workerId]
  );

  // Screen focus auto-refresh
  useFocusEffect(
    useCallback(() => {
      fetchWorkerData();
    }, [fetchWorkerData])
  );

  // Setup real-time socket updates safely
  useEffect(() => {
    let socket: Socket | null = null;
    const setupSocket = async () => {
      const token = await storage.getItem('accessToken');
      if (!token) return;

      try {
        socket = io(SOCKET_BASE_URL, {
          auth: { token },
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: 5,
        });

        socket.on('connect', () => {
          console.log('[WORKER_SOCKET_CONNECTED]', { id: socket?.id, workerId });
        });

        socket.on('connect_error', (e) => {
          console.log('[WORKER_SOCKET_CONNECT_ERROR]', e?.message);
        });

        socket.on('booking:created', (data) => {
          console.log('[WORKER_SOCKET_BOOKING_CREATED]', data?.bookingNumber || data?.id);
          fetchWorkerData();
        });

        socket.on('booking:updated', (data) => {
          console.log('[WORKER_SOCKET_BOOKING_UPDATED]', data?.bookingNumber || data?.id);
          fetchWorkerData();
        });

        socket.on('notification', () => {
          fetchWorkerData();
        });

        socketRef.current = socket;
      } catch (e) {
        console.warn('[WORKER_SOCKET_SETUP_ERROR]', e);
      }
    };

    setupSocket();

    return () => {
      if (socket) {
        try {
          socket.disconnect();
        } catch {}
      }
    };
  }, [workerId, fetchWorkerData]);

  const onRefresh = () => {
    setRefreshing(true);
    refreshLocation(true).catch(() => {});
    fetchWorkerData();
  };

  const verificationStatus =
    profile?.verificationStatus ||
    user?.verificationStatus ||
    profile?.kycStatus ||
    user?.kycStatus ||
    'NOT_SUBMITTED';
  const agencyVerificationStatus =
    profile?.agencyVerificationStatus || user?.agencyVerificationStatus || null;
  const superAdminVerificationStatus =
    profile?.superAdminVerificationStatus || user?.superAdminVerificationStatus || 'PENDING';
  const isFullyVerified = verificationStatus === 'APPROVED'
    && superAdminVerificationStatus === 'APPROVED'
    && ((profile?.driverType || user?.driverType) !== 'AGENCY' || agencyVerificationStatus === 'APPROVED');

  // Calculate real earnings from wallet or completed bookings safely
  const safeAssignedJobs = Array.isArray(assignedJobs) ? assignedJobs : [];
  const completedJobs = safeAssignedJobs.filter(
    (j) => j && (j.bookingStatus || j.status) === 'COMPLETED'
  );
  const fallbackEarnings = completedJobs.reduce(
    (sum, j) => sum + Number(j?.workerPayoutPaise ?? j?.pricingSnapshot?.workerEarningPaise ?? j?.workerEarning ?? 0),
    0
  );
  const totalEarningsVal =
    wallet?.balances?.totalEarned != null
      ? (wallet.balances.totalEarned / 100).toFixed(0)
      : (fallbackEarnings / 100).toFixed(0);

  const ratingVal =
    profile?.averageRating != null
      ? Number(profile.averageRating).toFixed(1)
      : '5.0';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={['#EA580C']}
          />
        }
      >
        {/* Worker Header Banner with Real GPS Location */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <BrandLogo size="xs" showWordmark style={{ marginBottom: 6 }} />
            {/* Tappable Worker Service Location Selector */}
            <TouchableOpacity
              style={styles.locationPill}
              onPress={() => setShowLocationPicker(true)}
              activeOpacity={0.75}
              accessibilityLabel="Select Service Location"
            >
              {workerLocation ? (
                <>
                  <Ionicons name="location-sharp" size={13} color="#EA580C" />
                  <Text style={styles.locationText} numberOfLines={1}>
                    {workerLocation.displayName}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color="#EA580C" style={{ marginLeft: 2 }} />
                </>
              ) : locationLoading ? (
                <>
                  <ActivityIndicator
                    size="small"
                    color="#EA580C"
                    style={{ transform: [{ scale: 0.75 }], marginRight: 2 }}
                  />
                  <Text style={styles.locationText}>Detecting your location...</Text>
                </>
              ) : locationError ? (
                <>
                  <Ionicons name="alert-circle-outline" size={13} color="#EF4444" />
                  <Text style={[styles.locationText, { color: '#EF4444' }]} numberOfLines={1}>
                    Location Unavailable
                  </Text>
                  <Ionicons name="chevron-down" size={13} color="#EF4444" style={{ marginLeft: 2 }} />
                </>
              ) : (
                <>
                  <Ionicons name="location-sharp" size={13} color="#EA580C" />
                  <Text style={styles.locationText} numberOfLines={1}>
                    {displayName || city || 'Select Service Location'}
                  </Text>
                  <Ionicons name="chevron-down" size={13} color="#EA580C" style={{ marginLeft: 2 }} />
                </>
              )}
            </TouchableOpacity>
            <Text style={styles.greetingTitle}>{user?.name || 'Worker Pro'}</Text>
            <Text style={styles.greetingSub}>Pro Portal 👋</Text>
          </View>
          <TouchableOpacity onPress={() => router.push('/(worker)/profile')}>
            <ProfileAvatar user={user} size="lg" showBadge />
          </TouchableOpacity>
        </View>

        {/* Availability Toggle Box */}
        <View style={styles.availabilityCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.availTitle}>
              {isAvailable ? '🟢 Online & Available' : '🔴 Offline'}
            </Text>
            <Text style={styles.availSub}>
              {isAvailable
                ? 'You are visible to customers for instant bookings'
                : 'Turn online to receive new service requests'}
            </Text>
          </View>
          <Switch
            value={isAvailable}
            onValueChange={async (value) => {
              if (!isFullyVerified) return;
              try {
                const res = await api.patch('/worker/online-status', { isOnline: value });
                setIsAvailable(Boolean(res.data?.isOnline ?? value));
              } catch (err: any) {
                console.warn('[WORKER_ONLINE_TOGGLE_ERROR]', err?.response?.data?.message || err?.message);
              }
            }}
            disabled={!isFullyVerified}
            trackColor={{ false: '#CBD5E1', true: '#FED7AA' }}
            thumbColor={isAvailable ? '#EA580C' : '#F1F5F9'}
          />
        </View>

        {/* Verification Status Card */}
        <View
          style={[
            styles.verificationCard,
            verificationStatus !== 'APPROVED' && { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
          ]}
        >
          <View style={styles.verifRow}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.verifLabel}>KYC Verification Status</Text>
              <Text style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                {verificationStatus === 'APPROVED'
                  ? 'Your worker profile is fully verified & active.'
                  : ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(verificationStatus)
                  ? 'Under review by Admin team. Updates will appear here.'
                  : 'Complete your profile photo, rates & KYC documents to get verified.'}
              </Text>
              <View style={{ marginTop: 6 }}>
                <Badge status={verificationStatus} />
              </View>
              {user?.driverType === 'AGENCY' && (
                <Text style={{ fontSize: 10, color: '#64748B', marginTop: 6 }}>
                  Agency: {agencyVerificationStatus || 'PENDING'}
                </Text>
              )}
              <Text style={{ fontSize: 10, color: '#64748B', marginTop: 2 }}>
                Super Admin: {superAdminVerificationStatus}
              </Text>
              {user?.agencyRejectionReason ? (
                <Text style={{ fontSize: 10, color: '#B42318', marginTop: 4 }}>
                  Agency feedback: {user.agencyRejectionReason}
                </Text>
              ) : null}
              {user?.superAdminRejectionReason ? (
                <Text style={{ fontSize: 10, color: '#B42318', marginTop: 4 }}>
                  Super Admin feedback: {user.superAdminRejectionReason}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={[
                styles.verifBtn,
                verificationStatus !== 'APPROVED' && { backgroundColor: '#EA580C', borderColor: '#EA580C' },
              ]}
              onPress={() => router.push('/(worker)/profile')}
            >
              <Text
                style={[
                  styles.verifBtnText,
                  verificationStatus !== 'APPROVED' && { color: '#FFFFFF' },
                ]}
              >
                {verificationStatus === 'APPROVED'
                  ? 'View KYC'
                  : ['PENDING_APPROVAL', 'UNDER_REVIEW', 'SUBMITTED'].includes(verificationStatus)
                  ? 'View Status'
                  : verificationStatus === 'REJECTED'
                  ? 'Resubmit KYC'
                  : 'Complete KYC'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Stats Grid */}
        <View style={styles.statsRow}>
          <TouchableOpacity
            style={styles.statBox}
            onPress={() => router.push('/(worker)/earnings')}
          >
            <Text style={styles.statVal}>₹{totalEarningsVal}</Text>
            <Text style={styles.statLbl}>Total Earnings</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.statBox}
            onPress={() => router.push('/(worker)/bookings')}
          >
            <Text style={styles.statVal}>{safeAssignedJobs.length}</Text>
            <Text style={styles.statLbl}>Total Jobs</Text>
          </TouchableOpacity>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{ratingVal} ★</Text>
            <Text style={styles.statLbl}>Rating</Text>
          </View>
        </View>

        {/* Assigned Jobs Section */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Assigned Jobs</Text>
          <TouchableOpacity onPress={() => router.push('/(worker)/bookings')}>
            <Text style={styles.seeAllText}>Manage All ({safeAssignedJobs.length})</Text>
          </TouchableOpacity>
        </View>

        {loading && !refreshing ? (
          <ActivityIndicator size="large" color="#EA580C" style={{ marginVertical: 20 }} />
        ) : safeAssignedJobs.length > 0 ? (
          safeAssignedJobs.slice(0, 5).map((job) => {
            if (!job) return null;
            const currentStatus = job.bookingStatus || job.status || 'PENDING';
            const categoryTitle =
              job.category?.name ||
              job.serviceCategoryId?.name ||
              job.serviceCategoryName ||
              job.categoryName ||
              'Service Request';
            const customerTitle =
              job.customer?.name ||
              job.customerId?.name ||
              (typeof job.customer === 'string' ? job.customer : '') ||
              job.customerName ||
              'Customer';
            const addressTitle =
              job.serviceAddress ||
              job.addressSnapshot?.addressLine ||
              job.address ||
              'Customer Location';
            const priceVal = formatInrFromPaise(
              job.workerPayoutPaise ??
              job.pricingSnapshot?.workerEarningPaise ??
              job.workerEarning ??
              job.totalAmount ??
              0
            );
            const dateStr =
              job.bookingDate ||
              (job.scheduledStart ? new Date(job.scheduledStart).toLocaleDateString() : 'Scheduled');
            const timeStr = job.bookingTime || '';
            const isActive = [
              'CONFIRMED',
              'PAID',
              'WORKER_EN_ROUTE',
              'STARTED',
              'IN_PROGRESS',
            ].includes(currentStatus);

            return (
              <TouchableOpacity
                key={job.id || job._id}
                style={styles.jobCard}
                onPress={() => router.push('/(worker)/bookings')}
                activeOpacity={0.7}
              >
                <View style={styles.jobHeader}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.jobCategory} numberOfLines={1}>
                      {categoryTitle}
                    </Text>
                    <Text style={styles.jobCustomer}>{customerTitle}</Text>
                  </View>
                  <Badge status={currentStatus} />
                </View>
                <Text style={styles.jobAddress} numberOfLines={1}>
                  📍 {addressTitle}
                </Text>
                <View style={styles.jobFooter}>
                  <Text style={styles.jobPrice}>₹{priceVal}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {isActive && (
                      <TouchableOpacity
                        onPress={(e) => {
                          e.stopPropagation();
                          router.push(`/(worker)/tracking/${job.id || job._id}` as any);
                        }}
                        style={styles.gpsShareBtn}
                      >
                        <Ionicons name="navigate" size={11} color="#FFFFFF" />
                        <Text style={styles.gpsShareText}>Live GPS</Text>
                      </TouchableOpacity>
                    )}
                    <Text style={styles.jobTime}>
                      {dateStr} {timeStr}
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        ) : (
          <View style={styles.emptyCard}>
            <Ionicons name="briefcase-outline" size={36} color="#94A3B8" />
            <Text style={styles.emptyText}>No assigned jobs right now.</Text>
            <Text style={styles.emptySubText}>
              New customer bookings assigned to you will appear here instantly.
            </Text>
          </View>
        )}
      </ScrollView>

      <LocationPickerModal
        visible={showLocationPicker}
        onClose={() => setShowLocationPicker(false)}
        onConfirm={handleConfirmWorkerLocation}
        title="Select Service Location"
        initialAddress={{
          houseNumber: workerLocation?.houseNumber || 'Flat 101',
          street: workerLocation?.street || '',
          landmark: workerLocation?.landmark || '',
          city: workerLocation?.city || city || '',
          state: workerLocation?.state || state || '',
          pincode: workerLocation?.pincode || '',
          addressType: workerLocation?.addressType || 'OTHER',
          latitude: activeLatitude,
          longitude: activeLongitude,
          source: workerLocation?.source || 'MANUAL',
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFDF9',
  },
  scrollContent: {
    paddingBottom: 110,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerLeft: {
    flex: 1,
    marginRight: 12,
  },
  locationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#FFF7ED',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#FFEDD5',
    maxWidth: '92%',
  },
  locationText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#EA580C',
    marginLeft: 4,
    marginRight: 2,
    flexShrink: 1,
  },
  locationRefreshBtn: {
    padding: 2,
    marginLeft: 4,
  },
  greetingSub: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  greetingTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
  },
  availabilityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    marginVertical: 10,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  availTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  availSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  verificationCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  verifRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  verifLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  verifBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  verifBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F172A',
  },
  statsRow: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginBottom: 16,
    gap: 10,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statVal: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  statLbl: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  seeAllText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#EA580C',
  },
  jobCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  jobHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  jobCategory: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  jobCustomer: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  jobAddress: {
    fontSize: 13,
    color: '#475569',
    marginTop: 8,
  },
  jobFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
  },
  jobPrice: {
    fontSize: 15,
    fontWeight: '800',
    color: '#EA580C',
  },
  jobTime: {
    fontSize: 11,
    color: '#94A3B8',
  },
  gpsShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#208AEF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    gap: 4,
  },
  gpsShareText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    padding: 30,
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 10,
  },
  emptySubText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
  },
});
