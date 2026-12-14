import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import RazorpayCheckout from 'react-native-razorpay';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { MobileHeader } from '../../../../components/MobileHeader';
import { LoadingState } from '../../../../components/LoadingState';
import { EmptyState } from '../../../../components/EmptyState';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../../config/api';
import { storage } from '../../../../utils/storage';
import { useAuth } from '../../../../context/AuthContext';
import { colors, spacing, typography, radius, shadows } from '../../../../theme';
import {
  formatBookingAmount,
  formatBookingDateTimeIST,
  normalizeBookingStatus,
  resolveBookingId,
} from '../../../../utils/formatters';

export default function BookingPaymentScreen() {
  const { id, mode } = useLocalSearchParams();
  const isOutstandingPayment = Array.isArray(mode) ? mode[0] === 'outstanding' : mode === 'outstanding';
  const router = useRouter();
  const { user } = useAuth();

  const rawId = Array.isArray(id) ? id[0] : id;

  const [booking, setBooking] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [paymentStatusText, setPaymentStatusText] = useState('Connecting to secure payment gateway...');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<'ONLINE' | 'CASH'>('ONLINE');
  const [paymentMethodLocked, setPaymentMethodLocked] = useState(false);

  const isProcessingRef = useRef(false);
  const paymentChoiceInFlightRef = useRef(false);
  const paymentMethodLockedRef = useRef(false);
  const paymentOrderAttemptRef = useRef(0);

  const fetchBooking = useCallback(async (options: { preserveError?: boolean; silent?: boolean } = {}) => {
    if (!rawId) return null;
    if (!options.silent) setLoading(true);
    if (!options.preserveError) setErrorMessage('');
    paymentChoiceInFlightRef.current = false;
    paymentMethodLockedRef.current = false;
    setPaymentMethodLocked(false);
    try {
      const res = await api.get(`/bookings/${rawId}`);
      const b = res.data?.booking || res.data;
      setBooking(b);

      const paymentStatus = normalizeBookingStatus(b.paymentStatus);
      const isCashBooking = b.paymentMethod === 'CASH';
      setSelectedPaymentMethod(isCashBooking ? 'CASH' : 'ONLINE');
      paymentMethodLockedRef.current = Boolean(b.paymentMethodSelected);
      setPaymentMethodLocked(paymentMethodLockedRef.current);
      if (isCashBooking && paymentStatus !== 'PAID') {
        router.replace({ pathname: '/(customer)/booking/details/[id]', params: { id: rawId } } as any);
      }
      if (paymentStatus === 'PAID' && !isOutstandingPayment) {
        setIsSuccess(true);
        setTimeout(() => {
          router.replace({ pathname: '/(customer)/booking/details/[id]', params: { id: rawId } } as any);
        }, 1500);
      }
      return b;
    } catch (err: any) {
      console.error('Fetch booking error:', err?.response?.data || err.message);
      setErrorMessage(err?.response?.data?.message || err.userMessage || 'Failed to load booking details.');
      return null;
    } finally {
      if (!options.silent) setLoading(false);
    }
  }, [rawId, router, isOutstandingPayment]);

  useEffect(() => {
    fetchBooking();
    console.log('[PAYMENT_SCREEN_INIT]', { bookingId: rawId });
  }, [fetchBooking, rawId]);

  useFocusEffect(
    useCallback(() => {
      void fetchBooking({ preserveError: true, silent: true });
    }, [fetchBooking])
  );

  const updatePaymentMethod = async (paymentMethod: 'ONLINE' | 'CASH') => {
    if (!booking) return false;
    const bId = resolveBookingId(booking) || rawId;
    if (!bId) return false;

    setIsProcessingPayment(true);
    setPaymentStatusText('Checking latest booking state...');
    setErrorMessage('');
    try {
      // Refresh latest booking before submitting payment-method selection to prevent stale state
      const latestRes = await api.get(`/bookings/${bId}`);
      const latestBooking = latestRes.data?.booking || latestRes.data;
      if (latestBooking) {
        setBooking(latestBooking);
        const latestMethod = latestBooking.paymentMethod === 'CASH' ? 'CASH' : 'ONLINE';
        const latestStatus = normalizeBookingStatus(latestBooking.bookingStatus || latestBooking.status);
        const latestPayStatus = normalizeBookingStatus(latestBooking.paymentStatus);
        if (latestPayStatus === 'PAID') {
          setIsSuccess(true);
          setErrorMessage('This booking has already been paid.');
          return false;
        }
        if (latestBooking.paymentMethodSelected && latestMethod === paymentMethod) {
          setSelectedPaymentMethod(paymentMethod);
          paymentMethodLockedRef.current = true;
          setPaymentMethodLocked(true);
          return true;
        }
        if (latestBooking.paymentMethodSelected) {
          paymentMethodLockedRef.current = true;
          setPaymentMethodLocked(true);
          setSelectedPaymentMethod(latestMethod);
          setErrorMessage('A payment method has already been selected for this booking.');
          return false;
        }
        if (!['PAYMENT_PENDING', 'REQUESTED'].includes(latestStatus)) {
          setErrorMessage('Booking state changed. Please review the updated booking status.');
          return false;
        }
      }

      setPaymentStatusText('Updating booking payment method...');
      const response = await api.patch(`/bookings/${bId}/payment-method`, { paymentMethod });
      const updatedBooking = response.data?.booking || response.data;
      setBooking(updatedBooking);
      setSelectedPaymentMethod(paymentMethod);
      paymentMethodLockedRef.current = true;
      setPaymentMethodLocked(true);
      return true;
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err.userMessage ||
        'Could not update the payment method. Refresh the booking and try again.';
      setErrorMessage(msg);
      if (err?.response?.status === 409) {
        await fetchBooking({ preserveError: true, silent: true });
      }
      return false;
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handleChooseOnlinePayment = async () => {
    if (paymentChoiceInFlightRef.current || isProcessingRef.current) return;
    if (isOutstandingPayment) {
      await handleLaunchRazorpay();
      return;
    }
    if (paymentMethodLockedRef.current) {
      if (selectedPaymentMethod === 'ONLINE') await handleLaunchRazorpay();
      return;
    }
    paymentChoiceInFlightRef.current = true;
    try {
      const updated = await updatePaymentMethod('ONLINE');
      if (updated) await handleLaunchRazorpay();
    } finally {
      paymentChoiceInFlightRef.current = false;
    }
  };

  const handleChooseCashPayment = async () => {
    if (paymentChoiceInFlightRef.current || isProcessingRef.current) return;
    if (paymentMethodLockedRef.current) {
      if (selectedPaymentMethod === 'CASH') {
        router.replace({ pathname: '/(customer)/booking/details/[id]', params: { id: String(rawId) } } as any);
      }
      return;
    }
    paymentChoiceInFlightRef.current = true;
    try {
      const updated = await updatePaymentMethod('CASH');
      if (updated) {
        router.replace({ pathname: '/(customer)/booking/details/[id]', params: { id: String(rawId) } } as any);
      }
    } finally {
      paymentChoiceInFlightRef.current = false;
    }
  };

  // Launch official Razorpay Checkout session directly
  const handleLaunchRazorpay = async () => {
    if (isProcessingPayment || isProcessingRef.current || !booking) {
      return;
    }

    const bId = resolveBookingId(booking) || rawId;
    isProcessingRef.current = true;
    setIsProcessingPayment(true);
    setErrorMessage('');
    setPaymentStatusText('Creating secure Razorpay order...');

    console.log('[PAYMENT] Directly creating Razorpay order for booking:', bId);

    try {
      const attemptIndex = paymentOrderAttemptRef.current;
      const randKey = `payment-order-${bId}-${Date.now()}-${attemptIndex}`;
      const orderRes = await api.post(
        isOutstandingPayment ? '/payments/outstanding-order' : '/payments/orders',
        { bookingId: bId },
        { headers: { 'Idempotency-Key': randKey } }
      );

      if (!orderRes.data?.success || !orderRes.data?.data) {
        throw new Error(orderRes.data?.message || 'Failed to generate payment order');
      }

      const orderData = orderRes.data?.data || orderRes.data;
      const internalPaymentOrderId = orderData.internalPaymentOrderId || orderData.orderId;
      const razorpayOrderId = orderData.razorpayOrderId;

      if (
        orderData.status === 'FAILED' ||
        typeof razorpayOrderId !== 'string' ||
        !razorpayOrderId.startsWith('order_')
      ) {
        paymentOrderAttemptRef.current += 1;
        throw new Error('Could not initialize a valid Razorpay order. Please retry checkout.');
      }

      console.log('[PAYMENT] Razorpay order created:', {
        orderId: razorpayOrderId,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
      });

      // Persist pending payment context
      await storage.setItem(
        'SHADOWMEN_PENDING_PAYMENT',
        JSON.stringify({
          bookingId: bId,
          internalPaymentOrderId,
          razorpayOrderId,
        })
      );

      const amountInPaise = Number(orderData.amount);
      if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0) {
        throw new Error('The server returned an invalid payment amount.');
      }
      if (!orderData.publicKeyId || !String(orderData.publicKeyId).startsWith('rzp_')) {
        throw new Error('Online payment is not configured. Please choose cash or contact support.');
      }

      const options = {
        description: `Payment for Booking #${bId.substring(0, 8)}`,
        currency: orderData.currency || 'INR',
        key: orderData.publicKeyId,
        amount: amountInPaise,
        name: 'SHADOWMEN',
        order_id: razorpayOrderId,
        theme: { color: '#EA580C' },
        prefill: {
          email: user?.email || 'customer@example.com',
          contact: user?.phone || '9999999999',
          name: user?.name || 'Customer'
        }
      };

      let rzpData: any = null;
      try {
        if (RazorpayCheckout && typeof RazorpayCheckout.open === 'function') {
          rzpData = await RazorpayCheckout.open(options);
        } else {
          throw new Error('Native Razorpay module unavailable in current environment');
        }
      } catch (nativeErr: any) {
        console.warn('[PAYMENT] Razorpay Native Checkout notice:', nativeErr?.message || nativeErr);
        // Fallback: Open the server-served Razorpay checkout page.
        try {
          const checkoutUrl = `${api.defaults.baseURL}/payments/checkout/${internalPaymentOrderId}`;
          console.log('[PAYMENT] Opening WebBrowser checkout fallback:', checkoutUrl);
          await WebBrowser.openBrowserAsync(checkoutUrl);
        } catch (webErr: any) {
          throw new Error(webErr?.message || 'Unable to open Razorpay checkout. Your booking is still unpaid.');
        }
      }

      if (rzpData) {
        const rzpOrderId = rzpData.razorpay_order_id;
        const rzpPaymentId = rzpData.razorpay_payment_id;
        const rzpSig = rzpData.razorpay_signature;

        if (rzpOrderId && rzpPaymentId && rzpSig) {
          console.log('[PAYMENT] Verifying signature via backend...');
          setPaymentStatusText('Authorizing & verifying payment with bank...');

          const verifyRes = await api.post('/payments/verify', {
            internalPaymentOrderId,
            razorpay_order_id: rzpOrderId,
            razorpay_payment_id: rzpPaymentId,
            razorpay_signature: rzpSig,
          });

          if (verifyRes.data?.success) {
            console.log('[PAYMENT] Verified! Navigating to booking details...');
            await storage.removeItem('SHADOWMEN_PENDING_PAYMENT');
            await storage.removeItem('SHADOWMAN_PENDING_PAYMENT');
            setIsSuccess(true);
            const targetBookingId = verifyRes.data?.data?.bookingId || bId;
            setTimeout(() => {
              router.replace({
                pathname: '/(customer)/booking/details/[id]',
                params: { id: targetBookingId },
              } as any);
            }, 1200);
            return;
          } else {
            setErrorMessage(verifyRes.data?.message || 'Payment signature verification failed.');
          }
        }
      }

      // Check if booking was marked PAID in background
      try {
        const checkRes = await api.get(`/bookings/${bId}`);
        const bCheck = checkRes.data?.booking || checkRes.data;
        const pStatus = normalizeBookingStatus(bCheck?.paymentStatus);
        if (pStatus === 'PAID') {
          await storage.removeItem('SHADOWMEN_PENDING_PAYMENT');
          await storage.removeItem('SHADOWMAN_PENDING_PAYMENT');
          setIsSuccess(true);
          setTimeout(() => {
            router.replace({
              pathname: '/(customer)/booking/details/[id]',
              params: { id: bId },
            } as any);
          }, 1200);
          return;
        }
      } catch {
        // ignore
      }

      setErrorMessage('Payment is still pending. You can retry Razorpay checkout; the booking has not been marked paid.');
    } catch (err: any) {
      console.log('[PAYMENT_FAILED]', err?.response?.data?.message || err.message);
      const status = err?.response?.status;
      const code = err?.response?.data?.errorCode;
      if (code === 'PAYMENT_PROVIDER_AUTHENTICATION_FAILED') {
        setErrorMessage('Online payment is temporarily unavailable because the payment gateway rejected its credentials. Your booking is still unpaid.');
      } else if (status === 401) {
        setErrorMessage('Your session has expired. Sign in again before trying to pay.');
      } else if (status >= 500) {
        setErrorMessage('The payment service is temporarily unavailable. Your booking is still unpaid; please retry later.');
      } else {
        setErrorMessage(err?.response?.data?.message || err.userMessage || err.message || 'Payment process failed. Please try again.');
      }
      paymentOrderAttemptRef.current += 1;
    } finally {
      setIsProcessingPayment(false);
      isProcessingRef.current = false;
    }
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Secure Payment" showBack />
        <LoadingState message="Preparing secure payment checkout..." />
      </View>
    );
  }

  if (!booking) {
    return (
      <View style={styles.container}>
        <MobileHeader title="Secure Payment" showBack />
        <EmptyState
          icon="alert-circle-outline"
          title="Booking Not Found"
          description="Could not locate the requested booking for payment."
          actionTitle="Back to Bookings"
          onAction={() => router.replace('/(customer)/bookings')}
        />
      </View>
    );
  }

  const bId = resolveBookingId(booking) || rawId;
  const isFinalBillApproved = ['CONFIRMED', 'APPROVED'].includes(String(booking?.finalBillStatus || '').toUpperCase());
  const amountStr = isOutstandingPayment
    ? (Number(booking?.outstandingBalancePaise || 0) / 100).toFixed(2)
    : formatBookingAmount(booking);
  const dateTimeStr = formatBookingDateTimeIST(
    booking.scheduledStart || booking.bookingDate || booking.createdAt,
    booking.bookingTime
  );
  const categoryName =
    booking.category?.name ||
    booking.serviceCategoryId?.name ||
    booking.serviceCategoryName ||
    'Service Booking';
  const workerObj = booking.worker || booking.workerId;
  const workerName = workerObj?.name || booking.workerName || 'Assigned Professional';
  const isCashBooking = booking.paymentMethod === 'CASH';

  return (
    <View style={styles.container}>
      <MobileHeader title="Complete Payment" showBack />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {isSuccess ? (
          <View style={styles.card}>
            <View style={styles.successIconContainer}>
              <Ionicons name="checkmark-circle" size={58} color="#16A34A" />
            </View>
            <Text style={styles.successTitle}>PAYMENT SUCCESSFUL</Text>
            <Text style={styles.successSub}>
              {booking.paymentMethod === 'CASH'
                ? `Cash payment of ₹${amountStr} was recorded.`
                : `₹${amountStr} received securely via Razorpay Escrow.`}
            </Text>
            <Text style={[styles.successNote, { marginTop: spacing.md, fontStyle: 'italic' }]}>
              Redirecting to booking details...
            </Text>
          </View>
        ) : (
          <>
            {errorMessage ? (
              <View style={styles.errorBanner}>
                <Ionicons name="alert-circle" size={22} color="#EF4444" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.errorText}>Payment Pending</Text>
                  <Text style={styles.errorSubText}>{errorMessage}</Text>
                </View>
              </View>
            ) : null}

            {/* Booking Summary Card */}
            <View style={styles.card}>
              <View style={styles.orderHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.orderCategory}>{categoryName}</Text>
                  <Text style={styles.orderNumber}>
                    Booking #{booking.bookingNumber || bId.substring(0, 8)}
                  </Text>
                </View>
                <View style={styles.pendingBadge}>
                  <Text style={styles.pendingBadgeText}>{isCashBooking ? 'CASH PAYMENT' : 'PAYMENT PENDING'}</Text>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.infoRow}>
                <View style={styles.infoIconBox}>
                  <Ionicons name="person-outline" size={18} color="#EA580C" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.infoLabel}>Professional</Text>
                  <Text style={styles.infoVal}>{workerName}</Text>
                </View>
              </View>

              <View style={styles.infoRow}>
                <View style={styles.infoIconBox}>
                  <Ionicons name="calendar-outline" size={18} color="#EA580C" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.infoLabel}>Scheduled Date & Time (IST)</Text>
                  <Text style={styles.infoVal}>{dateTimeStr}</Text>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>Total Amount Payable</Text>
                <Text style={styles.priceVal}>₹{amountStr}</Text>
              </View>

              <View style={styles.escrowNotice}>
                <Ionicons name={isCashBooking ? 'cash-outline' : 'shield-checkmark'} size={16} color={isCashBooking ? '#EA580C' : '#16A34A'} />
                <Text style={styles.escrowNoticeText}>
                  {isCashBooking
                    ? 'Pay After Service: the worker can collect cash or request Online / UPI payment.'
                    : 'Online payment is held securely until service completion.'}
                </Text>
              </View>
            </View>

            <View style={styles.actionCard}>
              {isProcessingPayment ? (
                <View style={styles.processingBox}>
                  <ActivityIndicator size="large" color="#EA580C" style={{ marginBottom: spacing.md }} />
                  <Text style={styles.processingText}>{paymentStatusText}</Text>
                </View>
              ) : (
                <>
                  <View style={styles.paymentMethodCard}>
                    <Text style={styles.paymentMethodHeading}>
                      {isOutstandingPayment
                        ? (!isFinalBillApproved
                            ? 'Approve final bill before payment'
                            : 'Pay outstanding overtime balance')
                        : paymentMethodLocked ? 'Payment method selected' : 'Choose a payment method'}
                    </Text>
                    {isOutstandingPayment && isFinalBillApproved && Boolean(booking?.cashConfirmedAt || booking?.cashConfirmedBy) && booking?.outstandingPaymentStatus === 'PENDING' ? (
                      <View style={{ padding: spacing.md, borderRadius: 12, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FED7AA', gap: 6 }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: '#C2410C' }}>
                          Awaiting Worker Cash Collection
                        </Text>
                        <Text style={{ fontSize: 13, color: '#78716C', lineHeight: 18 }}>
                          {`You confirmed handing ₹${amountStr} to the worker. The worker must confirm collection.`}
                        </Text>
                      </View>
                    ) : isOutstandingPayment && !isFinalBillApproved ? (
                      <TouchableOpacity
                        accessibilityRole="button"
                        style={[styles.paymentMethodOption, styles.paymentMethodOptionSelected]}
                        onPress={async () => {
                          setIsProcessingPayment(true);
                          setPaymentStatusText('Approving final bill...');
                          setErrorMessage('');
                          try {
                            await api.post(`/bookings/${rawId}/confirm-completion`);
                            await fetchBooking();
                          } catch (err: any) {
                            setErrorMessage(err?.response?.data?.message || 'Unable to approve final bill.');
                          } finally {
                            setIsProcessingPayment(false);
                          }
                        }}
                      >
                        <Ionicons name="checkmark-circle-outline" size={20} color="#EA580C" />
                        <View style={styles.paymentMethodTextWrap}>
                          <Text style={styles.paymentMethodTitle}>Approve Final Bill (₹{amountStr})</Text>
                          <Text style={styles.paymentMethodCaption}>Confirm final overtime bill to unlock Cash or Online payment</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                      </TouchableOpacity>
                    ) : (
                      <>
                        {(isOutstandingPayment || (!paymentMethodLocked || selectedPaymentMethod === 'CASH')) ? (
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityState={{ selected: selectedPaymentMethod === 'CASH' }}
                            style={[styles.paymentMethodOption, selectedPaymentMethod === 'CASH' && styles.paymentMethodOptionSelected]}
                            onPress={isOutstandingPayment ? async () => {
                              setIsProcessingPayment(true);
                              setPaymentStatusText('Confirming cash handover...');
                              setErrorMessage('');
                              try {
                                await api.post(`/bookings/${rawId}/cash-payment/confirm`);
                                await fetchBooking();
                              } catch (err: any) {
                                setErrorMessage(err?.response?.data?.message || 'Unable to confirm cash payment.');
                              } finally {
                                setIsProcessingPayment(false);
                              }
                            } : handleChooseCashPayment}
                          >
                            <Ionicons name="cash-outline" size={20} color="#EA580C" />
                            <View style={styles.paymentMethodTextWrap}>
                              <Text style={styles.paymentMethodTitle}>
                                {isOutstandingPayment ? `Confirm Cash Handed to Worker (₹${amountStr})` : 'Cash'}
                              </Text>
                              <Text style={styles.paymentMethodCaption}>
                                {isOutstandingPayment ? 'Hand additional cash directly to the worker' : 'Pay After Service by Cash or Online / UPI'}
                              </Text>
                            </View>
                            {!paymentMethodLocked || isOutstandingPayment ? <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} /> : null}
                          </TouchableOpacity>
                        ) : null}
                        {(isOutstandingPayment || !paymentMethodLocked || selectedPaymentMethod === 'ONLINE') ? (
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityState={{ selected: selectedPaymentMethod === 'ONLINE' }}
                            style={[styles.paymentMethodOption, selectedPaymentMethod === 'ONLINE' && styles.paymentMethodOptionSelected]}
                            onPress={handleChooseOnlinePayment}
                          >
                            <Ionicons name="card-outline" size={20} color="#EA580C" />
                            <View style={styles.paymentMethodTextWrap}>
                              <Text style={styles.paymentMethodTitle}>
                                {isOutstandingPayment
                                  ? `Continue with Online Payment (₹${amountStr})`
                                  : paymentMethodLocked ? 'Continue with Online Payment' : 'Online Payment'}
                              </Text>
                              <Text style={styles.paymentMethodCaption}>Pay securely with Razorpay</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                          </TouchableOpacity>
                        ) : null}
                      </>
                    )}
                  </View>

                  <TouchableOpacity
                    style={styles.backBtn}
                    onPress={() => router.replace('/(customer)/bookings')}
                  >
                    <Text style={styles.backBtnText}>Pay Later / Back to Bookings</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </>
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
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  actionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: spacing.md,
    alignItems: 'center',
    ...shadows.sm,
  },
  paymentMethodCard: {
    width: '100%',
    gap: spacing.sm,
  },
  paymentMethodHeading: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  paymentMethodOption: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  paymentMethodOptionSelected: {
    borderColor: colors.accent,
    backgroundColor: '#FFF7ED',
  },
  paymentMethodTextWrap: {
    flex: 1,
  },
  paymentMethodTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  paymentMethodCaption: {
    fontSize: typography.sizes.xs,
    color: colors.textMuted,
    marginTop: 2,
  },
  orderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  orderCategory: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  orderNumber: {
    fontSize: typography.sizes.xs,
    color: colors.textMuted,
    marginTop: 2,
  },
  pendingBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  pendingBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
  },
  divider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginVertical: spacing.md,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  infoIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFF7ED',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: spacing.sm,
  },
  infoLabel: {
    fontSize: typography.sizes.xs,
    color: colors.textMuted,
  },
  infoVal: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginTop: 1,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  priceLabel: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.medium,
    color: colors.textSecondary,
  },
  priceVal: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: '#EA580C',
  },
  escrowNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#DCFCE7',
    marginTop: spacing.xs,
  },
  escrowNoticeText: {
    fontSize: 11,
    color: '#15803D',
    marginLeft: 6,
    flex: 1,
    fontWeight: '500',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FEE2E2',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  errorText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: '#B91C1C',
  },
  errorSubText: {
    fontSize: typography.sizes.xs,
    color: '#DC2626',
    marginTop: 2,
  },
  processingBox: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
    width: '100%',
  },
  processingText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    fontWeight: typography.weights.medium,
  },
  backBtn: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  backBtnText: {
    fontSize: typography.sizes.sm,
    color: colors.textMuted,
    fontWeight: typography.weights.medium,
  },
  successIconContainer: {
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  successTitle: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: '#16A34A',
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  successSub: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  successNote: {
    fontSize: typography.sizes.xs,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
