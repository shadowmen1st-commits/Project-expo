import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  FlatList,
  Modal,
  TextInput,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { MobileHeader } from '../../components/MobileHeader';
import { BrandLogo } from '../../components/BrandLogo';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, typography, radius } from '../../theme';
import api from '../../config/api';
import { storage } from '../../utils/storage';

interface VerifiedAgency {
  companyId: string;
  companyName: string;
  businessType?: string;
  city?: string;
  state?: string;
}

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
};

export default function SignupScreen() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState<'CUSTOMER' | 'WORKER' | 'COMPANY'>('CUSTOMER');
  const [driverType, setDriverType] = useState<'AGENCY' | 'SOLO'>('SOLO');
  const [selectedCompanyId, setSelectedCompanyId] = useState('');
  const [agencies, setAgencies] = useState<VerifiedAgency[]>([]);
  const [agenciesLoading, setAgenciesLoading] = useState(false);
  const [agenciesError, setAgenciesError] = useState('');
  const [agencySearch, setAgencySearch] = useState('');
  const [agencyPickerVisible, setAgencyPickerVisible] = useState(false);
  const [agencyLoadAttempt, setAgencyLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const submitInFlight = useRef(false);

  const { registerUser, login } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (role !== 'WORKER') return;

    let active = true;
    setAgenciesLoading(true);
    setAgenciesError('');

    api.get<{ agencies?: VerifiedAgency[] }>('/company/verified-agencies')
      .then(({ data }) => {
        if (!Array.isArray(data?.agencies)) {
          throw new Error('The verified agencies response was invalid.');
        }
        if (active) setAgencies(data.agencies);
      })
      .catch((error: unknown) => {
        if (active) {
          setAgencies([]);
          setAgenciesError(getErrorMessage(error, 'Unable to load verified agencies. Please try again.'));
        }
      })
      .finally(() => {
        if (active) setAgenciesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [role, agencyLoadAttempt]);

  const filteredAgencies = agencies.filter((agency) => {
    const query = agencySearch.trim().toLowerCase();
    if (!query) return true;
    return [agency.companyName, agency.businessType, agency.city, agency.state]
      .some((value) => value?.toLowerCase().includes(query));
  });
  const selectedAgency = agencies.find((agency) => agency.companyId === selectedCompanyId);

  const validateForm = (): boolean => {
    if (!name.trim() || !email.trim() || !password) {
      setErrorMessage('Please fill in all required fields.');
      return false;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      setErrorMessage('Please enter a valid email address.');
      return false;
    }

    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return false;
    }

    if (confirmPassword && password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please check and try again.');
      return false;
    }

    if (role === 'WORKER' && driverType === 'AGENCY' && !selectedCompanyId) {
      setErrorMessage('Please select a verified agency.');
      return false;
    }

    return true;
  };

  const handleSignup = async () => {
    if (loading || submitInFlight.current) return;
    if (!validateForm()) return;

    setErrorMessage('');
    submitInFlight.current = true;
    setLoading(true);

    try {
      const payload = role === 'WORKER'
        ? {
            name: name.trim(),
            email: email.trim(),
            phone: phone.trim(),
            password,
            role,
            driverType,
            companyId: driverType === 'AGENCY' ? selectedCompanyId : null,
          }
        : {
            name: name.trim(),
            email: email.trim(),
            phone: phone.trim(),
            password,
            role,
          };
      await registerUser(payload);

      const loggedUser = await login(email.trim(), password);

      if (loggedUser.role === 'WORKER') {
        if (
          loggedUser.verificationStatus === 'APPROVED' ||
          loggedUser.isKycVerified === true ||
          loggedUser.verificationBadge === true
        ) {
          router.replace('/(worker)/dashboard');
        } else {
          router.replace('/(worker)/profile');
        }
      } else {
        // Check if there is a pending guest booking to resume
        const pendingRaw =
          (await storage.getItem('SHADOWMEN_GUEST_PENDING_BOOKING')) ||
          (await storage.getItem('SHADOWMAN_GUEST_PENDING_BOOKING')) ||
          (await storage.getItem('JOBNEST_GUEST_PENDING_BOOKING'));
        let targetWorkerId = '';
        if (pendingRaw) {
          try {
            const p = JSON.parse(pendingRaw);
            if (p?.workerId) targetWorkerId = p.workerId;
          } catch {}
        }
        if (targetWorkerId) {
          router.replace(`/(customer)/booking/${targetWorkerId}` as any);
        } else {
          router.replace('/(customer)/dashboard');
        }
      }
    } catch (err: any) {
      setErrorMessage(getErrorMessage(err, 'Registration failed. Please try again.'));
    } finally {
      submitInFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <MobileHeader title="Create Account" showBack />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.headerContainer}>
            <BrandLogo size="md" showWordmark={false} style={{ marginBottom: 10 }} />
            <Text style={styles.welcomeText}>Join SHADOWMEN</Text>
            <Text style={styles.subtitleText}>Create your account to start booking or offering services</Text>
          </View>

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={20} color={colors.error} />
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          {/* Account Role Selector */}
          <Text style={styles.roleLabel}>Select Account Type</Text>
          <View style={styles.roleRow}>
            <TouchableOpacity
              style={[styles.roleOption, role === 'CUSTOMER' && styles.roleOptionActive]}
              onPress={() => setRole('CUSTOMER')}
              activeOpacity={0.7}
            >
              <Ionicons
                name="person-outline"
                size={20}
                color={role === 'CUSTOMER' ? colors.primaryDark : colors.textMuted}
              />
              <Text style={[styles.roleText, role === 'CUSTOMER' && styles.roleTextActive]}>
                Customer
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.roleOption, role === 'WORKER' && styles.roleOptionActive]}
              onPress={() => setRole('WORKER')}
              activeOpacity={0.7}
            >
              <Ionicons
                name="briefcase-outline"
                size={20}
                color={role === 'WORKER' ? colors.primaryDark : colors.textMuted}
              />
              <Text style={[styles.roleText, role === 'WORKER' && styles.roleTextActive]}>
                Worker
              </Text>
            </TouchableOpacity>
          </View>

          {role === 'WORKER' && (
            <View style={styles.driverTypeContainer}>
              <Text style={styles.driverTypeHeading}>Select Your Work Type</Text>
              <View style={styles.driverTypeRow}>
                <TouchableOpacity
                  style={[
                    styles.driverTypeCard,
                    driverType === 'AGENCY' && styles.driverTypeCardSelected,
                  ]}
                  onPress={() => {
                    setDriverType('AGENCY');
                    setAgencySearch('');
                    setAgencyPickerVisible(true);
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: driverType === 'AGENCY' }}
                >
                  <View style={styles.driverTypeIcon}>
                    <Ionicons
                      name="business-outline"
                      size={22}
                      color={driverType === 'AGENCY' ? colors.primaryDark : colors.textMuted}
                    />
                  </View>
                  <Text style={[styles.driverTypeTitle, driverType === 'AGENCY' && styles.driverTypeTitleSelected]}>
                    Agency Driver
                  </Text>
                  <Text style={styles.driverTypeDescription}>Join an approved Agency.</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.driverTypeCard,
                    driverType === 'SOLO' && styles.driverTypeCardSelected,
                  ]}
                  onPress={() => {
                    setDriverType('SOLO');
                    setSelectedCompanyId('');
                    setAgencySearch('');
                    setAgencyPickerVisible(false);
                  }}
                  activeOpacity={0.75}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: driverType === 'SOLO' }}
                >
                  <View style={styles.driverTypeIcon}>
                    <Ionicons
                      name="person-outline"
                      size={22}
                      color={driverType === 'SOLO' ? colors.primaryDark : colors.textMuted}
                    />
                  </View>
                  <Text style={[styles.driverTypeTitle, driverType === 'SOLO' && styles.driverTypeTitleSelected]}>
                    Solo Driver
                  </Text>
                  <Text style={styles.driverTypeDescription}>Work independently.</Text>
                </TouchableOpacity>
              </View>

              {driverType === 'AGENCY' && (
                <View style={styles.agencyField}>
                  <Text style={styles.agencyLabel}>Select an approved Agency *</Text>
                  <TouchableOpacity
                    style={styles.agencySelector}
                    onPress={() => setAgencyPickerVisible(true)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                  >
                    <Ionicons name="business-outline" size={20} color={colors.primaryDark} />
                    <Text
                      style={[styles.agencySelectorText, !selectedAgency && styles.agencyPlaceholder]}
                      numberOfLines={2}
                    >
                      {selectedAgency
                        ? `${selectedAgency.companyName}${selectedAgency.businessType ? ` — ${selectedAgency.businessType}` : ''}`
                        : 'Search and select a verified agency'}
                    </Text>
                    <Ionicons name="chevron-down" size={20} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          <View style={styles.formContainer}>
            <AppInput
              label="Full Name *"
              placeholder="Enter your full name"
              value={name}
              onChangeText={setName}
              icon="person-outline"
            />

            <AppInput
              label="Email Address *"
              placeholder="name@example.com"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              icon="mail-outline"
            />

            <AppInput
              label="Phone Number"
              placeholder="+91 9876543210"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              icon="call-outline"
            />

            <AppInput
              label="Password *"
              placeholder="Min 6 characters"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              icon="lock-closed-outline"
            />

            <AppInput
              label="Confirm Password"
              placeholder="Re-enter your password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              icon="lock-closed-outline"
            />

            <AppButton
              title="Create Account"
              onPress={handleSignup}
              loading={loading}
              disabled={loading}
              variant="primary"
              size="lg"
              style={styles.submitBtn}
            />

            {/* Social Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR SIGN UP WITH</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Google Sign Up Button */}
            <GoogleSignInButton
              mode="SIGNUP"
              role={role === 'WORKER' ? 'WORKER' : 'CUSTOMER'}
              label={role === 'WORKER' ? 'Sign up as Pro with Google' : 'Sign up with Google'}
              onError={(err) => setErrorMessage(err)}
            />
          </View>

          <View style={styles.footerContainer}>
            <Text style={styles.footerText}>Already have an account? </Text>
            <TouchableOpacity onPress={() => router.push('/(auth)/login')}>
              <Text style={styles.loginLink}>Sign In</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.footerContainer, { marginTop: spacing.md }]}>
            <TouchableOpacity onPress={() => router.push('/(auth)/company-register')}>
              <Text style={[styles.loginLink, { color: colors.accent, fontWeight: '700' }]}>
                🏢 Register as a Company / Business
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={agencyPickerVisible && role === 'WORKER' && driverType === 'AGENCY'}
        animationType="slide"
        transparent
        onRequestClose={() => setAgencyPickerVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent} accessibilityViewIsModal>
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleGroup}>
                <Text style={styles.modalTitle}>Select an Agency</Text>
                <Text style={styles.modalSubtitle}>Only verified agencies are listed.</Text>
              </View>
              <TouchableOpacity
                onPress={() => setAgencyPickerVisible(false)}
                style={styles.modalCloseButton}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="Close agency selector"
              >
                <Ionicons name="close" size={22} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.agencySearchContainer}>
              <Ionicons name="search-outline" size={18} color={colors.textMuted} />
              <TextInput
                style={styles.agencySearchInput}
                placeholder="Search agency name or business type"
                placeholderTextColor={colors.textMuted}
                value={agencySearch}
                onChangeText={setAgencySearch}
                autoCapitalize="none"
                accessibilityLabel="Search verified agencies"
              />
            </View>

            {agenciesLoading ? (
              <View style={styles.agencyState}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={styles.agencyStateText}>Loading verified agencies...</Text>
              </View>
            ) : agenciesError ? (
              <View style={styles.agencyState}>
                <Ionicons name="alert-circle-outline" size={30} color={colors.error} />
                <Text style={styles.agencyErrorText}>{agenciesError}</Text>
                <TouchableOpacity
                  style={styles.retryButton}
                  onPress={() => setAgencyLoadAttempt((attempt) => attempt + 1)}
                  accessibilityRole="button"
                >
                  <Text style={styles.retryButtonText}>Try again</Text>
                </TouchableOpacity>
              </View>
            ) : agencies.length === 0 ? (
              <View style={styles.agencyState}>
                <Ionicons name="business-outline" size={30} color={colors.textMuted} />
                <Text style={styles.agencyStateText}>No verified agencies are available right now.</Text>
              </View>
            ) : filteredAgencies.length === 0 ? (
              <View style={styles.agencyState}>
                <Ionicons name="search-outline" size={30} color={colors.textMuted} />
                <Text style={styles.agencyStateText}>No agencies match your search.</Text>
              </View>
            ) : (
              <FlatList
                data={filteredAgencies}
                keyExtractor={(agency) => agency.companyId}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => {
                  const isSelected = item.companyId === selectedCompanyId;
                  const details = [item.businessType, item.city, item.state].filter(Boolean).join(' · ');
                  return (
                    <TouchableOpacity
                      style={[styles.agencyOption, isSelected && styles.agencyOptionSelected]}
                      onPress={() => {
                        setSelectedCompanyId(item.companyId);
                        setAgencyPickerVisible(false);
                      }}
                      activeOpacity={0.7}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: isSelected }}
                    >
                      <View style={styles.agencyOptionIcon}>
                        <Ionicons
                          name="business-outline"
                          size={18}
                          color={isSelected ? colors.primaryDark : colors.textSecondary}
                        />
                      </View>
                      <View style={styles.agencyOptionDetails}>
                        <Text style={styles.agencyOptionName}>{item.companyName}</Text>
                        {details ? <Text style={styles.agencyOptionMeta}>{details}</Text> : null}
                      </View>
                      {isSelected && <Ionicons name="checkmark-circle" size={22} color={colors.primaryDark} />}
                    </TouchableOpacity>
                  );
                }}
              />
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  headerContainer: {
    marginVertical: spacing.lg,
  },
  welcomeText: {
    fontSize: typography.sizes.xxl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  subtitleText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginTop: 4,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: colors.error,
    padding: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  errorText: {
    color: colors.error,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    flex: 1,
  },
  roleLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  roleRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  roleOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    gap: spacing.xs,
  },
  roleOptionActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  roleText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  roleTextActive: {
    color: colors.primaryDark,
    fontWeight: typography.weights.bold,
  },
  driverTypeContainer: {
    marginBottom: spacing.lg,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.lg,
  },
  driverTypeHeading: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  driverTypeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  driverTypeCard: {
    flex: 1,
    minHeight: 128,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  driverTypeCardSelected: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
  },
  driverTypeIcon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.sm,
    marginBottom: spacing.xs,
  },
  driverTypeTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  driverTypeTitleSelected: {
    color: colors.primaryDark,
    fontWeight: typography.weights.bold,
  },
  driverTypeDescription: {
    marginTop: spacing.xs,
    fontSize: typography.sizes.xs,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  agencyField: {
    marginTop: spacing.md,
  },
  agencyLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  agencySelector: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  agencySelectorText: {
    flex: 1,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.medium,
    color: colors.textPrimary,
  },
  agencyPlaceholder: {
    color: colors.textMuted,
    fontWeight: typography.weights.regular,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlay,
  },
  modalContent: {
    maxHeight: '82%',
    minHeight: 360,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  modalTitleGroup: {
    flex: 1,
  },
  modalTitle: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  modalSubtitle: {
    marginTop: spacing.xxs,
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
  modalCloseButton: {
    padding: spacing.xs,
  },
  agencySearchContainer: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
  },
  agencySearchInput: {
    flex: 1,
    fontSize: typography.sizes.md,
    color: colors.textPrimary,
  },
  agencyState: {
    minHeight: 180,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
  },
  agencyStateText: {
    marginTop: spacing.sm,
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  agencyErrorText: {
    marginTop: spacing.sm,
    fontSize: typography.sizes.sm,
    color: colors.error,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.primaryLight,
    borderRadius: radius.md,
  },
  retryButtonText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.primaryDark,
  },
  agencyOption: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.xs,
    borderRadius: radius.md,
  },
  agencyOptionSelected: {
    backgroundColor: colors.primaryLight,
  },
  agencyOptionIcon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.sm,
  },
  agencyOptionDetails: {
    flex: 1,
    marginRight: spacing.sm,
  },
  agencyOptionName: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  agencyOptionMeta: {
    marginTop: spacing.xxs,
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
  formContainer: {
    marginBottom: spacing.xl,
  },
  submitBtn: {
    marginTop: spacing.md,
  },
  footerContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerText: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
  },
  loginLink: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.accent,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.xs,
    gap: spacing.sm,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.borderLight || '#E2E8F0',
  },
  dividerText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.textMuted || '#94A3B8',
    letterSpacing: 0.5,
  },
});
