import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
  RefreshControl,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MobileHeader } from '../../../../components/MobileHeader';
import { AppButton } from '../../../../components/AppButton';
import { LoadingState } from '../../../../components/LoadingState';
import { EmptyState } from '../../../../components/EmptyState';
import { ProfileAvatar } from '../../../../components/ProfileAvatar';
import Badge from '../../../../components/Badge';
import { BookingStatusTimeline } from '../../../../components/BookingStatusTimeline';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../../context/AuthContext';
import api, { SOCKET_BASE_URL } from '../../../../config/api';
import { storage } from '../../../../utils/storage';
import { io, Socket } from 'socket.io-client';
import { colors, spacing, typography, radius, shadows } from '../../../../theme';
import {
  formatBookingAmount,
  formatBookingDateIST,
  formatBookingTimeIST,
  formatBookingDateTimeIST,
  normalizeBookingStatus,
} from '../../../../utils/formatters';

export default function BookingDetailsScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const { user } = useAuth();

  const rawId = Array.isArray(id) ? id[0] : id;

  const [booking, setBooking] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [startOtp, setStartOtp] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState<string | null>(null);
  const [generatingOtp, setGeneratingOtp] = useState(false);
  const [workStatus, setWorkStatus] = useState<any>(null);

  const isProcessingPaymentRef = useRef(false);
  const isFetchingOtpRef = useRef(false);

  const saveOtpState = useCallback(async (otp: string, expiresAt: string) => {
    if (!/^\d{6}$/.test(otp) || !expiresAt) return;
    setStartOtp(otp);
    setOtpExpiresAt(expiresAt);
    if (rawId) {
      await storage.setItem(
        `WORK_START_OTP:${rawId}`,
        JSON.stringify({ otp, expiresAt })
      );
    }
  }, [rawId]);

  const retrieveExistingStartOtp = useCallback(async (): Promise<boolean> => {
    if (!rawId) return false;
    const otpRes = await api.get(`/bookings/${rawId}/start-otp`);
    if (/^\d{6}$/.test(otpRes.data?.otp || '') && otpRes.data?.expiresAt) {
      await saveOtpState(otpRes.data.otp, otpRes.data.expiresAt);
      return true;
    }
    return false;
  }, [rawId, saveOtpState]);

  const fetchDetails = useCallback(async (isSilent = false) => {
    if (!rawId) return;
    if (!isSilent) setLoading(true);
    try {
      const res = await api.get(`/bookings/${rawId}`);
      const b = res.data?.booking || res.data;
      setBooking(b);

      const otpCacheKey = `WORK_START_OTP:${rawId}`;
      if (!b.startOtpEligible || b.actualWorkStartedAt || b.startOtpVerified) {
        setStartOtp('');
        setOtpExpiresAt(null);
        await storage.removeItem(otpCacheKey);
        return;
      }

      const cachedOtp = await storage.getItem(otpCacheKey);
      let validCachedOtp = false;
      if (cachedOtp) {
        try {
          const parsed = JSON.parse(cachedOtp);
          if (
            /^\d{6}$/.test(parsed.otp || '') &&
            parsed.expiresAt &&
            new Date(parsed.expiresAt).getTime() > Date.now()
          ) {
            setStartOtp(parsed.otp);
            setOtpExpiresAt(parsed.expiresAt);
            validCachedOtp = true;
          } else {
            await storage.removeItem(otpCacheKey);
          }
        } catch {
          await storage.removeItem(otpCacheKey);
        }
      }

      if (
        !validCachedOtp &&
        !isFetchingOtpRef.current &&
        b.startOtpEligible &&
        !b.actualWorkStartedAt &&
        !b.startOtpVerified
      ) {
        isFetchingOtpRef.current = true;
        try {
          await retrieveExistingStartOtp();
        } catch (getOtpErr: any) {
          const status = getOtpErr?.response?.status;
          const errorCode = getOtpErr?.response?.data?.errorCode;
          if (status === 404 || status === 410 || errorCode === 'OTP_NOT_FOUND' || errorCode === 'OTP_EXPIRED') {
            try {
              const otpRes = await api.post(`/bookings/${rawId}/start-otp/generate`);
              if (/^\d{6}$/.test(otpRes.data?.otp || '') && otpRes.data?.expiresAt) {
                await saveOtpState(otpRes.data.otp, otpRes.data.expiresAt);
              }
            } catch (genErr: any) {
              if (genErr?.response?.data?.errorCode === 'OTP_ALREADY_ACTIVE') {
                await retrieveExistingStartOtp().catch(() => false);
              } else if (genErr?.response?.status !== 404) {
                console.warn('[START_OTP_AUTO_REVEAL]', genErr?.response?.data || genErr?.message);
              }
            }
          } else if (status !== 404) {
            console.warn('[START_OTP_AUTO_RETRIEVE]', getOtpErr?.response?.data || getOtpErr?.message);
          }
        } finally {
          isFetchingOtpRef.current = false;
        }
      }
    } catch (err: any) {
      console.error('Fetch booking details error:', err?.response?.data || err.message);
    } finally {
      if (!isSilent) setLoading(false);
      setRefreshing(false);
    }
  }, [rawId, retrieveExistingStartOtp, saveOtpState]);

  useEffect(() => {
    if (rawId) fetchDetails();
  }, [rawId, fetchDetails]);

  useEffect(() => {
    if (!rawId) return;
    let socket: Socket | null = null;
    const setupSocket = async () => {
      const token = await storage.getItem('accessToken');
      if (!token) return;
      socket = io(SOCKET_BASE_URL, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: true,
      });
      socket.on('booking:otp-generated', async (payload: any) => {
        if (String(payload?.bookingId || '') !== String(rawId)) return;
        if (!/^\d{6}$/.test(payload?.otp || '') || !payload?.expiresAt) return;
        setStartOtp(payload.otp);
        setOtpExpiresAt(payload.expiresAt);
        await storage.setItem(
          `WORK_START_OTP:${rawId}`,
          JSON.stringify({ otp: payload.otp, expiresAt: payload.expiresAt })
        );
      });
    };
    setupSocket();
    return () => {
      socket?.disconnect();
    };
  }, [rawId]);

  useEffect(() => {
    if (!rawId) return;
    let active = true;
    const refreshWork = async () => {
      try {
        const response = await api.get(`/bookings/${rawId}/work-status`);
        if (active) setWorkStatus(response.data);
      } catch (err: any) {
        console.warn('[WORK_STATUS_FETCH_FAILED]', {
          bookingId: rawId,
          status: err?.response?.status,
          errorCode: err?.response?.data?.errorCode,
        });
      }
    };
    refreshWork();
    const interval = setInterval(refreshWork, 30000);
    const localTimer = setInterval(() => {
      setWorkStatus((previous: any) => {
        if (
          !previous?.actualWorkStartedAt ||
          previous?.workPausedAt ||
          previous?.actualWorkCompletedAt ||
          previous?.isFinalized ||
          previous?.bookingStatus === 'COMPLETED'
        ) return previous;
        return {
          ...previous,
          activeDurationSeconds: Number(previous.activeDurationSeconds || 0) + 1,
        };
      });
    }, 1000);
    return () => {
      active = false;
      clearInterval(interval);
      clearInterval(localTimer);
    };
  }, [rawId]);

  const generateStartOtp = async () => {
    if (generatingOtp || isFetchingOtpRef.current || !rawId) return;
    isFetchingOtpRef.current = true;
    setGeneratingOtp(true);
    setPaymentError('');
    try {
      const response = await api.post(`/bookings/${rawId}/start-otp/generate`);
      await saveOtpState(response.data.otp, response.data.expiresAt);
      Alert.alert('Your Work Start OTP', response.data.otp);
    } catch (err: any) {
      if (err?.response?.data?.errorCode === 'OTP_ALREADY_ACTIVE') {
        try {
          const retrieved = await retrieveExistingStartOtp();
          if (retrieved) return;
        } catch {
          // Fall through to informative message below if retrieval is unavailable.
        }
      }
      setPaymentError(err.response?.data?.message || 'Unable to generate start OTP.');
    } finally {
      isFetchingOtpRef.current = false;
      setGeneratingOtp(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    fetchDetails(true);
  };

  const handleInitiatePayment = () => {
    if (!booking) return;
    const bId = booking.id || booking._id || rawId;
    const hasOutstanding = Number(booking.outstandingBalancePaise || 0) > 0 && booking.outstandingPaymentStatus === 'PENDING';
    router.push((hasOutstanding ? `/(customer)/booking/payment/${bId}?mode=outstanding` : `/(customer)/booking/payment/${bId}`) as any);
  };

  const handleConfirmCashPayment = async () => {
    setConfirming(true);
    setPaymentError('');
    try {
      await api.post(`/bookings/${rawId}/cash-payment/confirm`);
      await fetchDetails(true);
    } catch (err: any) {
      const message = err.response?.data?.message || err.message || 'Unable to confirm cash payment.';
      setPaymentError(message);
    } finally {
      setConfirming(false);
    }
  };

  const handleConfirmCompletion = async () => {
    if (!isPaid) {
      setPaymentError('Select and complete Cash or Online / UPI payment before approving completion.');
      return;
    }
    setConfirming(true);
    try {
      await api.post(`/bookings/${rawId}/confirm-completion`);
      fetchDetails(true);
    } catch (err: any) {
      const message = err.response?.data?.message || err.message || 'Unable to confirm service completion.';
      setPaymentError(message);
      console.error('Confirm completion error:', message);
    } finally {
      setConfirming(false);
    }
  };

  const handleCancelBooking = async () => {
    if (cancelling) return;
    Alert.alert('Cancel Booking', 'Are you sure you want to cancel this booking request?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel',
        style: 'destructive',
        onPress: async () => {
          if (cancelling) return;
          setCancelling(true);
          try {
            await api.post(`/bookings/${rawId}/cancel`, {
              reason: 'Cancelled by customer',
            });
            await fetchDetails(true);
          } catch (err: any) {
            Alert.alert('Error', err.response?.data?.message || 'Failed to cancel booking.');
          } finally {
            setCancelling(false);
          }
        },
      },
    ]);
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Booking Details" showBack />
        <LoadingState message="Fetching booking details..." />
      </View>
    );
  }

  if (!booking) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Booking Details" showBack />
        <EmptyState
          icon="alert-circle-outline"
          title="Booking Not Found"
          description="The requested booking details could not be found."
          actionTitle="Back to Bookings"
          onAction={() => router.replace('/(customer)/bookings')}
        />
      </View>
    );
  }

  const currentStatus = booking.bookingStatus || booking.status || 'PENDING';
  const finalBillingSnapshot = workStatus?.finalBillingSnapshot || booking.finalBillingSnapshot;
  const isWorkFinalized = Boolean(
    finalBillingSnapshot
    || workStatus?.isFinalized
    || workStatus?.actualWorkCompletedAt
    || booking.actualWorkCompletedAt
    || currentStatus === 'COMPLETED'
  );
  const displayedWorkDurationSeconds = isWorkFinalized
    ? finalBillingSnapshot?.actualDurationSeconds
      ?? workStatus?.activeDurationSeconds
      ?? booking.activeWorkDurationSeconds
    : workStatus?.activeDurationSeconds;
  const finalTotalPaise = finalBillingSnapshot?.finalTotalPaise
    ?? workStatus?.finalBillPaise
    ?? booking.finalBillPaise
    ?? booking.totalAmount
    ?? 0;
  const paymentStatus = booking.paymentStatus || 'PENDING';
  const isCashBooking = booking.paymentMethod === 'CASH';
  const paymentMethodLabel = !booking.paymentMethodSelected && !isCashBooking
    ? 'Not selected'
    : isCashBooking
      ? 'Pay After Service'
      : 'Online Payment';
  const isPaid = paymentStatus === 'PAID' || ['CONFIRMED', 'PAID', 'WORKER_EN_ROUTE', 'IN_PROGRESS', 'STARTED'].includes(currentStatus);
  const canCancel = ['PENDING', 'PAYMENT_PENDING', 'ASSIGNED', 'CONFIRMED'].includes(currentStatus);

  const scheduledDate = booking.scheduledStart || booking.bookingDate;
  const formattedDate = formatBookingDateIST(scheduledDate);
  const formattedTime = formatBookingTimeIST(booking.scheduledStart, booking.bookingTime || booking.startTime);

  const displayAddress =
    booking.serviceAddress ||
    (typeof booking.address === 'string' ? booking.address : '') ||
    (booking.addressSnapshot
      ? `${booking.addressSnapshot.houseNumber || ''} ${booking.addressSnapshot.street || ''}, ${booking.addressSnapshot.locality ? booking.addressSnapshot.locality + ', ' : ''}${booking.addressSnapshot.city || ''} - ${booking.addressSnapshot.pincode || ''}`.trim()
      : 'Registered service address');

  const workerObj = booking.workerId || booking.worker;
  const durationText = booking.durationMinutes
    ? `${Math.round(booking.durationMinutes / 60)} hrs`
    : `${booking.durationHours || 2} hrs`;

  return (
    <View style={styles.container}>
      <MobileHeader title="Booking Details" showBack />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
        }
      >
        {/* Status Hero Card */}
        <View style={styles.statusCard}>
          <Text style={styles.bookingIdText}>
            Booking #{booking.bookingNumber || String(booking._id || booking.id || rawId).substring(0, 8)}
          </Text>
          <View style={styles.statusBadgeRow}>
            <Badge status={currentStatus} />
          </View>
          <Text style={styles.dateText}>
            Scheduled for {formattedDate} at {formattedTime}
          </Text>
        </View>

        {/* Work Status Progress Timeline */}
        <BookingStatusTimeline booking={booking} />

        {booking.startOtpEligible && !booking.actualWorkStartedAt && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Customer Work Start OTP</Text>
            {booking.startOtpVerified ? (
              <Text style={[styles.priceLabel, { textAlign: 'center', color: '#16A34A', fontWeight: '700' }]}>
                Start OTP verified by professional. Work can begin now.
              </Text>
            ) : startOtp && (!otpExpiresAt || new Date(otpExpiresAt).getTime() > Date.now()) ? (
              <>
                <Text style={{ fontSize: 32, fontWeight: '800', letterSpacing: 8, textAlign: 'center', color: colors.primaryDark }}>{startOtp}</Text>
                {otpExpiresAt ? <Text style={[styles.priceLabel, { textAlign: 'center' }]}>Expires {new Date(otpExpiresAt).toLocaleString()}</Text> : null}
              </>
            ) : (
              <AppButton
                title="Generate Work Start OTP"
                variant="primary"
                icon="key-outline"
                loading={generatingOtp}
                disabled={generatingOtp}
                onPress={generateStartOtp}
              />
            )}
          </View>
        )}

        {(workStatus?.actualWorkStartedAt || booking.actualWorkStartedAt || finalBillingSnapshot?.actualWorkStartedAt) && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{isWorkFinalized ? 'Work Duration' : 'Live Work Timer'}</Text>
            {displayedWorkDurationSeconds != null ? (
              <Text style={styles.totalVal}>
                {Math.floor(displayedWorkDurationSeconds / 3600)}h {Math.floor((displayedWorkDurationSeconds % 3600) / 60)}m
              </Text>
            ) : null}
            {workStatus?.estimate ? (
              <>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Reserved LOT</Text><Text style={styles.priceVal}>{Math.round((workStatus.estimate.reservedLotDurationMinutes || workStatus.estimate.bookedDurationMinutes || 60) / 60 * 100) / 100} hrs</Text></View>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Active working time</Text><Text style={styles.priceVal}>{workStatus.estimate.activeWorkingMinutes || 0} min</Text></View>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Billable time</Text><Text style={styles.priceVal}>{workStatus.estimate.billableMinutes || 60} min</Text></View>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Base charge</Text><Text style={styles.priceVal}>₹{(workStatus.estimate.baseChargePaise / 100).toFixed(2)}</Text></View>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Grace period</Text><Text style={styles.priceVal}>{workStatus.estimate.graceMinutes ?? 5} minutes free</Text></View>
                <View style={styles.priceRow}><Text style={styles.priceLabel}>Additional charge</Text><Text style={styles.priceVal}>₹{(workStatus.estimate.overtimeChargePaise / 100).toFixed(2)}</Text></View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>{isWorkFinalized ? 'Final total' : 'Estimated total'}</Text>
                  <Text style={styles.totalVal}>
                    ₹{((isWorkFinalized ? finalTotalPaise : workStatus.estimate.finalChargePaise) / 100).toFixed(2)}
                  </Text>
                </View>
              </>
            ) : null}
          </View>
        )}

        {/* Payment Error Notice */}
        {paymentError ? (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle" size={18} color={colors.error} />
            <Text style={styles.errorCardText}>{paymentError}</Text>
          </View>
        ) : null}

        {/* Assigned Worker Info */}
        {workerObj && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Assigned Professional</Text>
            <View style={styles.workerRow}>
              <ProfileAvatar user={workerObj} size="lg" showBadge />
              <View style={styles.workerInfo}>
                <Text style={styles.workerName}>
                  {workerObj?.name || workerObj?.fullName || booking.workerName || 'Assigned Professional'}
                </Text>
                <Text style={styles.workerPhone}>
                  {workerObj?.phone || 'Contact via platform support'}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Service Address */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Service Address</Text>
          <View style={styles.addressRow}>
            <Ionicons name="location-outline" size={20} color={colors.accent} style={{ marginTop: 2 }} />
            <Text style={styles.addressText}>{displayAddress}</Text>
          </View>
        </View>

        {/* Service Category */}
        {(booking.serviceCategoryId || booking.category) && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Service Category</Text>
            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>Category</Text>
              <Text style={styles.priceVal}>
                {booking.serviceCategoryId?.name || booking.category?.name || 'Home Service'}
              </Text>
            </View>
            {booking.subcategoryName ? (
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>Subcategory</Text>
                <Text style={styles.priceVal}>{booking.subcategoryName}</Text>
              </View>
            ) : null}
            {booking.workDescription ? (
              <View style={styles.addressRow}>
                <Ionicons name="document-text-outline" size={18} color={colors.textSecondary} style={{ marginTop: 2 }} />
                <Text style={styles.addressText}>{booking.workDescription}</Text>
              </View>
            ) : null}
          </View>
        )}

        {/* Payment & Amount Breakdown */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Payment Details</Text>

          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Service Duration</Text>
            <Text style={styles.priceVal}>{durationText}</Text>
          </View>

          {booking.baseAmount != null && (
            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>Base Service Fee</Text>
              <Text style={styles.priceVal}>₹{formatBookingAmount(booking.baseAmount)}</Text>
            </View>
          )}


          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Payment Method</Text>
            <Text style={styles.priceVal}>{paymentMethodLabel}</Text>
          </View>

          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Payment Status</Text>
            <Text style={[styles.priceVal, isPaid ? styles.paidText : styles.pendingText]}>
              {paymentStatus}
            </Text>
          </View>

          {isPaid && (
            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>Escrow Protection</Text>
              <Text style={[styles.priceVal, { color: '#16A34A', fontWeight: '700' }]}>
                PROTECTED / HELD
              </Text>
            </View>
          )}

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Total Amount</Text>
            <Text style={styles.totalVal}>
              ₹{formatBookingAmount(booking)}
            </Text>
          </View>
        </View>

        {booking.finalBillStatus === 'CONFIRMED'
          && booking.outstandingPaymentStatus === 'PENDING'
          && Number(booking.outstandingBalancePaise || 0) > 0
          && Number(booking.outstandingBalancePaidPaise || 0) < Number(booking.outstandingBalancePaise || 0)
          && isPaid
          && !isCashBooking ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Outstanding Overtime Payment</Text>
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Amount Due</Text>
              <Text style={styles.totalVal}>
                ₹{((Number(booking.outstandingBalancePaise || 0) - Number(booking.outstandingBalancePaidPaise || 0)) / 100).toFixed(2)}
              </Text>
            </View>
            <AppButton
              title="Pay Outstanding Balance"
              variant="primary"
              icon="card-outline"
              onPress={() => router.push({
                pathname: '/(customer)/booking/payment/[id]',
                params: { id: String(rawId), mode: 'outstanding' },
              } as any)}
            />
          </View>
        ) : booking.outstandingPaymentStatus === 'PAID' ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Outstanding Overtime Payment</Text>
            <Text style={[styles.priceVal, { color: '#16A34A', fontWeight: '700' }]}>PAID</Text>
          </View>
        ) : null}

        {/* If payment is pending: allow customer to complete payment directly */}
        {!isPaid && !isCashBooking && currentStatus !== 'CANCELLED' && currentStatus !== 'REJECTED' && (
          <AppButton
            title={`Pay Now • ₹${formatBookingAmount(booking)}`}
            variant="primary"
            icon="card-outline"
            loading={paying}
            onPress={handleInitiatePayment}
            style={{ marginTop: spacing.sm }}
          />
        )}

        {/* Completion Confirmation Action */}
        {currentStatus === 'COMPLETION_REQUESTED' && (
          isPaid && !(Number(booking.outstandingBalancePaise || 0) > 0 && booking.outstandingPaymentStatus === 'PENDING') ? (
            <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
              <AppButton
                title="Approve Final Bill & Complete"
                variant="primary"
                icon="checkmark-circle-outline"
                loading={confirming}
                onPress={handleConfirmCompletion}
              />
            </View>
          ) : (isCashBooking || (Number(booking.outstandingBalancePaise || 0) > 0 && booking.outstandingPaymentStatus === 'PENDING')) ? (
            <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
              {isPaid && Number(booking.outstandingBalancePaise || 0) > 0 && (
                <View style={{ padding: spacing.sm, borderRadius: 10, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FED7AA', gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12, color: '#78716C' }}>Initial Payment (PAID)</Text>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: '#1C1917' }}>{`₹${(Number(booking.totalAmount || 0) / 100).toFixed(2)}`}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12, color: '#C2410C', fontWeight: '600' }}>Additional Amount Payable</Text>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#C2410C' }}>{`₹${(Number(booking.outstandingBalancePaise || 0) / 100).toFixed(2)}`}</Text>
                  </View>
                </View>
              )}
              <AppButton
                title="Confirm Cash Handed to Worker"
                variant="primary"
                icon="cash-outline"
                loading={confirming}
                onPress={handleConfirmCashPayment}
              />
              <AppButton
                title={isPaid ? `Pay Additional Amount (₹${(Number(booking.outstandingBalancePaise || 0) / 100).toFixed(2)})` : 'Pay Online / UPI'}
                variant="outline"
                icon="card-outline"
                loading={paying}
                onPress={handleInitiatePayment}
              />
            </View>
          ) : null
        )}

        {/* Live Tracking Action */}
        {isPaid && currentStatus !== 'COMPLETED' && currentStatus !== 'CANCELLED' && (
          <AppButton
            title="🧭 Track Worker"
            variant="secondary"
            icon="navigate-outline"
            onPress={() => router.push(`/(customer)/booking/tracking/${rawId}` as any)}
            style={{ marginTop: spacing.md }}
          />
        )}

        {canCancel && (
          <AppButton
            title="Cancel Booking"
            variant="danger"
            onPress={handleCancelBooking}
            loading={cancelling}
            style={{ marginTop: spacing.md }}
          />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl * 2,
  },
  statusCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  bookingIdText: {
    fontSize: typography.sizes.sm,
    color: colors.textMuted,
    fontWeight: typography.weights.bold,
  },
  statusBadgeRow: {
    marginVertical: spacing.md,
  },
  dateText: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: colors.error,
    padding: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  errorCardText: {
    flex: 1,
    fontSize: typography.sizes.sm,
    color: colors.error,
    fontWeight: typography.weights.medium,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  sectionTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  workerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  workerInfo: {
    marginLeft: spacing.md,
  },
  workerName: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  workerPhone: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  addressText: {
    flex: 1,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    marginLeft: spacing.sm,
    lineHeight: 20,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  priceLabel: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
  },
  priceVal: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  paidText: {
    color: colors.success,
  },
  pendingText: {
    color: colors.accent,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  totalLabel: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  totalVal: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
});
