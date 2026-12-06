import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { MobileHeader } from '../../components/MobileHeader';
import { useAuth } from '../../context/AuthContext';
import { useLocationContext } from '../../context/LocationContext';
import api from '../../config/api';
import { colors, spacing, typography, radius, shadows } from '../../theme';

const QUICK_TIMES = ['09:00', '11:00', '14:00', '17:00'];

export default function CustomWorkScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { displayName } = useLocationContext();
  const params = useLocalSearchParams();

  const categoryId = Array.isArray(params.categoryId) ? params.categoryId[0] : params.categoryId || '';
  const categoryName = Array.isArray(params.categoryName)
    ? params.categoryName[0]
    : params.categoryName || 'Selected Category';
  const rawSubs = Array.isArray(params.subcategories) ? params.subcategories[0] : params.subcategories;

  let parsedSubcategories: string[] = [];
  if (rawSubs) {
    try {
      const arr = JSON.parse(String(rawSubs));
      if (Array.isArray(arr)) parsedSubcategories = arr.filter((s) => typeof s === 'string');
    } catch {}
  }

  const tomorrowDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const [workTitle, setWorkTitle] = useState('');
  const [workDescription, setWorkDescription] = useState('');
  const [serviceAddress, setServiceAddress] = useState(displayName || '');
  const [selectedSubcategory, setSelectedSubcategory] = useState('');
  const [preferredDate, setPreferredDate] = useState(tomorrowDate);
  const [preferredTime, setPreferredTime] = useState('10:00');
  const [budget, setBudget] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async () => {
    setErrorMsg(null);

    if (!user) {
      Alert.alert(
        'Sign In Required',
        'Please sign in to post your custom work request and track worker responses.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign In', onPress: () => router.push('/(auth)/login') },
        ]
      );
      return;
    }

    if (!categoryId) {
      setErrorMsg('Please select a service category first.');
      return;
    }
    if (workTitle.trim().length < 3) {
      setErrorMsg('Please enter a work title (at least 3 characters).');
      return;
    }
    if (workDescription.trim().length < 10) {
      setErrorMsg('Please describe your work in detail (at least 10 characters).');
      return;
    }
    if (serviceAddress.trim().length < 5) {
      setErrorMsg('Please enter a complete work location or address.');
      return;
    }
    if (budget.trim() && (Number.isNaN(Number(budget)) || Number(budget) < 0)) {
      setErrorMsg('Expected budget must be a valid positive number.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        serviceCategoryId: categoryId,
        customWorkTitle: workTitle.trim(),
        customWorkDescription: workDescription.trim(),
        serviceAddress: serviceAddress.trim(),
        ...(selectedSubcategory.trim() ? { subcategoryName: selectedSubcategory.trim() } : {}),
        ...(preferredDate.trim() ? { preferredDate: preferredDate.trim() } : {}),
        ...(preferredTime.trim() ? { preferredTime: preferredTime.trim() } : {}),
        ...(budget.trim() ? { budget: Number(budget.trim()) } : {}),
      };

      const res = await api.post('/bookings/custom-work', payload);
      const booking = res.data?.booking;
      const bookingRef = booking?.bookingNumber || booking?.id || 'Created';

      Alert.alert(
        'Custom Work Posted',
        `Your custom work request (${bookingRef}) has been posted in ${categoryName}. Matching verified professionals can now view and accept it.`,
        [
          {
            text: 'View My Bookings',
            onPress: () => router.replace('/(customer)/bookings'),
          },
        ]
      );
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.userMessage ||
        'Failed to post custom work request. Please try again.';
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      <MobileHeader title="Add Your Own Work" showBack />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Category Context Banner */}
          <View style={styles.categoryBanner}>
            <View style={styles.categoryIconCircle}>
              <Ionicons name="briefcase" size={20} color="#FF7A00" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerLabel}>Selected Category</Text>
              <Text style={styles.bannerCategory}>{categoryName}</Text>
            </View>
            <View style={styles.customBadge}>
              <Text style={styles.customBadgeText}>Custom Work</Text>
            </View>
          </View>

          <Text style={styles.helperNote}>
            Describe your exact requirement below. Verified professionals in this category will review your request and respond.
          </Text>

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={colors.error} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <View style={styles.formCard}>
            <Text style={styles.label}>
              Work Title <Text style={styles.required}>*</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="e.g., Ration card correction & counter follow-up"
              placeholderTextColor={colors.textMuted}
              value={workTitle}
              onChangeText={setWorkTitle}
              maxLength={120}
            />

            <Text style={styles.label}>
              Work Description / Details <Text style={styles.required}>*</Text>
            </Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Explain what needs to be done, documents/items involved, and any specific instructions..."
              placeholderTextColor={colors.textMuted}
              value={workDescription}
              onChangeText={setWorkDescription}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              maxLength={2000}
            />

            <Text style={styles.label}>
              Work Location / Address <Text style={styles.required}>*</Text>
            </Text>
            <TextInput
              style={styles.input}
              placeholder="House/Office address, area, landmark, city"
              placeholderTextColor={colors.textMuted}
              value={serviceAddress}
              onChangeText={setServiceAddress}
              maxLength={300}
            />

            {parsedSubcategories.length > 0 && (
              <>
                <Text style={styles.label}>Related Work Type (Optional)</Text>
                <View style={styles.chipsWrap}>
                  {parsedSubcategories.slice(0, 6).map((sub) => {
                    const active = selectedSubcategory === sub;
                    return (
                      <TouchableOpacity
                        key={sub}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => setSelectedSubcategory(active ? '' : sub)}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                          {sub}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}

            <View style={styles.rowTwo}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Preferred Date (Optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={colors.textMuted}
                  value={preferredDate}
                  onChangeText={setPreferredDate}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Preferred Time (Optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="10:00"
                  placeholderTextColor={colors.textMuted}
                  value={preferredTime}
                  onChangeText={setPreferredTime}
                />
              </View>
            </View>

            <View style={styles.chipsWrap}>
              {QUICK_TIMES.map((t) => {
                const active = preferredTime === t;
                return (
                  <TouchableOpacity
                    key={t}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setPreferredTime(t)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.label}>Expected Budget ₹ (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g., 500"
              placeholderTextColor={colors.textMuted}
              value={budget}
              onChangeText={setBudget}
              keyboardType="numeric"
            />
          </View>

          <TouchableOpacity
            style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
            onPress={handleSubmit}
            disabled={submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="send" size={18} color="#FFFFFF" />
                <Text style={styles.submitBtnText}>Post Custom Work Request</Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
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
    paddingBottom: 40,
  },
  categoryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0B192C',
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 12,
    marginBottom: spacing.sm,
  },
  categoryIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FFF7E6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerLabel: {
    fontSize: 11,
    color: '#CBD5E1',
    fontWeight: '600',
  },
  bannerCategory: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  customBadge: {
    backgroundColor: '#FFC928',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  customBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0B192C',
  },
  helperNote: {
    fontSize: 12.5,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginBottom: spacing.md,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: colors.error,
    fontWeight: '600',
  },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.sm,
    marginBottom: spacing.lg,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0B192C',
    marginBottom: 6,
    marginTop: 10,
  },
  required: {
    color: '#DC2626',
  },
  input: {
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
  },
  textArea: {
    minHeight: 96,
    paddingTop: 10,
  },
  rowTwo: {
    flexDirection: 'row',
    gap: 10,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  chip: {
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipActive: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FF7A00',
  },
  chipText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#EA580C',
    fontWeight: '700',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FF7A00',
    borderRadius: radius.lg,
    paddingVertical: 15,
    ...shadows.md,
  },
  submitBtnDisabled: {
    opacity: 0.7,
  },
  submitBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
