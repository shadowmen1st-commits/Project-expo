import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { MobileHeader } from '../../components/MobileHeader';
import { EmptyState } from '../../components/EmptyState';
import { LoadingState } from '../../components/LoadingState';
import Badge from '../../components/Badge';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import { useAuth } from '../../context/AuthContext';
import { colors, spacing, typography, radius, shadows } from '../../theme';
import {
  formatBookingAmount,
  formatBookingDateIST,
  formatBookingTimeIST,
  isTrackableBooking,
  normalizeBookingStatus,
} from '../../utils/formatters';

export default function CustomerBookingsScreen() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [bookings, setBookings] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorState, setErrorState] = useState<'AUTH_EXPIRED' | 'NETWORK_ERROR' | 'SERVER_ERROR' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const fetchBookings = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setErrorState(null);
    setErrorMessage('');
    try {
      if (__DEV__) console.log('AUTH: Fetching customer bookings, user:', user?.email);
      const res = await api.get('/bookings/customer', { params: { limit: 100 } })
        .catch(() => api.get('/bookings', { params: { limit: 100 } }))
        .catch(() => api.get('/bookings/customer/my-bookings', { params: { limit: 100 } }));
      const data = Array.isArray(res?.data)
        ? res.data
        : res?.data?.bookings || res?.data?.data || [];
      const sorted = [...data].sort((a: any, b: any) => {
        const tA = new Date(a.createdAt || a.updatedAt || a.scheduledStart || 0).getTime();
        const tB = new Date(b.createdAt || b.updatedAt || b.scheduledStart || 0).getTime();
        return tB - tA;
      });
      setBookings(sorted);
    } catch (err: any) {
      if (err.response?.status === 401) {
        setErrorState('AUTH_EXPIRED');
        setErrorMessage('Your session has expired. Please sign in again.');
      } else if (!err.response) {
        setErrorState('NETWORK_ERROR');
        setErrorMessage('Unable to connect to the server. Please check your internet connection.');
      } else {
        setErrorState('SERVER_ERROR');
        setErrorMessage(err.response?.data?.message || 'Failed to fetch bookings.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  useFocusEffect(
    useCallback(() => {
      fetchBookings();
    }, [fetchBookings])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchBookings();
  };

  const filteredBookings = bookings.filter((b) => {
    const status = (b.bookingStatus || b.status || '').toUpperCase();
    if (activeTab === 'ALL') return true;
    if (activeTab === 'ACTIVE') {
      return [
        'PENDING',
        'REQUESTED',
        'CREATED',
        'PAYMENT_PENDING',
        'ASSIGNED',
        'ACCEPTED',
        'CONFIRMED',
        'PAID',
        'WORKER_EN_ROUTE',
        'ARRIVED',
        'STARTED',
        'IN_PROGRESS',
        'COMPLETION_REQUESTED'
      ].includes(status);
    }
    if (activeTab === 'COMPLETED') return status === 'COMPLETED';
    if (activeTab === 'CANCELLED') return ['CANCELLED', 'REJECTED'].includes(status);
    return true;
  });

  // Show loading while auth is still initializing
  if (authLoading) {
    return <LoadingState message="Verifying authentication..." />;
  }

  if (!user) {
    return (
      <View style={styles.container}>
        <MobileHeader title="My Bookings" showBack={false} />
        <EmptyState
          icon="calendar-outline"
          title="Sign In to View Bookings"
          description="Track your scheduled services, live professional locations, and payment receipts in one place."
          actionTitle="Sign In / Register"
          onAction={() => router.push('/(auth)/login')}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <MobileHeader title="My Bookings" showBack={false} />

      {/* Filter Tabs */}
      <View style={styles.tabsRow}>
        {['ALL', 'ACTIVE', 'COMPLETED', 'CANCELLED'].map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[styles.tabBtn, activeTab === tab && styles.tabBtnActive]}
            onPress={() => setActiveTab(tab)}
            activeOpacity={0.7}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>
              {tab}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading && !refreshing ? (
        <LoadingState message="Fetching your booking history..." />
      ) : errorState === 'AUTH_EXPIRED' ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Session Expired"
          description={errorMessage}
          actionTitle="Sign In Again"
          onAction={() => router.replace('/(auth)/login')}
        />
      ) : errorState === 'NETWORK_ERROR' || errorState === 'SERVER_ERROR' ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="Connection Error"
          description={errorMessage}
          actionTitle="Try Again"
          onAction={fetchBookings}
        />
      ) : (
        <FlatList
          data={filteredBookings}
          keyExtractor={(item) => String(item._id || item.id)}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
          }
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title="No Bookings Found"
              description="You don't have any bookings matching this filter status yet."
              actionTitle="Book a Pro"
              onAction={() => router.push('/(customer)/workers')}
            />
          }
          renderItem={({ item }) => {
            const bookingId = String(item._id || item.id);
            const currentStatus = item.bookingStatus || item.status || 'PENDING';
            const isPaid = item.paymentStatus === 'PAID' || ['CONFIRMED', 'PAID', 'WORKER_EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'STARTED'].includes(currentStatus);
            const canTrackLive = isPaid && isTrackableBooking(item);
            const isCashBooking = item.paymentMethod === 'CASH';
            const paymentMethodLabel = !item.paymentMethodSelected && !isCashBooking
              ? 'Payment method not selected'
              : isCashBooking
                ? 'Pay After Service'
                : 'Online Payment';
            const categoryName = item.category?.name || item.serviceCategoryId?.name || item.serviceCategoryName || item.categoryName || 'Service Booking';
            const isCustomWork = Boolean(item.isCustomWork);
            const hasWorker = Boolean(item.worker?.name || item.workerId?.name || item.workerName);
            const workerName = item.worker?.name || item.workerId?.name || (typeof item.worker === 'string' ? item.worker : '') || item.workerName || (isCustomWork ? 'Awaiting Professional' : 'Assigned Professional');
            const scheduledDate = item.scheduledStart || item.bookingDate;
            const dateStr = item.preferredDate || formatBookingDateIST(scheduledDate);
            const timeStr = item.preferredTime || formatBookingTimeIST(item.scheduledStart, item.bookingTime || item.startTime);
            const durationStr = item.durationMinutes ? `${Math.round(item.durationMinutes / 60)} hrs` : `${item.durationHours || 2} hrs`;
            const priceVal = isCustomWork && item.customerBudgetPaise && !item.totalAmountPaise && !item.totalAmount
              ? Math.round(item.customerBudgetPaise / 100).toLocaleString('en-IN')
              : formatBookingAmount(item);

            return (
              <TouchableOpacity
                style={styles.card}
                onPress={() => router.push(`/(customer)/booking/details/${bookingId}`)}
                activeOpacity={0.8}
              >
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    {isCustomWork ? (
                      <View style={styles.customWorkBadge}>
                        <Ionicons name="sparkles" size={11} color="#C2410C" />
                        <Text style={styles.customWorkBadgeText}>Customer Custom Work</Text>
                      </View>
                    ) : null}
                    <Text style={styles.categoryTitle}>
                      {isCustomWork && item.customWorkTitle ? item.customWorkTitle : categoryName}
                    </Text>
                    {isCustomWork ? (
                      <Text style={styles.customCategorySub}>
                        {categoryName}{item.subcategoryName ? ` • ${item.subcategoryName}` : ''}
                      </Text>
                    ) : item.subcategoryName ? <Text style={styles.customCategorySub}>{item.subcategoryName}</Text> : null}
                  </View>
                  <Badge status={currentStatus} />
                </View>

                {isCustomWork && item.customWorkDescription ? (
                  <View style={styles.customDescBox}>
                    <Text style={styles.customDescText}>{item.customWorkDescription}</Text>
                  </View>
                ) : null}
                {!isCustomWork && item.workDescription ? (
                  <View style={styles.customDescBox}>
                    <Text style={styles.customDescText}>{item.workDescription}</Text>
                  </View>
                ) : null}

                <View style={styles.detailsRow}>
                  <Ionicons name="person-outline" size={16} color={colors.textSecondary} />
                  <Text style={styles.detailText}>
                    {hasWorker ? workerName : (isCustomWork ? 'Awaiting matching professional' : workerName)}
                  </Text>
                </View>

                {item.serviceAddress ? (
                  <View style={styles.detailsRow}>
                    <Ionicons name="location-outline" size={16} color={colors.textSecondary} />
                    <Text style={styles.detailText} numberOfLines={2}>{item.serviceAddress}</Text>
                  </View>
                ) : null}

                <View style={styles.detailsRow}>
                  <Ionicons name="time-outline" size={16} color={colors.textSecondary} />
                  <Text style={styles.detailText}>
                    {dateStr}{timeStr ? ` at ${timeStr}` : ''}{isCustomWork ? '' : ` (${durationStr})`}
                  </Text>
                </View>

                <View style={styles.detailsRow}>
                  <Ionicons
                    name={isCashBooking ? 'cash-outline' : 'card-outline'}
                    size={16}
                    color={colors.textSecondary}
                  />
                  <Text style={styles.detailText}>{paymentMethodLabel}</Text>
                </View>

                <View style={styles.cardFooter}>
                  <Text style={styles.priceText}>
                    {isCustomWork && !item.customerBudgetPaise && !item.totalAmountPaise && !item.totalAmount
                      ? 'Budget: Open'
                      : `${isCustomWork ? 'Budget: ' : ''}₹${priceVal}`}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                    {canTrackLive && (
                      <TouchableOpacity
                        style={styles.trackingBtn}
                        onPress={() => router.push(`/(customer)/booking/tracking/${bookingId}` as any)}
                      >
                        <Ionicons name="navigate" size={12} color="#10B981" />
                        <Text style={styles.trackingBtnText}>Track Live</Text>
                      </TouchableOpacity>
                    )}
                    <View style={styles.linkRow}>
                      <Text style={styles.viewDetailsLink}>Details</Text>
                      <Ionicons name="arrow-forward" size={14} color={colors.accent} />
                    </View>
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    gap: spacing.xs,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.md,
    alignItems: 'center',
    backgroundColor: colors.surfaceSecondary,
  },
  tabBtnActive: {
    backgroundColor: colors.primary,
  },
  tabText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: colors.textPrimary,
  },
  listContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  categoryTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  detailText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginLeft: spacing.sm,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  priceText: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  viewDetailsLink: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  trackingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.md,
  },
  trackingBtnText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: '#059669',
  },
  customWorkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    marginBottom: 4,
  },
  customWorkBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#C2410C',
  },
  customCategorySub: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 2,
  },
  customDescBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginTop: 8,
    marginBottom: 6,
  },
  customDescText: {
    fontSize: 12.5,
    color: colors.textPrimary,
    lineHeight: 18,
  },
});
