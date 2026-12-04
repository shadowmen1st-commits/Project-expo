import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../config/api';
import { colors, spacing, typography, radius, shadows } from '../theme';

interface BackendEmergencyContact {
  _id?: string;
  category: 'AMBULANCE' | 'POLICE' | 'FIRST_AID' | 'WOMEN_SAFETY' | string;
  displayName: string;
  contactNumber: string;
  description?: string;
  isActive?: boolean;
}

const CATEGORY_VISUALS: Record<
  string,
  { icon: keyof typeof Ionicons.glyphMap; accentColor: string; bgColor: string }
> = {
  AMBULANCE: { icon: 'medkit', accentColor: '#DC2626', bgColor: '#FEF2F2' },
  POLICE: { icon: 'shield-half', accentColor: '#1D4ED8', bgColor: '#EFF6FF' },
  FIRST_AID: { icon: 'bandage', accentColor: '#EA580C', bgColor: '#FFF7ED' },
  WOMEN_SAFETY: { icon: 'hand-left', accentColor: '#7C3AED', bgColor: '#F5F3FF' },
};

export const EmergencySafetySection: React.FC = () => {
  const [contacts, setContacts] = useState<BackendEmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setFetchError(false);
    try {
      const res = await api.get('/emergency-contacts');
      const list = Array.isArray(res.data?.contacts) ? res.data.contacts : [];
      setContacts(list.filter((c: BackendEmergencyContact) => c.isActive !== false));
    } catch {
      setFetchError(true);
      setContacts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  const handleEmergencyCall = (item: BackendEmergencyContact) => {
    const cleaned = String(item.contactNumber || '').replace(/[^\d+]/g, '');
    if (cleaned.replace(/\D/g, '').length < 3) {
      Alert.alert('Invalid Number', 'This emergency contact number is not valid.');
      return;
    }

    Alert.alert(
      `${item.displayName} Helpline`,
      `Open dialer to call ${item.contactNumber} for ${item.displayName.toLowerCase()}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Call ${item.contactNumber}`,
          style: 'destructive',
          onPress: () => {
            Linking.openURL(`tel:${cleaned}`).catch(() => {
              Alert.alert('Dialer Unavailable', `Please dial ${item.contactNumber} from your phone.`);
            });
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Ionicons name="warning" size={18} color="#DC2626" />
          <Text style={styles.title}>Emergency & Safety Helplines</Text>
        </View>
        <View style={styles.directBadge}>
          <Text style={styles.directBadgeText}>Direct Call</Text>
        </View>
      </View>

      <Text style={styles.disclaimerText}>
        SHADOWMEN professionals are not emergency medical responders or police. For medical
        emergencies or immediate danger, call verified helplines directly without delay.
      </Text>

      {loading ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.stateText}>Loading verified emergency contacts...</Text>
        </View>
      ) : fetchError ? (
        <View style={styles.noticeBox}>
          <Ionicons name="cloud-offline-outline" size={18} color="#B45309" />
          <Text style={styles.noticeText}>
            Unable to load emergency contacts right now.
          </Text>
          <TouchableOpacity onPress={loadContacts} activeOpacity={0.75}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : contacts.length === 0 ? (
        <View style={styles.noticeBox}>
          <Ionicons name="information-circle-outline" size={18} color="#B45309" />
          <Text style={styles.noticeText}>
            Emergency contacts are not configured yet. Please contact your administrator or dial local emergency services directly.
          </Text>
        </View>
      ) : (
        <View style={styles.grid}>
          {contacts.map((item, idx) => {
            const visual = CATEGORY_VISUALS[item.category] || {
              icon: 'call',
              accentColor: colors.accentDark,
              bgColor: '#FFF7ED',
            };
            return (
              <TouchableOpacity
                key={item._id || `${item.category}-${idx}`}
                style={[styles.card, { backgroundColor: visual.bgColor }]}
                onPress={() => handleEmergencyCall(item)}
                activeOpacity={0.82}
              >
                <View style={styles.cardTop}>
                  <View style={[styles.iconBox, { backgroundColor: '#FFFFFF' }]}>
                    <Ionicons name={visual.icon} size={20} color={visual.accentColor} />
                  </View>
                  <View style={[styles.callPill, { backgroundColor: visual.accentColor }]}>
                    <Ionicons name="call" size={11} color="#FFFFFF" />
                    <Text style={styles.callPillText}>Call {item.contactNumber}</Text>
                  </View>
                </View>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {item.displayName}
                </Text>
                <Text style={styles.cardNumber}>{item.contactNumber}</Text>
                {item.description ? (
                  <Text style={styles.cardSub} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#FECACA',
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: '#991B1B',
  },
  directBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  directBadgeText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#DC2626',
  },
  disclaimerText: {
    fontSize: 11.5,
    color: colors.textSecondary,
    lineHeight: 16,
    marginBottom: spacing.sm,
  },
  centerState: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: spacing.md,
  },
  stateText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  noticeText: {
    flex: 1,
    fontSize: 11.5,
    color: '#92400E',
    lineHeight: 16,
  },
  retryText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  card: {
    width: '48.5%',
    borderRadius: radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.06)',
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.sm,
  },
  callPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  callPillText: {
    fontSize: 10.5,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  cardTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  cardNumber: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
    marginTop: 1,
  },
  cardSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
    lineHeight: 15,
  },
});
