import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Alert,
  Linking,
  TextInput,
  useWindowDimensions
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { MobileHeader } from '../../components/MobileHeader';
import { LoadingState } from '../../components/LoadingState';
import { EmptyState } from '../../components/EmptyState';
import Badge from '../../components/Badge';
import { BookingStatusTimeline } from '../../components/BookingStatusTimeline';
import { AppButton } from '../../components/AppButton';
import { Ionicons } from '@expo/vector-icons';
import api, { SOCKET_BASE_URL, getAuthenticatedHeaders } from '../../config/api';
import { useAuth } from '../../context/AuthContext';
import { storage } from '../../utils/storage';
import { WorkerLocationService } from '../../utils/WorkerLocationService';
import { colors, spacing, typography, radius, shadows } from '../../theme';
import {
  formatBookingAmount,
  formatInrFromPaise,
  getBookingAmountBreakdown,
  formatBookingDateIST,
  formatBookingTimeIST,
  normalizeBookingStatus,
} from '../../utils/formatters';
import { io, Socket } from 'socket.io-client';

export default function WorkerBookingsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { width: viewportWidth } = useWindowDimensions();
  const isNarrowScreen = viewportWidth < 520;
  const [jobs, setJobs] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [expandedProgressId, setExpandedProgressId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<'AUTH_ERROR' | 'SERVER_ERROR' | null>(null);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [workStatusById, setWorkStatusById] = useState<Record<string, any>>({});
  const bookingActionInFlightRef = useRef(new Set<string>());

  const socketRef = useRef<Socket | null>(null);
  const workerId = user?._id || user?.id || (user as any)?.userId;

  const fetchJobs = useCallback(async () => {
    setErrorState(null);
    console.log('[WORKER_BOOKINGS_FETCH_START]', { workerId });
    try {
      let res = await api.get('/bookings/worker', { params: { limit: 100 } })
        .catch(() => api.get('/bookings', { params: { limit: 100 } }));
      let data = Array.isArray(res?.data)
        ? res.data
        : res?.data?.bookings || res?.data?.jobs || res?.data?.data || [];

      const sorted = [...data].sort((a: any, b: any) => {
        const tA = new Date(a.createdAt || a.updatedAt || a.scheduledStart || 0).getTime();
        const tB = new Date(b.createdAt || b.updatedAt || b.scheduledStart || 0).getTime();
        return tB - tA;
      });

      console.log('[WORKER_BOOKINGS_FETCH_SUCCESS]', { count: sorted.length });
      setJobs(sorted);

      const token = await storage.getItem('accessToken');
      if (token && workerId) {
        WorkerLocationService.syncWorkerTracking(data, token, workerId).catch(() => {});
      }
    } catch (err: any) {
      console.error('[WORKER_BOOKINGS_FETCH_ERROR]', err?.response?.status, err?.message);
      if (err.response?.status === 401 || err.response?.status === 403) {
        setErrorState('AUTH_ERROR');
      } else {
        setErrorState('SERVER_ERROR');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [workerId]);

  useFocusEffect(
    useCallback(() => {
      fetchJobs();
    }, [fetchJobs])
  );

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
        });

        socket.on('booking:created', () => fetchJobs());
        socket.on('booking:updated', () => fetchJobs());
        socket.on('notification', () => fetchJobs());
        socketRef.current = socket;
      } catch (e) {
        // socket setup non-fatal
      }
    };

    setupSocket();

    return () => {
      if (socket) {
        socket.disconnect();
      }
    };
  }, [fetchJobs]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchJobs();
  };

  useEffect(() => {
    const startedIds = jobs
      .filter((job) => ['STARTED', 'IN_PROGRESS'].includes(job.bookingStatus || job.status))
      .map((job) => String(job.id || job._id));
    if (!startedIds.length) return;
    let active = true;
    const refreshTimers = async () => {
      const entries = await Promise.all(startedIds.map(async (bookingId) => {
        try {
          const headers = await getAuthenticatedHeaders();
          const response = await api.get(`/bookings/${bookingId}/work-status`, { headers });
          return [bookingId, response.data] as const;
        } catch (err: any) {
          console.warn('[WORK_STATUS_FETCH_FAILED]', {
            bookingId,
            status: err?.response?.status,
            errorCode: err?.response?.data?.errorCode,
          });
          return [bookingId, null] as const;
        }
      }));
      if (!active) return;
      setWorkStatusById((previous) => {
        const next = { ...previous };
        for (const [bookingId, status] of entries) {
          if (status) next[bookingId] = status;
        }
        return next;
      });
    };
    refreshTimers();
    const interval = setInterval(refreshTimers, 30000);
    const localTimer = setInterval(() => {
      setWorkStatusById((previous) => {
        const next = { ...previous };
        for (const bookingId of startedIds) {
          const current = next[bookingId];
          const job = jobs.find((candidate) => String(candidate.id || candidate._id) === bookingId);
          if (
            current
            && !job?.workPausedAt
            && !current.actualWorkCompletedAt
            && !current.isFinalized
            && current.bookingStatus !== 'COMPLETED'
          ) {
            next[bookingId] = {
              ...current,
              activeDurationSeconds: Number(current.activeDurationSeconds || 0) + 1,
            };
          }
        }
        return next;
      });
    }, 1000);
    return () => {
      active = false;
      clearInterval(interval);
      clearInterval(localTimer);
    };
  }, [jobs]);

  const verifyCustomerOtp = async (bookingId: string) => {
    const booking = jobs.find((job) => String(job.id || job._id) === bookingId);
    if (normalizeBookingStatus(booking?.bookingStatus || booking?.status) !== 'WORKER_EN_ROUTE') {
      Alert.alert('Not En-Route', 'The customer OTP can only be verified after you start en-route.');
      await fetchJobs();
      return;
    }
    if (booking?.startOtpVerified === true) {
      await fetchJobs();
      return;
    }
    const otp = (otpInputs[bookingId] || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      Alert.alert('Invalid OTP', 'Enter the 6-digit customer OTP.');
      return;
    }
    const actionKey = `verify-otp:${bookingId}`;
    if (bookingActionInFlightRef.current.has(actionKey)) return;
    bookingActionInFlightRef.current.add(actionKey);
    setActionLoadingId(bookingId);
    try {
      await api.post(`/bookings/${bookingId}/start-otp/verify`, { otp });
      Alert.alert('OTP Verified', 'Start Work is now unlocked.');
      await fetchJobs();
    } catch (err: any) {
      Alert.alert('Verification Failed', err.response?.data?.message || 'Unable to verify OTP.');
    } finally {
      bookingActionInFlightRef.current.delete(actionKey);
      setActionLoadingId((current) => current === bookingId ? null : current);
    }
  };

  const startWork = async (bookingId: string) => {
    const booking = jobs.find((job) => String(job.id || job._id) === bookingId);
    if (
      normalizeBookingStatus(booking?.bookingStatus || booking?.status) !== 'WORKER_EN_ROUTE' ||
      booking?.startOtpVerified !== true
    ) {
      Alert.alert('Unable to Start', 'Start En-Route and verify the customer OTP before starting work.');
      await fetchJobs();
      return;
    }
    const actionKey = `start-work:${bookingId}`;
    if (bookingActionInFlightRef.current.has(actionKey)) return;
    bookingActionInFlightRef.current.add(actionKey);
    setActionLoadingId(bookingId);
    try {
      const response = await api.post(`/bookings/${bookingId}/start-work`);
      Alert.alert('Work Started', `Server time: ${new Date(response.data.actualWorkStartedAt).toLocaleString()}`);
      await fetchJobs();
    } catch (err: any) {
      Alert.alert('Unable to Start', err.response?.data?.message || 'Work start was rejected.');
    } finally {
      bookingActionInFlightRef.current.delete(actionKey);
      setActionLoadingId((current) => current === bookingId ? null : current);
    }
  };

  const pauseWork = async (bookingId: string) => {
    setActionLoadingId(bookingId);
    try {
      const headers = await getAuthenticatedHeaders();
      await api.post(`/bookings/${bookingId}/pause-work`, {}, { headers });
      await fetchJobs();
    } catch (err: any) {
      Alert.alert('Unable to Pause', err.response?.data?.message || 'Work could not be paused.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const resumeWork = async (bookingId: string) => {
    setActionLoadingId(bookingId);
    try {
      const headers = await getAuthenticatedHeaders();
      await api.post(`/bookings/${bookingId}/resume-work`, {}, { headers });
      await fetchJobs();
    } catch (err: any) {
      Alert.alert('Unable to Resume', err.response?.data?.message || 'Work could not be resumed.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const completeWork = async (bookingId: string) => {
    if (!bookingId) {
      Alert.alert('Unable to Complete', 'Booking ID is missing.');
      return;
    }
    setActionLoadingId(bookingId);
    try {
      const headers = await getAuthenticatedHeaders();
      if (!headers.Authorization) {
        Alert.alert('Session Required', 'Your worker session is unavailable. Sign in again.');
        return;
      }
      const response = await api.post(`/bookings/${bookingId}/complete-work`, {}, { headers });
      Alert.alert(
        'Work Completed',
        typeof response.data?.finalBillPaise === 'number'
          ? `Final bill: ₹${(response.data.finalBillPaise / 100).toFixed(2)}`
          : 'The final bill is ready for customer review.'
      );
      await fetchJobs();
    } catch (err: any) {
      const message = err?.response?.data?.message || err?.userMessage || 'Unable to complete the work.';
      Alert.alert('Complete Job Failed', message);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleBookingAction = async (
    bookingId: string,
    action: 'accept' | 'reject' | 'en-route' | 'start' | 'request-completion' | 'confirm-completion' | 'cash-payment/collect' | 'payment/online'
  ) => {
    const actionKey = `${action}:${bookingId}`;
    if (bookingActionInFlightRef.current.has(actionKey)) return;
    bookingActionInFlightRef.current.add(actionKey);
    setActionLoadingId(bookingId);
    try {
      if (action === 'reject') {
        await api.post(`/bookings/${bookingId}/reject`, { reason: 'Worker unavailable' });
      } else if (action === 'cash-payment/collect') {
        await api.post(`/bookings/${bookingId}/cash-payment/collect`);
      } else if (action === 'request-completion') {
        await completeWork(bookingId);
        return;
      } else {
        const response = await api.post(`/bookings/${bookingId}/${action}`);
        const updatedBooking = response.data?.booking;
        if (action === 'en-route' && updatedBooking?.bookingStatus === 'WORKER_EN_ROUTE') {
          setJobs((current) => current.map((job) =>
            String(job.id || job._id) === bookingId ? { ...job, ...updatedBooking } : job
          ));
        }
      }
      Alert.alert('Success', `Booking status updated successfully.`);
      await fetchJobs();
    } catch (err: any) {
      const msg = err.response?.data?.message || `Failed to perform action.`;
      Alert.alert('Action Failed', msg);
    } finally {
      bookingActionInFlightRef.current.delete(actionKey);
      setActionLoadingId((current) => current === bookingId ? null : current);
    }
  };

  const filteredJobs = jobs.filter((j) => {
    const status = j.bookingStatus || j.status || 'PENDING';
    if (activeTab === 'ALL') return true;
    if (activeTab === 'REQUESTS' || activeTab === 'PENDING') {
      return ['REQUESTED', 'PENDING', 'PAYMENT_PENDING', 'PAID'].includes(status);
    }
    if (activeTab === 'ACTIVE') {
      return ['ACCEPTED', 'CONFIRMED', 'WORKER_EN_ROUTE', 'STARTED', 'IN_PROGRESS', 'COMPLETION_REQUESTED'].includes(status);
    }
    if (activeTab === 'COMPLETED') {
      return status === 'COMPLETED';
    }
    if (activeTab === 'CANCELLED') {
      return ['CANCELLED', 'REJECTED'].includes(status);
    }
    return true;
  });

  return (
    <View style={styles.container}>
      <MobileHeader title="Assigned Bookings" showBack={false} />

      {/* Filter Tabs */}
      <ScrollView
        horizontal
        style={styles.tabsRow}
        contentContainerStyle={styles.tabsContent}
        showsHorizontalScrollIndicator={false}
      >
        {[
          { key: 'ALL', label: 'All' },
          { key: 'REQUESTS', label: 'Requests' },
          { key: 'ACTIVE', label: 'Active' },
          { key: 'COMPLETED', label: 'Completed' },
          { key: 'CANCELLED', label: 'Cancelled' },
        ].map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={[styles.tabBtn, activeTab === tab.key && styles.tabBtnActive]}
            onPress={() => setActiveTab(tab.key)}
            activeOpacity={0.7}
          >
            <Text style={[styles.tabText, activeTab === tab.key && styles.tabTextActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading && !refreshing ? (
        <LoadingState message="Fetching assigned bookings from server..." />
      ) : errorState === 'AUTH_ERROR' ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Session Expired"
          description="Please sign in as a worker to access assigned jobs."
          actionTitle="Sign In"
          onAction={() => router.replace('/worker/login')}
        />
      ) : (
        <FlatList
          data={filteredJobs}
          keyExtractor={(item) => String(item.id || item._id)}
          contentContainerStyle={[
            styles.listContent,
            isNarrowScreen && styles.listContentNarrow,
          ]}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
          }
          ListEmptyComponent={
            <EmptyState
              icon="briefcase-outline"
              title="No Bookings Found"
              description="No assigned customer bookings found under this tab."
            />
          }
          renderItem={({ item }) => {
            if (!item) return null;
            const bookingId = String(item.id || item._id);
            const status = normalizeBookingStatus(item.bookingStatus || item.status || 'PENDING');
            const isProcessing = actionLoadingId === bookingId;

            const categoryTitle = item.category?.name || item.serviceCategoryId?.name || item.serviceCategoryName || item.categoryName || 'Service Request';
            const isCustomWork = Boolean(item.isCustomWork);
            const customerName = item.customer?.name || item.customerId?.name || (typeof item.customer === 'string' ? item.customer : '') || item.customerName || 'Customer';
            const customerPhone = item.customer?.phone || null;
            const address = item.serviceAddress || item.addressSnapshot?.addressLine || item.address || 'Customer Service Location';
            const bookingNum = item.bookingNumber || `BK-${bookingId.substring(0, 8).toUpperCase()}`;
            const dateDisplay = item.preferredDate || formatBookingDateIST(item.scheduledStart || item.bookingDate);
            const timeDisplay = item.preferredTime || formatBookingTimeIST(item.scheduledStart, item.bookingTime);
            const durationDisplay = !isCustomWork && item.durationMinutes ? `(${Math.round(item.durationMinutes / 60)} hrs)` : '';
            const originalAmountPaise = Number(
              item.originalBookingAmountPaise ??
              item.pricingSnapshot?.customerTotalPaise ??
              item.totalAmount ??
              0
            );
            const commissionPaise = Number(
              item.platformCommissionPaise ??
              item.pricingSnapshot?.commissionAmountPaise ??
              item.commissionAmount ??
              0
            );
            const workerPayoutPaise = Number(
              item.workerPayoutPaise ??
              item.pricingSnapshot?.workerEarningPaise ??
              item.workerEarning ??
              0
            );
            const originalAmountVal = formatInrFromPaise(originalAmountPaise);
            const commissionVal = formatInrFromPaise(commissionPaise);
            const workerPayoutVal = formatInrFromPaise(workerPayoutPaise);
            const amountBreakdown = getBookingAmountBreakdown(item);
            const finalBillingSnapshot = item.finalBillingSnapshot;
            const finalTotalPaise = Number(
              finalBillingSnapshot?.finalTotalPaise ?? item.finalBillPaise
            );
            const finalDurationSeconds = Number(
              finalBillingSnapshot?.actualDurationSeconds ?? item.activeWorkDurationSeconds
            );
            const hasFinalBilling = ['COMPLETION_REQUESTED', 'COMPLETED'].includes(status)
              && Number.isFinite(finalTotalPaise);

            const isPaidPendingAccept = status === 'PAID' || (status === 'REQUESTED' && (isCustomWork || item.paymentMethod === 'CASH'));
            const isConfirmedOrAccepted = status === 'CONFIRMED' || status === 'ACCEPTED';
            const isEnRoute = status === 'WORKER_EN_ROUTE';
            const isStarted = status === 'STARTED' || status === 'IN_PROGRESS';
            const isCompletionRequested = status === 'COMPLETION_REQUESTED';

            return (
              <View style={[
                styles.card,
                isNarrowScreen && styles.cardNarrow,
              ]}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    {isCustomWork ? (
                      <View style={styles.customWorkBadge}>
                        <Ionicons name="sparkles" size={11} color="#C2410C" />
                        <Text style={styles.customWorkBadgeText}>Customer Custom Work</Text>
                      </View>
                    ) : null}
                    <Text style={styles.categoryTitle}>
                      {isCustomWork && item.customWorkTitle ? item.customWorkTitle : categoryTitle}
                    </Text>
                    <Text style={styles.bookingNumberText}>
                      #{bookingNum}{isCustomWork ? ` • ${categoryTitle}` : ''}{item.subcategoryName ? ` / ${item.subcategoryName}` : ''}
                    </Text>
                  </View>
                  <Badge status={status} />
                </View>

                {isCustomWork && item.customWorkDescription ? (
                  <View style={styles.customDescBox}>
                    <Text style={styles.customDescTitle}>Work Description</Text>
                    <Text style={styles.customDescText}>{item.customWorkDescription}</Text>
                  </View>
                ) : null}
                {!isCustomWork && item.workDescription ? (
                  <View style={styles.customDescBox}>
                    <Text style={styles.customDescTitle}>Work Details</Text>
                    <Text style={styles.customDescText}>{item.workDescription}</Text>
                  </View>
                ) : null}

                {/* Customer Row with Call option */}
                <View style={styles.detailsRow}>
                  <Ionicons name="person-outline" size={15} color={colors.textSecondary} />
                  <Text style={styles.detailText}>{customerName}</Text>
                  {customerPhone ? (
                    <TouchableOpacity
                      style={styles.callBtn}
                      onPress={() => Linking.openURL(`tel:${customerPhone}`)}
                    >
                      <Ionicons name="call" size={12} color="#16A34A" />
                      <Text style={styles.callBtnText}>Call</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {/* Date & Time */}
                <View style={styles.detailsRow}>
                  <Ionicons name="time-outline" size={15} color={colors.textSecondary} />
                  <Text style={styles.detailText}>
                    {dateDisplay} {timeDisplay} {durationDisplay}
                  </Text>
                </View>

                {/* Address */}
                <View style={styles.detailsRow}>
                  <Ionicons name="location-outline" size={15} color={colors.textSecondary} />
                  <Text style={styles.detailText} numberOfLines={2}>
                    {address}
                  </Text>
                </View>

                {/* Notes if any */}
                {item.customerNotes ? (
                  <View style={styles.notesBox}>
                    <Text style={styles.notesText}>Note: "{item.customerNotes}"</Text>
                  </View>
                ) : null}

                {/* Work Progress & Status Timeline Toggle */}
                <TouchableOpacity
                  style={styles.progressToggleBtn}
                  onPress={() =>
                    setExpandedProgressId((prev) => (prev === bookingId ? null : bookingId))
                  }
                  activeOpacity={0.75}
                >
                  <Ionicons name="list-outline" size={14} color={colors.accentDark} />
                  <Text style={styles.progressToggleText}>
                    {expandedProgressId === bookingId ? 'Hide Work Progress' : 'Update Status / View Progress'}
                  </Text>
                  <Ionicons
                    name={expandedProgressId === bookingId ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={colors.accentDark}
                  />
                </TouchableOpacity>

                {expandedProgressId === bookingId ? (
                  <BookingStatusTimeline booking={item} compact />
                ) : null}

                {/* Footer & Actions */}
                <View style={[
                  styles.cardFooter,
                  isNarrowScreen && styles.cardFooterNarrow,
                ]}>
                  <View style={[styles.footerInfo, isNarrowScreen && styles.footerInfoNarrow]}>
                    {['CANCELLED', 'REJECTED', 'REFUNDED', 'FAILED'].includes(status) ? (
                      <>
                        <Text style={styles.earningLabel}>Booking Status</Text>
                        <Text style={[styles.priceText, { color: '#DC2626' }]}>{status}</Text>
                        <Text style={styles.earningLabel}>No worker earning</Text>
                      </>
                    ) : (
                      <>
                        <Text style={styles.earningLabel}>Base Service Amount</Text>
                        <Text style={styles.detailText}>₹{formatInrFromPaise(amountBreakdown.baseAmountPaise)}</Text>
                        {amountBreakdown.discountAmountPaise > 0 ? (
                          <>
                            <Text style={styles.earningLabel}>Discount</Text>
                            <Text style={styles.detailText}>- ₹{formatInrFromPaise(amountBreakdown.discountAmountPaise)}</Text>
                          </>
                        ) : null}
                        <Text style={styles.earningLabel}>Customer Payable</Text>
                        <Text style={styles.detailText}>₹{formatInrFromPaise(amountBreakdown.customerTotalPaise)}</Text>
                        {commissionPaise > 0 ? (
                          <>
                            <Text style={styles.earningLabel}>
                              {Number.isFinite(Number(item.pricingSnapshot?.commissionPercentageBps))
                                ? `Company Commission (${(Number(item.pricingSnapshot.commissionPercentageBps) / 100).toFixed(0)}%)`
                                : 'Company Commission'}
                            </Text>
                            <Text style={styles.detailText}>- ₹{commissionVal}</Text>
                          </>
                        ) : null}
                        {item.cashCommissionSettlement ? (
                          <>
                            <Text style={styles.earningLabel}>Commission Deducted from Wallet</Text>
                            <Text style={styles.detailText}>
                              ₹{formatInrFromPaise(item.cashCommissionSettlement.commissionDeductedFromWalletPaise ?? 0)}
                            </Text>
                            {(item.cashCommissionSettlement.outstandingCommissionPaise ?? 0) > 0 ? (
                              <>
                                <Text style={[styles.earningLabel, { color: '#DC2626' }]}>Outstanding Company Commission</Text>
                                <Text style={[styles.detailText, { color: '#DC2626' }]}>
                                  ₹{formatInrFromPaise(item.cashCommissionSettlement.outstandingCommissionPaise)}
                                </Text>
                              </>
                            ) : null}
                          </>
                        ) : null}
                        <Text style={styles.earningLabel}>Your Net Earning</Text>
                        <Text style={styles.priceText}>
                          {isCustomWork && !workerPayoutPaise ? 'Open Quote' : `₹${workerPayoutVal}`}
                        </Text>
                        {hasFinalBilling ? (
                          <>
                            {Number.isFinite(finalDurationSeconds) ? (
                              <>
                                <Text style={styles.earningLabel}>Actual Work Time</Text>
                                <Text style={styles.detailText}>
                                  {Math.floor(finalDurationSeconds / 3600)}h {Math.floor((finalDurationSeconds % 3600) / 60)}m
                                </Text>
                              </>
                            ) : null}
                            <Text style={styles.earningLabel}>Final Customer Bill</Text>
                            <Text style={styles.priceText}>₹{formatInrFromPaise(finalTotalPaise)}</Text>
                          </>
                        ) : null}
                      </>
                    )}
                  </View>

                  {/* Contextual Action Buttons */}
                  <View style={[
                    styles.actionsContainer,
                    isNarrowScreen && styles.actionsContainerNarrow,
                  ]}>
                    {isPaidPendingAccept ? (
                      <View style={styles.actionRowWrap}>
                        <AppButton
                          title="Reject"
                          size="sm"
                          fullWidth={false}
                          variant="secondary"
                          style={styles.actionButtonFlex}
                          onPress={() => handleBookingAction(bookingId, 'reject')}
                          loading={isProcessing}
                        />
                        <AppButton
                          title="Accept Job"
                          size="sm"
                          fullWidth={false}
                          variant="primary"
                          style={styles.actionButtonFlex}
                          onPress={() => handleBookingAction(bookingId, 'accept')}
                          loading={isProcessing}
                        />
                      </View>
                    ) : isConfirmedOrAccepted ? (
                      <View style={styles.actionRowWrap}>
                        <AppButton
                          title="Start En-Route"
                          size="sm"
                          fullWidth={false}
                          variant="primary"
                          style={styles.actionButtonFlex}
                          onPress={() => handleBookingAction(bookingId, 'en-route')}
                          loading={isProcessing}
                        />
                      </View>
                    ) : isEnRoute ? (
                      <View style={styles.actionRowWrap}>
                        <AppButton
                          title="Live GPS"
                          size="sm"
                          fullWidth={false}
                          variant="secondary"
                          style={styles.actionButtonFlex}
                          onPress={() => router.push(`/(worker)/tracking/${bookingId}` as any)}
                        />
                        {item.startOtpVerified === true ? (
                          <AppButton
                            title="Start Work"
                            size="sm"
                            fullWidth={false}
                            variant="primary"
                            style={styles.actionButtonFlex}
                            onPress={() => startWork(bookingId)}
                            loading={isProcessing}
                          />
                        ) : (
                          <View style={styles.otpActionRow}>
                            <TextInput
                              value={otpInputs[bookingId] || ''}
                              onChangeText={(value) => setOtpInputs((prev) => ({ ...prev, [bookingId]: value.replace(/\D/g, '').slice(0, 6) }))}
                              placeholder="6-digit OTP"
                              keyboardType="number-pad"
                              maxLength={6}
                              style={styles.otpInput}
                            />
                            <AppButton
                              title="Verify OTP"
                              size="sm"
                              fullWidth={false}
                              variant="primary"
                              style={styles.otpVerifyButton}
                              onPress={() => verifyCustomerOtp(bookingId)}
                              loading={isProcessing}
                            />
                          </View>
                        )}
                      </View>
                    ) : isStarted ? (
                      <View style={styles.startedActions}>
                        {workStatusById[bookingId]?.activeDurationSeconds != null ? (
                          <Text style={styles.timerText}>
                            Timer: {Math.floor(workStatusById[bookingId].activeDurationSeconds / 3600)}h {Math.floor((workStatusById[bookingId].activeDurationSeconds % 3600) / 60)}m
                          </Text>
                        ) : null}
                        <Text style={styles.timerText}>
                          Reserved LOT: {item.durationMinutes ? `${item.durationMinutes / 60} hrs` : '1 hr'}
                        </Text>
                        {workStatusById[bookingId]?.estimate?.lotOvertimeMinutes != null &&
                          workStatusById[bookingId].estimate.lotOvertimeMinutes > 0 ? (
                          <Text style={styles.timerText}>
                            LOT overtime: {workStatusById[bookingId].estimate.lotOvertimeMinutes} min · ₹{(workStatusById[bookingId].estimate.overtimeChargePaise / 100).toFixed(2)}
                          </Text>
                        ) : null}
                        <View style={styles.actionRowWrap}>
                        <AppButton
                          title="Live GPS"
                          size="sm"
                          fullWidth={false}
                          variant="secondary"
                          style={styles.actionButtonFlex}
                          onPress={() => router.push(`/(worker)/tracking/${bookingId}` as any)}
                        />
                        {item.workPausedAt ? (
                          <AppButton
                            title="Resume"
                            size="sm"
                            fullWidth={false}
                            variant="secondary"
                            style={styles.actionButtonFlex}
                            onPress={() => resumeWork(bookingId)}
                            loading={isProcessing}
                          />
                        ) : (
                          <AppButton
                            title="Pause"
                            size="sm"
                            fullWidth={false}
                            variant="secondary"
                            style={styles.actionButtonFlex}
                            onPress={() => pauseWork(bookingId)}
                            loading={isProcessing}
                          />
                        )}
                        <AppButton
                          title="Complete Job"
                          size="sm"
                          fullWidth={false}
                          variant="primary"
                          style={styles.actionButtonFlex}
                          onPress={() => completeWork(bookingId)}
                          loading={isProcessing}
                        />
                        </View>
                      </View>
                    ) : (item.paymentStatus === 'PAID' && Number(item.outstandingBalancePaise || 0) > 0 && item.outstandingPaymentStatus === 'PENDING' && Boolean(item.cashConfirmedBy || item.cashConfirmedAt) && ['CONFIRMED', 'APPROVED'].includes(String(item.finalBillStatus || '').toUpperCase())) ? (
                      <View style={styles.actionRowWrap}>
                        <AppButton
                          title={`Collect Remaining Cash ₹${(Number(item.outstandingBalancePaise || 0) / 100).toFixed(2)}`}
                          size="sm"
                          fullWidth={false}
                          variant="primary"
                          style={styles.actionButtonFlex}
                          onPress={() => handleBookingAction(bookingId, 'cash-payment/collect')}
                          loading={isProcessing}
                        />
                      </View>
                    ) : isCompletionRequested ? (
                      item.paymentStatus !== 'PAID' ? (
                        item.paymentMethod !== 'ONLINE' ? (
                          <View style={styles.actionRowWrap}>
                            <AppButton
                              title="Record Cash"
                              size="sm"
                              fullWidth={false}
                              variant="primary"
                              style={styles.actionButtonFlex}
                              onPress={() => handleBookingAction(bookingId, 'cash-payment/collect')}
                              loading={isProcessing}
                            />
                            <AppButton
                              title="Online / UPI"
                              size="sm"
                              fullWidth={false}
                              variant="outline"
                              style={styles.actionButtonFlex}
                              onPress={() => handleBookingAction(bookingId, 'payment/online')}
                              loading={isProcessing}
                            />
                          </View>
                        ) : (
                          <View style={styles.waitingBadge}>
                            <Ionicons name="hourglass-outline" size={13} color="#D97706" />
                            <Text style={styles.waitingText}>Waiting for Online / UPI Payment</Text>
                          </View>
                        )
                      ) : (
                        <View style={styles.waitingBadge}>
                          <Ionicons name="hourglass-outline" size={13} color="#D97706" />
                          <Text style={styles.waitingText}>Awaiting Customer Approval</Text>
                        </View>
                      )
                    ) : status === 'COMPLETED' ? (
                      <View style={styles.completedBadge}>
                        <Ionicons name="checkmark-circle" size={14} color="#16A34A" />
                        <Text style={styles.completedText}>Completed</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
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
    flexGrow: 0,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  tabsContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 6,
    flexGrow: 1,
  },
  tabBtn: {
    minWidth: 70,
    minHeight: 44,
    flexShrink: 0,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSecondary,
  },
  tabBtnActive: {
    backgroundColor: colors.primary,
  },
  tabText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: colors.textPrimary,
  },
  listContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    alignItems: 'stretch',
  },
  listContentNarrow: {
    paddingHorizontal: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
  },
  cardNarrow: {
    padding: spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
  },
  categoryTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  bookingNumberText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
    marginTop: 2,
    flexShrink: 1,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 5,
  },
  detailText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginLeft: spacing.sm,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  callBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  callBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#16A34A',
  },
  notesBox: {
    backgroundColor: '#FFFBEB',
    padding: 8,
    borderRadius: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#FEF3C7',
  },
  notesText: {
    fontSize: 12,
    color: '#92400E',
    fontStyle: 'italic',
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    gap: spacing.sm,
  },
  cardFooterNarrow: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  footerInfo: {
    flex: 1,
    flexShrink: 1,
    minWidth: 120,
  },
  footerInfoNarrow: {
    width: '100%',
  },
  earningLabel: {
    fontSize: 10,
    color: '#94A3B8',
    textTransform: 'uppercase',
    fontWeight: '700',
  },
  priceText: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.success,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    maxWidth: '58%',
    minWidth: 0,
    flexShrink: 1,
  },
  actionsContainerNarrow: {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
  },
  actionRowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    width: '100%',
    minWidth: 0,
  },
  actionButtonFlex: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 120,
    minWidth: 112,
    minHeight: 44,
  },
  otpActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    width: '100%',
    minWidth: 0,
  },
  otpInput: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    flexBasis: 120,
    height: 38,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  otpVerifyButton: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 112,
    minHeight: 44,
  },
  startedActions: {
    alignItems: 'stretch',
    gap: 6,
    width: '100%',
  },
  timerText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'right',
  },
  waitingBadge: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    maxWidth: '100%',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  waitingText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D97706',
    flexShrink: 1,
  },
  completedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  completedText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#16A34A',
  },
  progressToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: colors.accentLight,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#FED7AA',
    marginTop: 6,
    marginBottom: 4,
  },
  progressToggleText: {
    flex: 1,
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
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
  customDescBox: {
    backgroundColor: '#FFFBEB',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 10,
    marginBottom: 8,
  },
  customDescTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  customDescText: {
    fontSize: 12.5,
    color: colors.textPrimary,
    lineHeight: 18,
  },
});
