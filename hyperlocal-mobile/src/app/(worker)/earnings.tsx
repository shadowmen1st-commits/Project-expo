import React, { useState, useCallback } from 'react';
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
  Modal
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import Header from '../../components/Header';
import Button from '../../components/Button';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import {
  formatPaiseAsInr,
  normalizeCollectionResponse,
  normalizeLedgerHistory,
  normalizeWalletDetailsResponse,
} from '../../utils/workerDashboardState.mjs';

export default function WorkerEarningsScreen() {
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
    const availablePaise = wallet?.balances?.available || 0;
    const outstandingPaise = wallet?.balances?.outstandingCommission || 0;

    if (outstandingPaise > 0) {
      Alert.alert(
        'Outstanding Company Commission',
        `You have ₹${(outstandingPaise / 100).toFixed(2)} in outstanding company commission from cash bookings. It will be automatically recovered from your upcoming wallet credits before payout.`
      );
      return;
    }

    if (availablePaise <= 0) {
      Alert.alert('Insufficient Balance', 'You currently do not have any available balance to withdraw. Complete bookings to earn balance.');
      return;
    }
    const verifiedAccount = payoutAccounts.find((item) =>
      item.status === 'ACTIVE' &&
      item.verificationStatus === 'VERIFIED' &&
      item.validationStatus === 'VALID'
    );
    if (!verifiedAccount) {
      Alert.alert(
        'Payout Account Verification Pending',
        'Your payout account must be verified and validated before withdrawals are available.'
      );
      return;
    }
    setWithdrawAmount((availablePaise / 100).toFixed(2));
    setPayoutFormVisible(true);
  };

  const submitPayout = async () => {
    const amountPaise = Math.round(Number(withdrawAmount) * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      Alert.alert('Invalid Amount', 'Enter a valid payout amount.');
      return;
    }
    if (amountPaise > (wallet?.balances?.available || 0)) {
      Alert.alert('Insufficient Balance', 'Amount exceeds available balance.');
      return;
    }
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
        Alert.alert(
          'Account Verification Required',
          'Your payout account must be active, verified, and validated before requesting payout.'
        );
        setPayoutFormVisible(false);
        return;
      }
      const preferredMode = account.accountType === 'VPA' ? 'UPI' : 'IMPS';
      await api.post('/workers/payouts', {
        amountPaise,
        payoutAccountId: account.id,
        preferredMode,
        currency: 'INR'
      }, { headers: { 'Idempotency-Key': `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}` } });
      setPayoutFormVisible(false);
      Alert.alert('Payout Requested', 'Your payout request has been submitted for administrative processing.');
      fetchWalletData();
    } catch (e: any) {
      Alert.alert('Payout Request Failed', e.response?.data?.message || e.message || 'Unable to submit payout.');
    } finally {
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

        {/* Wallet Balance Hero Card */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>Available for Payout</Text>
          <Text style={styles.balanceValue}>₹{availableBal}</Text>
          <Button
            title="Request Payout"
            onPress={handleWithdraw}
            loading={withdrawing}
            disabled={outstandingCommissionPaise > 0 || availablePaise <= 0}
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

        {primaryPayoutAccount ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Payout Account</Text>
            <Text style={styles.txTitle}>
              {primaryPayoutAccount.accountType === 'VPA'
                ? (primaryPayoutAccount.vpa || 'UPI account')
                : (primaryPayoutAccount.bankName || 'Bank account')}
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
          </View>
        ) : null}

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Payout History</Text>
          {payouts.length > 0 ? payouts.map((payout: any) => (
            <View key={payout.id || payout._id} style={styles.txRow}>
              <View style={styles.txIconContainer}>
                <Ionicons name="wallet-outline" size={18} color="#EA580C" />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.txTitle}>{payout.payoutNumber || 'Payout'}</Text>
                <Text style={styles.txDate}>{payout.status || 'UNKNOWN'} • {payout.requestedAt ? new Date(payout.requestedAt).toLocaleDateString() : 'Recent'}</Text>
              </View>
              <Text style={styles.txAmount}>
                {formatPaiseAsInr(payout.amountPaise ?? payout.amount ?? 0)}
              </Text>
            </View>
          )) : (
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
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Request Payout</Text>
            <Text style={styles.modalLabel}>Available: ₹{availableBal}</Text>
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
              disabled={payoutAccountStatus !== 'VERIFIED' || primaryPayoutAccount?.status !== 'ACTIVE' || primaryPayoutAccount?.validationStatus !== 'VALID'}
              style={styles.withdrawBtn}
            />
            <TouchableOpacity onPress={() => setPayoutFormVisible(false)} style={styles.cancelButton}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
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
