import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { colors, spacing, typography, radius, shadows } from '../theme';
import {
  callEmergencyContact,
  EmergencyContact,
  fetchEmergencyContacts,
} from '../utils/emergencyContacts';

export const EmergencySafetySection: React.FC = () => {
  const router = useRouter();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      setContacts(await fetchEmergencyContacts());
    } catch (error: any) {
      setFetchError(
        error?.userMessage || error?.message || 'Unable to load emergency contacts right now.'
      );
      setContacts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Ionicons name="warning" size={18} color="#F97316" />
          <Text style={styles.title}>Emergency & Safety Helplines</Text>
        </View>
      </View>

      <Text style={styles.disclaimerText}>
        For immediate danger, contact verified emergency services directly. SHADOWMEN is not an
        emergency responder.
      </Text>

      {loading ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.statusText}>Loading helplines...</Text>
        </View>
      ) : fetchError ? (
        <View style={styles.statusRow}>
          <Text style={styles.statusText}>{fetchError}</Text>
          <TouchableOpacity onPress={loadContacts} activeOpacity={0.75}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : contacts.length === 0 ? (
        <Text style={styles.statusText}>No emergency contacts are currently available.</Text>
      ) : null}

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.viewButton}
          onPress={() => router.push('/(customer)/emergency-safety')}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          <Text style={styles.viewButtonText}>View Helplines</Text>
          <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
        </TouchableOpacity>
        {contacts.length > 0 ? (
          <TouchableOpacity
            style={styles.callButton}
            onPress={() => callEmergencyContact(contacts[0])}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Call ${contacts[0].displayName} at ${contacts[0].contactNumber}`}
          >
            <Ionicons name="call" size={16} color="#FFFFFF" />
            <Text style={styles.callButtonText}>Call {contacts[0].contactNumber}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#FED7AA',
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
    color: '#0B192C',
  },
  disclaimerText: {
    fontSize: 11.5,
    color: colors.textSecondary,
    lineHeight: 16,
    marginBottom: spacing.sm,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: spacing.sm,
  },
  statusText: {
    flex: 1,
    fontSize: 12,
    color: colors.textSecondary,
  },
  retryText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.accentDark,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  viewButton: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#0B192C',
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
  },
  viewButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: typography.weights.bold,
  },
  callButton: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#DC2626',
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
  },
  callButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: typography.weights.bold,
  },
});
