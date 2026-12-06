import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadows, spacing, typography } from '../../theme';
import {
  callEmergencyContact,
  EmergencyContact,
  fetchEmergencyContacts,
  getEmergencyCategoryLabel,
  VERIFIED_EMERGENCY_FALLBACKS,
} from '../../utils/emergencyContacts';

const CATEGORY_ORDER = [
  'NATIONAL_EMERGENCY',
  'POLICE',
  'AMBULANCE',
  'FIRE_RESCUE',
  'WOMEN_SAFETY',
  'CHILD_HELPLINE',
  'FIRST_AID',
  'DISASTER_MANAGEMENT',
  'RAILWAY',
  'CYBER_CRIME',
  'OTHER',
];
const CATEGORY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  NATIONAL_EMERGENCY: 'alert-circle',
  POLICE: 'shield-checkmark',
  AMBULANCE: 'medkit',
  FIRE_RESCUE: 'flame',
  WOMEN_SAFETY: 'hand-left',
  CHILD_HELPLINE: 'people',
  FIRST_AID: 'bandage',
  DISASTER_MANAGEMENT: 'earth',
  RAILWAY: 'train',
  CYBER_CRIME: 'laptop',
  OTHER: 'call',
};

export default function EmergencySafetyScreen() {
  const router = useRouter();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      setContacts(await fetchEmergencyContacts());
    } catch (error: any) {
      setContacts([]);
      setErrorMessage(
        error?.userMessage ||
          error?.message ||
          'Unable to load emergency contacts right now. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadContacts();
    }, [loadContacts])
  );

  const groupedContacts = contacts.reduce<Record<string, EmergencyContact[]>>((groups, contact) => {
    const category = contact.category || 'OTHER';
    groups[category] = groups[category] || [];
    groups[category].push(contact);
    return groups;
  }, {});
  const managedNumbers = new Set(
    contacts.map((contact) => `${contact.category}:${contact.contactNumber.replace(/\D/g, '')}`)
  );
  const verifiedFallbacks = VERIFIED_EMERGENCY_FALLBACKS.filter(
    (contact) =>
      !managedNumbers.has(`${contact.category}:${contact.contactNumber.replace(/\D/g, '')}`)
  );
  const groupedFallbacks = verifiedFallbacks.reduce<Record<string, EmergencyContact[]>>(
    (groups, contact) => {
      groups[contact.category] = groups[contact.category] || [];
      groups[contact.category].push(contact);
      return groups;
    },
    {}
  );
  const fallbackCategories = Object.keys(groupedFallbacks).sort((a, b) => {
    const aOrder = CATEGORY_ORDER.indexOf(a);
    const bOrder = CATEGORY_ORDER.indexOf(b);
    return aOrder - bOrder;
  });
  const categories = Object.keys(groupedContacts).sort((a, b) => {
    const aOrder = CATEGORY_ORDER.indexOf(a);
    const bOrder = CATEGORY_ORDER.indexOf(b);
    if (aOrder < 0 && bOrder < 0) return a.localeCompare(b);
    if (aOrder < 0) return 1;
    if (bOrder < 0) return -1;
    return aOrder - bOrder;
  });

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color="#0B192C" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Emergency & Safety</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.subtitle}>Important emergency numbers for quick assistance.</Text>
        <View style={styles.disclaimer}>
          <Ionicons name="warning" size={20} color="#B45309" />
          <Text style={styles.disclaimerText}>
            SHADOWMEN professionals are not emergency responders. For immediate danger, contact
            the appropriate emergency service directly.
          </Text>
        </View>

        {loading ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.stateText}>Loading admin-managed contacts...</Text>
          </View>
        ) : errorMessage ? (
          <View style={styles.stateCard}>
            <Ionicons name="cloud-offline-outline" size={30} color="#B91C1C" />
            <Text style={styles.errorTitle}>Admin-managed contacts are unavailable</Text>
            <Text style={styles.stateText}>
              {errorMessage} Verified national helplines are still listed below.
            </Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={loadContacts}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Ionicons name="refresh" size={17} color="#FFFFFF" />
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : contacts.length === 0 ? (
          <View style={styles.stateCard}>
            <Ionicons name="information-circle-outline" size={26} color={colors.textMuted} />
            <Text style={styles.emptyText}>No additional admin-managed contacts are configured.</Text>
          </View>
        ) : null}

        <View style={styles.sourceSection}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Verified national helplines</Text>
            <Text style={styles.sourceBadge}>VERIFIED</Text>
          </View>
          {fallbackCategories.map((category) => (
            <View key={category} style={styles.categorySection}>
              <View style={styles.categoryTitleRow}>
                <Ionicons
                  name={CATEGORY_ICONS[category] || 'call'}
                  size={19}
                  color={colors.accentDark}
                />
                <Text style={styles.categoryTitle}>{getEmergencyCategoryLabel(category)}</Text>
              </View>
              {groupedFallbacks[category].map((contact) => (
                <EmergencyContactCard key={`${category}-${contact.contactNumber}`} contact={contact} />
              ))}
            </View>
          ))}
        </View>

        {categories.length > 0 ? (
          <View style={styles.sourceSection}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Admin-managed contacts</Text>
              <Text style={[styles.sourceBadge, styles.adminBadge]}>SHADOWMEN</Text>
            </View>
            {categories.map((category) => (
              <View key={category} style={styles.categorySection}>
                  <View style={styles.categoryTitleRow}>
                    <Ionicons
                      name={CATEGORY_ICONS[category] || 'call'}
                      size={19}
                      color={colors.accentDark}
                    />
                    <Text style={styles.categoryTitle}>{getEmergencyCategoryLabel(category)}</Text>
                  </View>
                {groupedContacts[category].map((contact, index) => (
                  <EmergencyContactCard
                    key={contact._id || `${category}-${contact.contactNumber}-${index}`}
                    contact={contact}
                  />
                ))}
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function EmergencyContactCard({ contact }: { contact: EmergencyContact }) {
  return (
    <View style={styles.contactCard}>
      <View style={styles.contactDetails}>
        <Text style={styles.contactName}>{contact.displayName}</Text>
        <Text style={styles.contactNumber}>{contact.contactNumber}</Text>
        {contact.description ? (
          <Text style={styles.contactDescription}>{contact.description}</Text>
        ) : null}
      </View>
      <TouchableOpacity
        style={styles.callButton}
        onPress={() => callEmergencyContact(contact)}
        activeOpacity={0.82}
        accessibilityRole="button"
        accessibilityLabel={`Call ${contact.displayName} at ${contact.contactNumber}`}
      >
        <Ionicons name="call" size={18} color="#FFFFFF" />
        <Text style={styles.callButtonText}>Call</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: '#0B192C',
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xl,
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: spacing.md,
  },
  disclaimer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#FFF7ED',
    borderColor: '#FED7AA',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  disclaimerText: {
    flex: 1,
    color: '#7C2D12',
    fontSize: 13,
    lineHeight: 19,
  },
  stateCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    ...shadows.sm,
  },
  stateText: {
    textAlign: 'center',
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  errorTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: typography.weights.bold,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  retryButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0B192C',
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontWeight: typography.weights.bold,
    fontSize: 14,
  },
  emptyText: {
    textAlign: 'center',
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  categorySection: {
    marginBottom: spacing.lg,
  },
  categoryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing.sm,
  },
  sourceSection: {
    marginBottom: spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    color: '#0B192C',
    fontSize: 16,
    fontWeight: typography.weights.bold,
  },
  sourceBadge: {
    color: '#166534',
    backgroundColor: '#DCFCE7',
    overflow: 'hidden',
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
    fontSize: 10,
    fontWeight: typography.weights.bold,
  },
  adminBadge: {
    color: '#9A3412',
    backgroundColor: '#FFEDD5',
  },
  categoryTitle: {
    color: '#0B192C',
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
  },
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadows.sm,
  },
  contactDetails: {
    flex: 1,
  },
  contactName: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: typography.weights.bold,
  },
  contactNumber: {
    color: colors.accentDark,
    fontSize: 16,
    fontWeight: typography.weights.bold,
    marginTop: 3,
  },
  contactDescription: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 5,
  },
  callButton: {
    minWidth: 76,
    minHeight: 44,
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
    fontSize: 14,
    fontWeight: typography.weights.bold,
  },
});
