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

export default function WorkerEarningsScreen() {
  const [wallet, setWallet] = useState<any>(null);
  const [completedBookings, setCompletedBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [payoutAccounts, setPayoutAccounts] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [payoutFormVisible, setPayoutFormVisible] = useState(false);
  const [accountType, setAccountType] = useState<'BANK_ACCOUNT' | 'VPA'>('BANK_ACCOUNT');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [bankName, setBankName] = useState('');
  const [vpa, setVpa] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');

  const fetchWalletData = useCallback(async () => {
    try {
      const [walletRes, bookingRes, accountsRes, payoutsRes] = await Promise.allSettled([
        api.get('/wallet/details').catch(() => api.get('/v1/wallet/details')),
        api.get('/bookings/worker?status=COMPLETED').catch(() => null),
        api.get('/workers/payout-accounts').catch(() => null),
        api.get('/workers/payouts').catch(() => null)
      ]);

      if (walletRes.status === 'fulfilled' && walletRes.value?.data) {
        setWallet(walletRes.value.data);
      }

      if (bookingRes.status === 'fulfilled' && bookingRes.value?.data) {
        const raw = bookingRes.value.data;
        const list = Array.isArray(raw) ? raw : raw.bookings || raw.jobs || raw.data || [];
        setCompletedBookings(list);
      }
      if (accountsRes.status === 'fulfilled' && accountsRes.value?.data) {
        setPayoutAccounts(accountsRes.value.data.data || []);
      }
      if (payoutsRes.status === 'fulfilled' && payoutsRes.value?.data) {
        setPayouts(payoutsRes.value.data.data || []);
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

    if (availablePaise <= 0) {
      Alert.alert('Insufficient Balance', 'You currently do not have any available balance to withdraw. Complete bookings to earn balance.');
      return;
    }
    setWithdrawAmount((availablePaise / 100).toFixed(2));
    setPayoutFormVisible(true);
  };

  const createPayoutAccount = async () => {
    if (!beneficiaryName.trim()) {
      Alert.alert('Missing Details', 'Beneficiary name is required.');
      return;
    }
    if (accountType === 'BANK_ACCOUNT' && (!accountNumber.trim() || !ifsc.trim())) {
      Alert.alert('Missing Details', 'Account number and IFSC are required.');
      return;
    }
    if (accountType === 'VPA' && !vpa.trim()) {
      Alert.alert('Missing Details', 'UPI VPA is required.');
      return;
    }
    const payload: any = {
      accountType,
      displayName: accountType === 'VPA' ? 'UPI Payout' : 'Bank Payout',
      beneficiaryName: beneficiaryName.trim()
    };
    if (accountType === 'BANK_ACCOUNT') {
      payload.accountNumber = accountNumber.trim();
      payload.ifsc = ifsc.trim();
      payload.bankName = bankName.trim();
    } else {
      payload.vpa = vpa.trim();
    }
    const res = await api.post('/workers/payout-accounts', payload);
    return res.data.data;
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
      let account = payoutAccounts.find((item) => item.isDefault && item.verificationStatus === 'VERIFIED')
        || payoutAccounts.find((item) => item.verificationStatus === 'VERIFIED');
      if (!account) {
        account = await createPayoutAccount();
        if (account.verificationStatus !== 'VERIFIED') {
          Alert.alert('Account Verification Required', 'Your payout account was submitted. It must be approved before requesting payout.');
          setPayoutFormVisible(false);
          fetchWalletData();
          return;
        }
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

  const availableBal = wallet?.balances?.available != null
    ? (wallet.balances.available / 100).toFixed(2)
    : '0.00';

  const totalEarned = wallet?.balances?.totalEarned != null
    ? (wallet.balances.totalEarned / 100).toFixed(2)
    : (((completedBookings || []).reduce(
        (sum, b) => sum + Number(b?.workerPayoutPaise ?? b?.pricingSnapshot?.workerEarningPaise ?? b?.workerEarning ?? 0),
        0
      )) / 100).toFixed(2);

  const pendingBal = wallet?.balances?.pending != null
    ? (wallet.balances.pending / 100).toFixed(2)
    : '0.00';
  const processingBal = wallet?.balances?.reserved != null
    ? (wallet.balances.reserved / 100).toFixed(2)
    : '0.00';
  const withdrawnBal = wallet?.balances?.totalWithdrawn != null
    ? (wallet.balances.totalWithdrawn / 100).toFixed(2)
    : '0.00';

  const historyList = wallet?.history || [];

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header title="Earnings & Wallet" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#EA580C']} />}
      >
        {/* Wallet Balance Hero Card */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>Available for Payout</Text>
          <Text style={styles.balanceValue}>₹{availableBal}</Text>
          <Button
            title="Request Payout"
            onPress={handleWithdraw}
            loading={withdrawing}
            style={styles.withdrawBtn}
          />
        </View>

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
              <Text style={styles.txAmount}>₹{(((payout.amount || payout.amountPaise || 0)) / 100).toFixed(2)}</Text>
            </View>
          )) : (
            <View style={styles.emptyHistory}>
              <Text style={styles.emptyHistoryText}>No payout requests yet.</Text>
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
              const isCredit = tx.direction === 'CREDIT' || !tx.direction;
              const amountRupees = ((tx.amount || 0) / 100).toFixed(2);
              const dateStr = tx.createdAt ? new Date(tx.createdAt).toLocaleDateString() : 'Recent';

              return (
                <View key={tx.id || idx} style={styles.txRow}>
                  <View style={[styles.txIconContainer, { backgroundColor: isCredit ? '#DCFCE7' : '#FEE2E2' }]}>
                    <Ionicons
                      name={isCredit ? 'arrow-down' : 'arrow-up'}
                      size={18}
                      color={isCredit ? '#16A34A' : '#EF4444'}
                    />
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.txTitle}>{tx.description || tx.reference || 'Booking Earning'}</Text>
                    <Text style={styles.txDate}>{dateStr}</Text>
                  </View>
                  <Text style={[styles.txAmount, { color: isCredit ? '#16A34A' : '#EF4444' }]}>
                    {isCredit ? '+' : '-'}₹{amountRupees}
                  </Text>
                </View>
              );
            })
          ) : completedBookings.length > 0 ? (
            completedBookings.map((b: any) => {
              const earningVal = b.workerEarning || b.totalAmount || 0;
              const dateStr = b.completedAt
                ? new Date(b.completedAt).toLocaleDateString()
                : (b.bookingDate || 'Completed');

              return (
                <View key={b.id || b._id} style={styles.txRow}>
                  <View style={styles.txIconContainer}>
                    <Ionicons name="checkmark-circle" size={18} color="#16A34A" />
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.txTitle}>Booking #{b.bookingNumber || String(b.id || b._id).substring(0, 8)}</Text>
                    <Text style={styles.txDate}>{dateStr} • {b.category?.name || 'Service'}</Text>
                  </View>
                  <Text style={[styles.txAmount, { color: '#16A34A' }]}>
                    +₹{earningVal.toFixed(2)}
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
            <View style={styles.modeRow}>
              <TouchableOpacity style={[styles.modeButton, accountType === 'BANK_ACCOUNT' && styles.modeButtonActive]} onPress={() => setAccountType('BANK_ACCOUNT')}>
                <Text style={[styles.modeText, accountType === 'BANK_ACCOUNT' && styles.modeTextActive]}>Bank Transfer</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modeButton, accountType === 'VPA' && styles.modeButtonActive]} onPress={() => setAccountType('VPA')}>
                <Text style={[styles.modeText, accountType === 'VPA' && styles.modeTextActive]}>UPI</Text>
              </TouchableOpacity>
            </View>
            <TextInput style={styles.input} placeholder="Beneficiary name" value={beneficiaryName} onChangeText={setBeneficiaryName} />
            {accountType === 'BANK_ACCOUNT' ? (
              <>
                <TextInput style={styles.input} placeholder="Bank account number" value={accountNumber} onChangeText={setAccountNumber} keyboardType="number-pad" />
                <TextInput style={styles.input} placeholder="IFSC" value={ifsc} onChangeText={(value) => setIfsc(value.toUpperCase())} autoCapitalize="characters" />
                <TextInput style={styles.input} placeholder="Bank name (optional)" value={bankName} onChangeText={setBankName} />
              </>
            ) : (
              <TextInput style={styles.input} placeholder="UPI ID (name@bank)" value={vpa} onChangeText={setVpa} autoCapitalize="none" />
            )}
            <TextInput style={styles.input} placeholder="Amount in INR" value={withdrawAmount} onChangeText={setWithdrawAmount} keyboardType="decimal-pad" />
            <Button title="Submit Payout Request" onPress={submitPayout} loading={withdrawing} style={styles.withdrawBtn} />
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
    borderColor: '#E2E8F0'
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12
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
