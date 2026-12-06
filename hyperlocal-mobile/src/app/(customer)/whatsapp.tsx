import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Linking,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, typography, radius, shadows } from '../../theme';

const SUPPORT_WHATSAPP_NUMBER = '917428151031';
const SUPPORT_WHATSAPP_DISPLAY = '+91 74281 51031';
const SUPPORT_WHATSAPP_MESSAGE =
  'Hello SHADOWMEN Support, I would like to discuss my work and book a verified professional.';

const BENEFITS = [
  'Share your work details',
  'Get quick response',
  'Book the right person',
  'Trusted & verified support',
];

export default function WhatsAppSupportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const handleChatOnWhatsApp = async () => {
    const encodedMsg = encodeURIComponent(SUPPORT_WHATSAPP_MESSAGE);
    const appUrl = `whatsapp://send?phone=${SUPPORT_WHATSAPP_NUMBER}&text=${encodedMsg}`;
    const webUrl = `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodedMsg}`;

    try {
      const canOpenApp = await Linking.canOpenURL(appUrl);
      await Linking.openURL(canOpenApp ? appUrl : webUrl);
    } catch {
      try {
        await Linking.openURL(webUrl);
      } catch {
        Alert.alert(
          'WhatsApp Unavailable',
          `Unable to open WhatsApp on this device. Please contact SHADOWMEN support at ${SUPPORT_WHATSAPP_DISPLAY}.`
        );
      }
    }
  };

  return (
    <View style={styles.container}>
      {/* Navy Blue Header */}
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top, 14) },
        ]}
      >
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.back()}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>WhatsApp Support</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Main Support Card */}
        <View style={styles.card}>
          <View style={styles.whatsappIconBox}>
            <Ionicons name="logo-whatsapp" size={44} color="#FFFFFF" />
          </View>

          <Text style={styles.heading}>Contact on WhatsApp</Text>
          <Text style={styles.subtitle}>
            Let&apos;s discuss your work directly on WhatsApp.
          </Text>

          <TouchableOpacity
            style={styles.chatBtn}
            onPress={handleChatOnWhatsApp}
            activeOpacity={0.88}
            accessibilityRole="button"
            accessibilityLabel="Chat on WhatsApp"
          >
            <Ionicons name="logo-whatsapp" size={21} color="#FFFFFF" />
            <Text style={styles.chatBtnText}>Chat on WhatsApp</Text>
            <Ionicons name="open-outline" size={18} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.benefitsList}>
            {BENEFITS.map((item) => (
              <View key={item} style={styles.benefitRow}>
                <Ionicons name="checkmark-circle" size={20} color="#16A34A" />
                <Text style={styles.benefitText}>{item}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Light Yellow Safety Card */}
        <View style={styles.safetyCard}>
          <View style={styles.safetyIconBox}>
            <Ionicons name="shield-checkmark" size={20} color="#B45309" />
          </View>
          <Text style={styles.safetyText}>
            Your details are safe with SHADOWMEN.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    backgroundColor: '#0B192C',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: 14,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  headerSpacer: {
    width: 38,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: 36,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.md,
  },
  whatsappIconBox: {
    width: 76,
    height: 76,
    borderRadius: 22,
    backgroundColor: '#25D366',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 4,
  },
  heading: {
    fontSize: 21,
    fontWeight: typography.weights.bold,
    color: '#0B192C',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
  chatBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#16A34A',
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    marginBottom: spacing.lg,
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
  chatBtnText: {
    fontSize: 16,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  benefitsList: {
    width: '100%',
    gap: 12,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  benefitText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: '#0B192C',
  },
  safetyCard: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
  },
  safetyIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FFFBEB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  safetyText: {
    flex: 1,
    fontSize: 13,
    fontWeight: typography.weights.semibold,
    color: '#0B192C',
  },
});
