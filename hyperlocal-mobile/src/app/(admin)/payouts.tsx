import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../../config/api';
import { PAYOUT_STATUS_FILTERS, filterPayoutsByStatus, getPayoutStatusCounts } from '../../utils/payoutStatusFilters.mjs';

export default function AdminPayoutsScreen() {
  const [payouts, setPayouts] = useState<any[]>([]);
  const [payoutAccounts, setPayoutAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [action, setAction] = useState<{ payoutId: string; type: 'reject' | 'mark-paid' | 'account-reject' } | null>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');
  const [payoutStatusFilter, setPayoutStatusFilter] = useState('PENDING');

  const fetchPayouts = useCallback(async () => {
    setMessage('');
    try {
      const [payoutRes, accountRes] = await Promise.all([
        api.get('/admin/payouts'),
        api.get('/admin/payout-accounts')
      ]);
      setPayouts(payoutRes.data.data || payoutRes.data.requests || []);
      setPayoutAccounts(accountRes.data.data || []);
    } catch (error: any) {
      setMessage(error.response?.data?.message || 'Failed to load payouts.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchPayouts(); }, [fetchPayouts]);

  const performAction = async () => {
    if (!action) return;
    if ((action.type === 'reject' || action.type === 'account-reject') && value.trim().length < 3) {
      setMessage('Rejection reason must contain at least 3 characters.');
      return;
    }
    try {
      const body = action.type === 'reject' || action.type === 'account-reject'
        ? { reason: value.trim() }
        : { paymentMethod: 'MANUAL' };
      if (action.type === 'account-reject') {
        await api.post(`/admin/payout-accounts/${action.payoutId}/reject`, body);
      } else {
        await api.post(`/admin/payouts/${action.payoutId}/${action.type}`, body);
      }
      setAction(null);
      setValue('');
      await fetchPayouts();
    } catch (error: any) {
      setMessage(error.response?.data?.message || 'Payout action failed.');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchPayouts(); }} />}
      >
        <Text style={styles.title}>Worker Payout Requests</Text>
        {message ? <Text style={styles.message}>{message}</Text> : null}
        <Text style={styles.sectionTitle}>Payout Account Verification</Text>
        {payoutAccounts.filter((account) => ['PENDING', 'UNDER_REVIEW', 'REQUIRES_UPDATE'].includes(account.verificationStatus)).length === 0 ? (
          <Text style={styles.emptyText}>No payout accounts awaiting verification.</Text>
        ) : payoutAccounts.filter((account) => ['PENDING', 'UNDER_REVIEW', 'REQUIRES_UPDATE'].includes(account.verificationStatus)).map((account) => (
          <View key={account.id} style={styles.card}>
            <Text style={styles.worker}>{account.workerName || 'Worker'}</Text>
            <Text style={styles.status}>Worker ID: {String(account.workerId)}</Text>
            <Text style={styles.status}>{account.accountType === 'VPA' ? 'UPI' : 'Bank Transfer'} • {account.accountType === 'VPA' ? account.vpaMasked : `•••• ${account.accountNumberLast4}${account.ifscMasked ? ` · ${account.ifscMasked}` : ''}`}</Text>
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.actionButton, styles.approve]} onPress={async () => {
                try { await api.post(`/admin/payout-accounts/${account.id}/approve`); await fetchPayouts(); }
                catch (error: any) { setMessage(error.response?.data?.message || 'Approval failed.'); }
              }}>
                <Text style={styles.actionText}>Approve</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionButton, styles.reject]} onPress={() => { setValue(''); setAction({ payoutId: account.id, type: 'account-reject' }); }}>
                <Text style={styles.actionText}>Reject</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
        <Text style={[styles.sectionTitle, { marginTop: 12 }]}>Payout Requests</Text>
        {(() => {
          const payoutStatusCounts = getPayoutStatusCounts(payouts);
          const filteredPayouts = filterPayoutsByStatus(payouts, payoutStatusFilter);
          return (
            <>
              <View style={styles.filterRow}>
                {PAYOUT_STATUS_FILTERS.map((tab) => (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.filterTab, payoutStatusFilter === tab.key && styles.filterTabActive]}
                    onPress={() => setPayoutStatusFilter(tab.key)}
                  >
                    <Text style={[styles.filterText, payoutStatusFilter === tab.key && styles.filterTextActive]}>
                      {tab.label} {payoutStatusCounts[tab.key as keyof typeof payoutStatusCounts]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
        {loading ? <ActivityIndicator size="large" color="#EA580C" /> : filteredPayouts.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="cash-outline" size={36} color="#94A3B8" />
            <Text style={styles.emptyText}>No {PAYOUT_STATUS_FILTERS.find((tab) => tab.key === payoutStatusFilter)?.label.toLowerCase()} payout requests.</Text>
          </View>
        ) : filteredPayouts.map((payout) => (
          (() => {
            const accountId = String(payout.payoutAccountId || '');
            const associatedAccount = payoutAccounts.find((account) => String(account.id) === accountId);
            const workerId = String(payout.workerId?._id || payout.workerId?.id || payout.workerId || payout.userId?._id || payout.userId?.id || payout.userId || '');
            const accountEligible = associatedAccount
              && String(associatedAccount.workerId) === workerId
              && associatedAccount.status === 'ACTIVE'
              && associatedAccount.verificationStatus === 'VERIFIED'
              && associatedAccount.validationStatus === 'VALID';
            return (
          <View key={payout.id || payout._id} style={styles.card}>
            <View style={styles.cardHeader}>
              <View>
                <Text style={styles.worker}>{payout.workerId?.name || payout.userId?.name || 'Worker'}</Text>
                <Text style={styles.status}>{payout.status === 'PROCESSED' ? 'Completed' : payout.status}</Text>
              </View>
              <Text style={styles.amount}>₹{(((payout.amount || payout.amountPaise || 0)) / 100).toFixed(2)}</Text>
            </View>
            <Text style={styles.status}>
              {associatedAccount
                ? `Account: ${associatedAccount.accountType === 'VPA' ? associatedAccount.vpaMasked : `•••• ${associatedAccount.accountNumberLast4}`} • ${accountEligible ? 'Verified' : 'Not eligible'}`
                : 'Associated payout account unavailable'}
            </Text>
            <View style={styles.actions}>
              {['REQUESTED', 'UNDER_REVIEW', 'PENDING'].includes(payout.status) ? (
                <TouchableOpacity style={[styles.actionButton, styles.approve]} onPress={async () => {
                  try { await api.post(`/admin/payouts/${payout._id || payout.id}/approve`); await fetchPayouts(); }
                  catch (error: any) { setMessage(error.response?.data?.message || 'Approval failed.'); }
                }}>
                  <Text style={styles.actionText}>Approve</Text>
                </TouchableOpacity>
              ) : null}
              {['REQUESTED', 'UNDER_REVIEW', 'PENDING', 'APPROVED', 'RESERVED'].includes(payout.status) ? (
                <TouchableOpacity style={[styles.actionButton, styles.reject]} onPress={() => { setValue(''); setAction({ payoutId: payout._id || payout.id, type: 'reject' }); }}>
                  <Text style={styles.actionText}>Reject</Text>
                </TouchableOpacity>
              ) : null}
              {['APPROVED', 'RESERVED'].includes(payout.status) ? (
                <TouchableOpacity disabled={!accountEligible} style={[styles.actionButton, styles.paid, !accountEligible && { opacity: 0.5 }]} onPress={() => { setValue(''); setAction({ payoutId: payout._id || payout.id, type: 'mark-paid' }); }}>
                  <Text style={styles.actionText}>Mark Paid</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
            );
          })()
        ))}
            </>
          );
        })()}
      </ScrollView>
      <Modal visible={!!action} transparent animationType="slide" onRequestClose={() => setAction(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{action?.type === 'reject' || action?.type === 'account-reject' ? (action?.type === 'account-reject' ? 'Reject Payout Account' : 'Reject Payout') : 'Mark Payout as Paid'}</Text>
            {action?.type === 'reject' || action?.type === 'account-reject' ? (
              <TextInput
                style={styles.input}
                value={value}
                onChangeText={setValue}
                placeholder="Rejection reason"
                autoCapitalize="characters"
              />
            ) : (
              <Text style={styles.modalMessage}>
                Have you successfully transferred the payment to the worker's bank/UPI account?
              </Text>
            )}
            <TouchableOpacity style={styles.confirmButton} onPress={performAction}>
              <Text style={styles.actionText}>{action?.type === 'reject' || action?.type === 'account-reject' ? 'Confirm' : 'Confirm Payment'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelButton} onPress={() => setAction(null)}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFDF9' },
  content: { padding: 16, paddingBottom: 110 },
  title: { fontSize: 22, fontWeight: '900', color: '#0F172A', marginBottom: 12 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  filterTab: { borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 8 },
  filterTabActive: { borderColor: '#EA580C', backgroundColor: '#EA580C' },
  filterText: { color: '#64748B', fontWeight: '800', fontSize: 12 },
  filterTextActive: { color: '#FFFFFF' },
  message: { color: '#DC2626', backgroundColor: '#FEF2F2', borderRadius: 10, padding: 10, marginBottom: 12 },
  empty: { alignItems: 'center', padding: 32 },
  emptyText: { color: '#64748B', marginTop: 8 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, marginBottom: 10 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  worker: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  status: { fontSize: 12, color: '#D97706', marginTop: 3 },
  amount: { fontSize: 16, fontWeight: '900', color: '#16A34A' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  actionButton: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  approve: { backgroundColor: '#16A34A' },
  reject: { backgroundColor: '#DC2626' },
  paid: { backgroundColor: '#EAB308' },
  actionText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36 },
  modalTitle: { fontSize: 18, fontWeight: '900', color: '#0F172A', marginBottom: 12 },
  modalMessage: { color: '#64748B', fontSize: 14, marginBottom: 16, lineHeight: 20 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  confirmButton: { backgroundColor: '#EA580C', borderRadius: 12, alignItems: 'center', paddingVertical: 12 },
  cancelButton: { alignItems: 'center', paddingVertical: 12 },
  cancelText: { color: '#64748B', fontWeight: '700' }
});
