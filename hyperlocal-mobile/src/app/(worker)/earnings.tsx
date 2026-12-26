import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import Header from '../../components/Header';
import Button from '../../components/Button';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import {
  formatPaiseAsInr,
  formatPayoutDisplayStatus,
  normalizeCollectionResponse,
  normalizeLedgerHistory,
  normalizeWalletDetailsResponse,
} from '../../utils/workerDashboardState.mjs';

export default function WorkerEarningsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [wallet, setWallet] = useState<any>(null);
  const [completedBookings, setCompletedBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [payoutAccounts, setPayoutAccounts] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [payoutFormVisible, setPayoutFormVisible] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [payoutActionError, setPayoutActionError] = useState('');
  const [payoutActionSuccess, setPayoutActionSuccess] = useState('');
  const [modalError, setModalError] = useState('');

  const [addAccountVisible, setAddAccountVisible] = useState(false);
  const [accountType, setAccountType] = useState<'VPA' | 'BANK_ACCOUNT'>('VPA');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [vpa, setVpa] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [addingAccount, setAddingAccount] = useState(false);
  const [accountModalError, setAccountModalError] = useState('');

  const isSubmittingPayoutRef = useRef(false);
  const isSubmittingAccountRef = useRef(false);
  const payoutIdempotencyKeyRef = useRef<string | null>(null);

  const fetchWalletData = useCallback(async () => {
    try {
      setErrorMessage('');
      const [walletRes, bookingRes, accountsRes, payoutsRes] = await Promise.allSettled([
        api.get('/wallet/details').catch(() => api.get('/v1/wallet/details')),
        api.get('/bookings/worker?status=COMPLETED').catch(() => null),
        api.get('/workers/payout-accounts').catch(() => null),
        api.get('/workers/payouts').catch(() => null)
      ]);

      if (walletRes.status === 'fulfilled' && walletRes.value?.data) {
        setWallet(normalizeWalletDetailsResponse(walletRes.value.data));
      } else {
        setWallet(null);
        setErrorMessage('Unable to load wallet balances.');
      }

      if (bookingRes.status === 'fulfilled' && bookingRes.value?.data) {
        const raw = bookingRes.value.data;
        const list = Array.isArray(raw) ? raw : raw.bookings || raw.jobs || raw.data || [];
        setCompletedBookings(list);
      }
      if (accountsRes.status === 'fulfilled' && accountsRes.value?.data) {
        setPayoutAccounts(normalizeCollectionResponse(accountsRes.value.data));
      }
      if (payoutsRes.status === 'fulfilled' && payoutsRes.value?.data) {
        setPayouts(normalizeCollectionResponse(payoutsRes.value.data));
      }
    } catch (err) {
      console.error('Failed fetching wallet details:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchWalletData();
    }, [fetchWalletData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchWalletData();
  };

  const handleWithdraw = async () => {
    setPayoutActionError('');
    setPayoutActionSuccess('');
    setModalError('');
    const availablePaise = wallet?.balances?.available || 0;
    const outstandingPaise = wallet?.balances?.outstandingCommission || 0;
    const minPayoutPaise = wallet?.payoutPolicy?.available ? Number(wallet.payoutPolicy.minimumPayoutPaise || 0) : 0;

    if (outstandingPaise > 0) {
      const msg = `You have ₹${(outstandingPaise / 100).toFixed(2)} in outstanding company commission from cash bookings. It will be recovered automatically from upcoming wallet credits before payout.`;
      setPayoutActionError(msg);
      Alert.alert('Outstanding Company Commission', msg);
      return;
    }

    if (availablePaise <= 0) {
      const msg = 'You currently do not have any available balance to withdraw. Complete bookings to earn balance.';
      setPayoutActionError(msg);
      Alert.alert('Insufficient Balance', msg);
      return;
    }

    if (payoutAccounts.length === 0) {
      const msg = 'No payout account found. Add a bank account or UPI ID first to request a payout.';
      setPayoutActionError(msg);
      setAccountModalError('');
      setAddAccountVisible(true);
      return;
    }

    const verifiedAccount = payoutAccounts.find((item) =>
      item.status === 'ACTIVE' &&
      item.verificationStatus === 'VERIFIED' &&
      item.validationStatus === 'VALID'
    );
    if (!verifiedAccount) {
      const msg = 'Your payout account must be active and verified by admin before requesting a payout.';
      setPayoutActionError(msg);
      Alert.alert('Payout Account Verification Pending', msg);
      return;
    }

    if (minPayoutPaise > 0 && availablePaise < minPayoutPaise) {
      const remainingPaise = minPayoutPaise - availablePaise;
      const msg = `Minimum payout amount is ₹${(minPayoutPaise / 100).toFixed(2)}. You need ₹${(remainingPaise / 100).toFixed(2)} more in Available Balance to request a payout.`;
      setPayoutActionError(msg);
      Alert.alert('Minimum Payout Not Reached', msg);
      return;
    }

    payoutIdempotencyKeyRef.current = `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setWithdrawAmount((availablePaise / 100).toFixed(2));
    setPayoutFormVisible(true);
  };

  const submitAddPayoutAccount = async () => {
    if (isSubmittingAccountRef.current || addingAccount) return;
    setAccountModalError('');
    const cleanBeneficiary = beneficiaryName.trim();
    if (!cleanBeneficiary) {
      setAccountModalError('Beneficiary name is required.');
      return;
    }
    if (accountType === 'VPA') {
      const cleanVpa = vpa.trim();
      if (!/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/.test(cleanVpa)) {
        setAccountModalError('Enter a valid UPI ID (e.g., name@upi).');
        return;
      }
    } else {
      const cleanAcct = accountNumber.trim();
      const cleanIfsc = ifsc.trim().toUpperCase();
      if (!/^\d{6,18}$/.test(cleanAcct)) {
        setAccountModalError('Bank account number must be 6 to 18 digits.');
        return;
      }
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
        setAccountModalError('Enter a valid 11-character IFSC code.');
        return;
      }
    }

    isSubmittingAccountRef.current = true;
    setAddingAccount(true);
    try {
      await api.post('/workers/payout-accounts', {
        accountType,
        beneficiaryName: cleanBeneficiary,
        displayName: displayName.trim() || (accountType === 'VPA' ? 'UPI Account' : (bankName.trim() || 'Bank Account')),
        ...(accountType === 'VPA'
          ? { vpa: vpa.trim() }
          : {
              bankName: bankName.trim() || undefined,
              accountNumber: accountNumber.trim(),
              ifsc: ifsc.trim().toUpperCase(),
            }),
      });
      setAddAccountVisible(false);
      setBeneficiaryName('');
      setDisplayName('');
      setVpa('');
      setBankName('');
      setAccountNumber('');
      setIfsc('');
      setPayoutActionSuccess('Payout account added. Admin verification is required before requesting withdrawals.');
      await fetchWalletData();
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.message || 'Unable to add payout account.';
      setAccountModalError(msg);
    } finally {
      isSubmittingAccountRef.current = false;
      setAddingAccount(false);
    }
  };

  const submitPayout = async () => {
    if (isSubmittingPayoutRef.current || withdrawing) return;
    setModalError('');
    const amountPaise = Math.round(Number(withdrawAmount) * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      const msg = 'Enter a valid payout amount.';
      setModalError(msg);
      Alert.alert('Invalid Amount', msg);
      return;
    }
    const minPayoutPaise = wallet?.payoutPolicy?.available ? Number(wallet.payoutPolicy.minimumPayoutPaise || 0) : 0;
    if (minPayoutPaise > 0 && amountPaise < minPayoutPaise) {
      const remainingPaise = minPayoutPaise - amountPaise;
      const msg = `Minimum payout is ₹${(minPayoutPaise / 100).toFixed(2)}. Add ₹${(remainingPaise / 100).toFixed(2)} more to meet the minimum.`;
      setModalError(msg);
      return;
    }
    if (amountPaise > (wallet?.balances?.available || 0)) {
      const msg = 'Amount exceeds available balance.';
      setModalError(msg);
      Alert.alert('Insufficient Balance', msg);
      return;
    }
    isSubmittingPayoutRef.current = true;
    setWithdrawing(true);
    try {
      const account = payoutAccounts.find((item) =>
        item.isDefault &&
        item.status === 'ACTIVE' &&
        item.verificationStatus === 'VERIFIED' &&
        item.validationStatus === 'VALID'
      ) || payoutAccounts.find((item) =>
        item.status === 'ACTIVE' &&
        item.verificationStatus === 'VERIFIED' &&
        item.validationStatus === 'VALID'
      );
      if (!account) {
        const msg = 'Your payout account must be active, verified, and validated before requesting payout.';
        setModalError(msg);
        Alert.alert('Account Verification Required', msg);
        return;
      }
      const preferredMode = account.accountType === 'VPA' ? 'UPI' : 'IMPS';
      const idempotencyKey = payoutIdempotencyKeyRef.current || `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      payoutIdempotencyKeyRef.current = idempotencyKey;
      await api.post('/workers/payouts', {
        amountPaise,
        payoutAccountId: account.id,
        preferredMode,
        currency: 'INR'
      }, { headers: { 'Idempotency-Key': idempotencyKey } });
      payoutIdempotencyKeyRef.current = null;
      setPayoutFormVisible(false);
      setPayoutActionSuccess('Payout request submitted for administrative processing.');
      Alert.alert('Payout Requested', 'Your payout request has been submitted for administrative processing.');
      fetchWalletData();
    } catch (e: any) {
      const msg = e?.response?.data?.message || e?.message || 'Unable to submit payout.';
      setModalError(msg);
      Alert.alert('Payout Request Failed', msg);
    } finally {
      isSubmittingPayoutRef.current = false;
      setWithdrawing(false);
    }
  };

  const availablePaise = wallet?.balances?.available ?? 0;
  const totalEarnedPaise = wallet?.balances?.totalEarned ?? 0;
  const pendingPaise = wallet?.balances?.pending ?? 0;
  const processingPaise = wallet?.balances?.reserved ?? 0;
  const withdrawnPaise = wallet?.balances?.totalWithdrawn ?? 0;
  const outstandingCommissionPaise = wallet?.balances?.outstandingCommission ?? 0;
  const availableBal = formatPaiseAsInr(availablePaise).replace(/^[-]?₹/, '');
  const totalEarned = formatPaiseAsInr(totalEarnedPaise).replace(/^[-]?₹/, '');
  const pendingBal = formatPaiseAsInr(pendingPaise).replace(/^[-]?₹/, '');
  const processingBal = formatPaiseAsInr(processingPaise).replace(/^[-]?₹/, '');
  const withdrawnBal = formatPaiseAsInr(withdrawnPaise).replace(/^[-]?₹/, '');
  const outstandingCommissionBal = formatPaiseAsInr(outstandingCommissionPaise).replace(/^[-]?₹/, '');
  const historyList = normalizeLedgerHistory(wallet?.history);
  const primaryPayoutAccount = payoutAccounts.find((item) => item.isDefault) || payoutAccounts[0];
  const payoutAccountStatus = primaryPayoutAccount?.status === 'ACTIVE'
    && primaryPayoutAccount?.verificationStatus === 'VERIFIED'
    && primaryPayoutAccount?.validationStatus === 'VALID'
    ? 'VERIFIED'
    : primaryPayoutAccount?.verificationStatus === 'REJECTED'
      ? 'REJECTED'
      : primaryPayoutAccount?.status !== 'ACTIVE'
        ? 'INACTIVE'
        : 'PENDING';

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header title="Earnings & Wallet" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#EA580C']} />}
      >
        {errorMessage ? (
          <View style={styles.errorCard}>
            <Ionicons name="warning-outline" size={18} color="#B91C1C" />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {payoutActionError ? (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle-outline" size={18} color="#B91C1C" />
            <Text style={styles.errorText}>{payoutActionError}</Text>
          </View>
        ) : null}

        {payoutActionSuccess ? (
          <View style={[styles.errorCard, { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}>
            <Ionicons name="checkmark-circle-outline" size={18} color="#166534" />
            <Text style={[styles.errorText, { color: '#166534' }]}>{payoutActionSuccess}</Text>
          </View>
        ) : null}

        {/* Wallet Balance Hero Card */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>Available for Payout</Text>
          <Text style={styles.balanceValue}>₹{availableBal}</Text>
          {wallet?.payoutPolicy?.available && wallet.payoutPolicy.minimumPayoutPaise > 0 ? (
            <Text style={{ color: '#FFEDD5', fontSize: 12, marginTop: 4 }}>
              Minimum payout: ₹{(wallet.payoutPolicy.minimumPayoutPaise / 100).toFixed(2)}
              {availablePaise < wallet.payoutPolicy.minimumPayoutPaise
                ? ` • ₹${((wallet.payoutPolicy.minimumPayoutPaise - availablePaise) / 100).toFixed(2)} more required`
                : ''}
            </Text>
          ) : null}
          <Button
            title="Request Payout"
            onPress={handleWithdraw}
            loading={withdrawing}
            disabled={outstandingCommissionPaise > 0 || availablePaise <= 0 || withdrawing}
            style={styles.withdrawBtn}
          />
        </View>

        {outstandingCommissionPaise > 0 ? (
          <View style={[styles.errorCard, { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' }]}>
            <Ionicons name="alert-circle-outline" size={20} color="#B45309" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.errorText, { color: '#92400E', fontWeight: '700' }]}>
                Outstanding Company Commission: ₹{outstandingCommissionBal}
              </Text>
              <Text style={[styles.errorText, { color: '#92400E', marginTop: 2 }]}>
                This amount from cash bookings will be recovered automatically from future wallet credits before payout is enabled.
              </Text>
            </View>
          </View>
        ) : null}

        {/* Stats Grid */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Ionicons name="cash-outline" size={24} color="#16A34A" />
            <Text style={styles.statVal}>₹{totalEarned}</Text>
            <Text style={styles.statLbl}>Total Lifetime</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="checkmark-circle-outline" size={24} color="#EA580C" />
            <Text style={styles.statVal}>{completedBookings.length}</Text>
            <Text style={styles.statLbl}>Jobs Completed</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Ionicons name="time-outline" size={24} color="#D97706" />
            <Text style={styles.statVal}>₹{pendingBal}</Text>
            <Text style={styles.statLbl}>Pending</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="sync-outline" size={24} color="#2563EB" />
            <Text style={styles.statVal}>₹{processingBal}</Text>
            <Text style={styles.statLbl}>Processing</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="arrow-up-circle-outline" size={24} color="#16A34A" />
            <Text style={styles.statVal}>₹{withdrawnBal}</Text>
            <Text style={styles.statLbl}>Withdrawn</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Ionicons name="receipt-outline" size={24} color={outstandingCommissionPaise > 0 ? '#DC2626' : '#64748B'} />
            <Text style={[styles.statVal, outstandingCommissionPaise > 0 ? { color: '#DC2626' } : null]}>
              ₹{outstandingCommissionBal}
            </Text>
            <Text style={styles.statLbl}>Outstanding Commission</Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Payout Account</Text>
          {primaryPayoutAccount ? (
            <>
              <Text style={styles.txTitle}>
                {primaryPayoutAccount.accountType === 'VPA'
                  ? (primaryPayoutAccount.vpaMasked || primaryPayoutAccount.vpa || 'UPI account')
                  : `${primaryPayoutAccount.bankName || 'Bank account'} (${primaryPayoutAccount.accountNumberLast4 ? `••••${primaryPayoutAccount.accountNumberLast4}` : 'Masked'})`}
              </Text>
              <Text style={[
                styles.txDate,
                { color: payoutAccountStatus === 'VERIFIED' ? '#16A34A' : '#D97706', marginTop: 6 }
              ]}>
                {payoutAccountStatus === 'VERIFIED'
                  ? 'Verified'
                  : payoutAccountStatus === 'REJECTED'
                    ? 'Verification rejected'
                    : payoutAccountStatus === 'INACTIVE'
                      ? 'Payout account inactive'
                      : 'Verification pending'}
              </Text>
              <TouchableOpacity
                onPress={() => { setAccountModalError(''); setAddAccountVisible(true); }}
                style={{ marginTop: 10 }}
              >
                <Text style={{ color: '#EA580C', fontWeight: '700', fontSize: 13 }}>+ Add Another Bank / UPI Account</Text>
              </TouchableOpacity>
            </>
          ) : (
            <View>
              <Text style={styles.txDate}>
                No bank account or UPI ID is linked yet. Add a payout account to receive withdrawals.
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <TouchableOpacity
                  onPress={() => { setAccountModalError(''); setAddAccountVisible(true); }}
                  style={[styles.modeButton, styles.modeButtonActive]}
                >
                  <Text style={styles.modeTextActive}>Add Bank / UPI Account</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => router.push('/(worker)/profile')}
                  style={styles.modeButton}
                >
                  <Text style={styles.modeText}>Open Profile</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Payout History</Text>
          {payouts.length > 0 ? payouts.map((payout: any) => {
            const displayLabel = formatPayoutDisplayStatus(payout);
            const transferRef = payout.utr || payout.transferReference;
            const statusColor = displayLabel === 'Paid'
              ? '#16A34A'
              : ['Failed', 'Rejected', 'Reversed', 'Cancelled'].includes(displayLabel)
                ? '#DC2626'
                : displayLabel.startsWith('Processed')
                  ? '#B45309'
                  : '#2563EB';
            return (
              <View key={payout.id || payout._id} style={styles.txRow}>
                <View style={styles.txIconContainer}>
                  <Ionicons name="wallet-outline" size={18} color="#EA580C" />
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.txTitle}>{payout.payoutNumber || 'Payout'}</Text>
                  <Text style={[styles.txDate, { color: statusColor, fontWeight: '700' }]}>
                    {displayLabel} • {payout.requestedAt ? new Date(payout.requestedAt).toLocaleDateString() : 'Recent'}
                  </Text>
                  {transferRef ? (
                    <Text style={styles.txDate}>UTR / Ref: {transferRef}</Text>
                  ) : null}
                </View>
                <Text style={styles.txAmount}>
                  {formatPaiseAsInr(payout.amountPaise ?? payout.amount ?? 0)}
                </Text>
              </View>
            );
          }) : (
            <View style={styles.emptyHistory}>
              <Text style={styles.emptyHistoryText}>No payout requests yet</Text>
            </View>
          )}
        </View>

        {/* Recent Transactions List */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Transaction History</Text>
          {loading && !refreshing ? (
            <ActivityIndicator size="small" color="#EA580C" style={{ marginVertical: 20 }} />
          ) : historyList.length > 0 ? (
            historyList.map((tx: any, idx: number) => {
              const isCredit = tx.direction === 'CREDIT';
              const transactionKey = tx.id || tx._id || tx.reference || `tx-${idx}`;
              const amountLabel = formatPaiseAsInr(Math.abs(Number(tx.amountPaise ?? tx.amount ?? 0)));
              const dateStr = tx.createdAt ? new Date(tx.createdAt).toLocaleDateString() : 'Recent';

              return (
                <View key={transactionKey} style={styles.txRow}>
                  <View style={[styles.txIconContainer, { backgroundColor: isCredit ? '#DCFCE7' : '#FEE2E2' }]}>
                    <Ionicons
                      name={isCredit ? 'arrow-down' : 'arrow-up'}
                      size={18}
                      color={isCredit ? '#16A34A' : '#EF4444'}
                    />
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.txTitle}>{tx.description || 'Ledger transaction'}</Text>
                    <Text style={styles.txDate}>
                      {dateStr} • {tx.reference || 'TXN-UNKNOWN'} • {tx.transactionType || 'UNKNOWN'}
                    </Text>
                  </View>
                  <Text style={[styles.txAmount, { color: isCredit ? '#16A34A' : '#EF4444' }]}>
                    {isCredit ? '+' : '-'}{amountLabel}
                  </Text>
                </View>
              );
            })
          ) : (
            <View style={styles.emptyHistory}>
              <Ionicons name="receipt-outline" size={32} color="#94A3B8" />
              <Text style={styles.emptyHistoryText}>No transactions yet.</Text>
              <Text style={styles.emptyHistorySub}>Earnings from completed jobs will appear in your ledger history.</Text>
            </View>
          )}
        </View>
      </ScrollView>
      <Modal visible={payoutFormVisible} transparent animationType="slide" onRequestClose={() => setPayoutFormVisible(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { marginTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 20), maxHeight: '88%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.sectionTitle}>Request Payout</Text>
            <Text style={styles.modalLabel}>Available: ₹{availableBal}</Text>
            {modalError ? (
              <View style={styles.errorCard}>
                <Ionicons name="alert-circle-outline" size={18} color="#B91C1C" />
                <Text style={styles.errorText}>{modalError}</Text>
              </View>
            ) : null}
            {payoutAccountStatus === 'VERIFIED' ? (
              <Text style={styles.modalLabel}>
                Payout account: {primaryPayoutAccount?.accountType === 'VPA'
                  ? (primaryPayoutAccount?.vpaMasked || 'Verified UPI account')
                  : (primaryPayoutAccount?.bankName || 'Verified bank account')}
              </Text>
            ) : (
              <View style={styles.errorCard}>
                <Ionicons name="time-outline" size={18} color="#B45309" />
                <Text style={styles.errorText}>
                  Payout account verification is pending. You cannot submit a withdrawal until it is approved and validated.
                </Text>
              </View>
            )}
            <TextInput style={styles.input} placeholder="Amount in INR" value={withdrawAmount} onChangeText={setWithdrawAmount} keyboardType="decimal-pad" />
            <Button
              title="Submit Payout Request"
              onPress={submitPayout}
              loading={withdrawing}
              disabled={withdrawing || payoutAccountStatus !== 'VERIFIED' || primaryPayoutAccount?.status !== 'ACTIVE' || primaryPayoutAccount?.validationStatus !== 'VALID'}
              style={styles.withdrawBtn}
            />
            <TouchableOpacity onPress={() => setPayoutFormVisible(false)} style={styles.cancelButton}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={addAccountVisible} transparent animationType="slide" onRequestClose={() => setAddAccountVisible(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { marginTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 20), maxHeight: '88%' }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.sectionTitle}>Add Payout Account</Text>
            <Text style={styles.modalLabel}>Add a verified UPI ID or Bank Account for withdrawals.</Text>
            {accountModalError ? (
              <View style={styles.errorCard}>
                <Ionicons name="alert-circle-outline" size={18} color="#B91C1C" />
                <Text style={styles.errorText}>{accountModalError}</Text>
              </View>
            ) : null}
            <View style={styles.modeRow}>
              <TouchableOpacity
                onPress={() => setAccountType('VPA')}
                style={[styles.modeButton, accountType === 'VPA' && styles.modeButtonActive]}
              >
                <Text style={[styles.modeText, accountType === 'VPA' && styles.modeTextActive]}>UPI ID</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setAccountType('BANK_ACCOUNT')}
                style={[styles.modeButton, accountType === 'BANK_ACCOUNT' && styles.modeButtonActive]}
              >
                <Text style={[styles.modeText, accountType === 'BANK_ACCOUNT' && styles.modeTextActive]}>Bank Account</Text>
              </TouchableOpacity>
            </View>
            <TextInput style={styles.input} placeholder="Account Holder Name" value={beneficiaryName} onChangeText={setBeneficiaryName} />
            <TextInput style={styles.input} placeholder="Label (e.g., Primary UPI)" value={displayName} onChangeText={setDisplayName} />
            {accountType === 'VPA' ? (
              <TextInput style={styles.input} placeholder="UPI ID (e.g., name@upi)" value={vpa} onChangeText={setVpa} autoCapitalize="none" />
            ) : (
              <>
                <TextInput style={styles.input} placeholder="Bank Name" value={bankName} onChangeText={setBankName} />
                <TextInput style={styles.input} placeholder="Account Number" value={accountNumber} onChangeText={setAccountNumber} keyboardType="number-pad" />
                <TextInput style={styles.input} placeholder="IFSC Code (e.g., HDFC0001234)" value={ifsc} onChangeText={setIfsc} autoCapitalize="characters" />
              </>
            )}
            <Button
              title="Save Payout Account"
              onPress={submitAddPayoutAccount}
              loading={addingAccount}
              disabled={addingAccount}
              style={styles.withdrawBtn}
            />
            <TouchableOpacity onPress={() => setAddAccountVisible(false)} style={styles.cancelButton}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFDF9'
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 110
  },
  balanceCard: {
    backgroundColor: '#0F172A',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    marginBottom: 16
  },
  balanceLabel: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600'
  },
  balanceValue: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    marginTop: 8
  },
  withdrawBtn: {
    marginTop: 16,
    width: '100%',
    backgroundColor: '#EA580C'
  },
  statsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center'
  },
  statVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 6
  },
  statLbl: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16
  },
  errorText: {
    flex: 1,
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '600'
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC'
  },
  txIconContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    justifyContent: 'center',
    alignItems: 'center'
  },
  txTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A'
  },
  txDate: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2
  },
  txAmount: {
    fontSize: 15,
    fontWeight: '700'
  },
  emptyHistory: {
    alignItems: 'center',
    paddingVertical: 24
  },
  emptyHistoryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 8
  },
  emptyHistorySub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    paddingHorizontal: 20
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'flex-end'
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 36
  },
  modalLabel: {
    color: '#64748B',
    fontSize: 13,
    marginBottom: 12
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12
  },
  modeButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center'
  },
  modeButtonActive: {
    borderColor: '#EA580C',
    backgroundColor: '#FFF7ED'
  },
  modeText: {
    color: '#64748B',
    fontWeight: '700',
    fontSize: 13
  },
  modeTextActive: {
    color: '#EA580C'
  },
  input: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    color: '#0F172A'
  },
  cancelButton: {
    alignItems: 'center',
    paddingVertical: 10
  },
  cancelText: {
    color: '#64748B',
    fontWeight: '700'
  }
});
