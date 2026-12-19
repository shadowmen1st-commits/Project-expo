import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useAuth } from '../context/AuthContext';
import { AppButton } from './AppButton';
import { AppInput } from './AppInput';
import { GoogleSignInButton } from './GoogleSignInButton';
import { Ionicons } from '@expo/vector-icons';
import { BrandLogo } from './BrandLogo';
import { checkServerHealth } from '../config/api';
import { colors, spacing, typography, radius, shadows } from '../theme';
import { storage } from '../utils/storage';

type LoginRole = 'CUSTOMER' | 'WORKER';

export function AuthLoginScreen({ requiredRole }: { requiredRole?: LoginRole }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const isWorkerLogin = requiredRole === 'WORKER';
  const isCustomerLogin = requiredRole === 'CUSTOMER';

  useEffect(() => {
    // Perform server health check diagnostic on login screen load
    checkServerHealth().catch(() => {});
  }, []);

  const handleLogin = async () => {
    const targetIdentifier = email;
    const targetPassword = password;

    if (!targetIdentifier.trim() || !targetPassword.trim()) {
      setError(`Please enter ${isWorkerLogin ? 'your email or phone' : 'your email'} and password.`);
      return;
    }

    try {
      setError(null);
      setLoading(true);

      const loggedInUser = await login(targetIdentifier.trim(), targetPassword, requiredRole);

      if (loggedInUser?.role === 'ADMIN') {
        router.replace('/(admin)/dashboard');
      } else if (loggedInUser?.role === 'COMPANY') {
        router.replace('/(company)/dashboard');
      } else if (loggedInUser?.role === 'WORKER') {
        if (isWorkerLogin) {
          router.replace('/worker');
        } else if (
          loggedInUser.verificationStatus === 'APPROVED' ||
          loggedInUser.isKycVerified === true ||
          loggedInUser.verificationBadge === true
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
        let targetWorkerId = params.workerId ? String(params.workerId) : '';
        if (pendingRaw) {
          try {
            const p = JSON.parse(pendingRaw);
            if (p?.workerId) targetWorkerId = p.workerId;
          } catch {}
        }
        if (params.redirect === 'booking' || targetWorkerId) {
          router.replace(`/(customer)/booking/${targetWorkerId}` as any);
        } else {
          router.replace('/(customer)/dashboard');
        }
      }
    } catch (err: any) {
      if (err.userMessage) {
        setError(err.userMessage);
      } else if (err.response?.status === 401) {
        setError('Invalid email or password.');
      } else {
        setError(err.response?.data?.message || err.message || 'Login failed. Please check your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* Header Brand */}
          <View
            style={[
              styles.topBrandArea,
              { paddingTop: Math.max(insets.top, 24) + spacing.lg },
            ]}
          >
            <View style={styles.headerCurveAccent} pointerEvents="none" />
            <BrandLogo size="xl" showWordmark={false} style={styles.brandLogoCenter} />
            <Text style={[styles.brandTitle, { color: '#F7941D' }]}>
              SHADOWMEN
            </Text>
            <View style={[styles.taglineRow, { paddingHorizontal: 16 }]}>
              <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: '600', letterSpacing: 0.4, textAlign: 'center', color: '#E2E8F0', flexShrink: 1 }}>
                SHADOWMEN ASSURES YOUR AVAILABILITY EVERYWHERE ANYTIME
              </Text>
            </View>
          </View>

          {/* Form Sheet */}
          <View
            style={[
              styles.sheetContainer,
              { paddingBottom: Math.max(insets.bottom, spacing.xl) },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {isWorkerLogin ? (
                  <>Worker <Text style={styles.sheetTitleAccent}>Login</Text></>
                ) : (
                  <>Welcome <Text style={styles.sheetTitleAccent}>Back</Text></>
                )}
              </Text>
              <Text style={styles.sheetSubtitle}>
                {isWorkerLogin
                  ? 'Sign in with your worker account to open your dashboard.'
                  : 'Sign in to access your account &amp; services'}
              </Text>
            </View>

          {/* Form */}
          <View style={styles.formContainer}>
            {error && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={18} color={colors.error} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <AppInput
              label={isWorkerLogin ? 'Email or Phone' : 'Email Address'}
              placeholder={isWorkerLogin ? 'name@example.com or phone number' : 'name@example.com'}
              value={email}
              onChangeText={setEmail}
              keyboardType={isWorkerLogin ? 'default' : 'email-address'}
              autoCapitalize="none"
              icon={isWorkerLogin ? 'person-outline' : 'mail-outline'}
            />

            <AppInput
              label="Password"
              placeholder="••••••••"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              icon="lock-closed-outline"
            />

            <AppButton
              title="Sign In"
              onPress={() => handleLogin()}
              loading={loading}
              disabled={loading}
              variant="primary"
              size="lg"
              style={styles.submitBtn}
            />

            {isCustomerLogin && (
              <TouchableOpacity
                style={styles.workerLoginButton}
                onPress={() => router.push('/worker/login')}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Worker Login"
              >
                <Ionicons name="briefcase-outline" size={18} color={colors.primaryDark} />
                <Text style={styles.workerLoginText}>Worker Login</Text>
              </TouchableOpacity>
            )}

            {/* Social Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR CONTINUE WITH</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Google Sign In Button */}
            <GoogleSignInButton
              mode="LOGIN"
              role={isWorkerLogin ? 'WORKER' : 'CUSTOMER'}
              label="Continue with Google"
              onSuccess={isWorkerLogin || isCustomerLogin
                ? () => {
                    if (isWorkerLogin) router.replace('/worker');
                    else router.replace('/(customer)/dashboard');
                  }
                : undefined}
              onError={(err) => setError(err)}
            />
          </View>

          <View style={styles.footerContainer}>
            <Text style={styles.footerText}>Don't have an account? </Text>
            <TouchableOpacity onPress={() => router.push('/(auth)/signup')}>
              <Text style={styles.signupLink}>Sign Up</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.footerContainer, { marginTop: spacing.md }]}>
            <TouchableOpacity
              style={styles.companyLinkBtn}
              onPress={() => router.push('/(auth)/company-register')}
              activeOpacity={0.75}
            >
              <Ionicons name="business-outline" size={16} color={colors.accentDark} />
              <Text style={styles.companyLinkText}>Register as a Company / Business</Text>
            </TouchableOpacity>
          </View>

          {isWorkerLogin && (
            <View style={[styles.footerContainer, { marginTop: spacing.md }]}>
              <Text style={styles.footerText}>Customer? </Text>
              <TouchableOpacity onPress={() => router.replace('/login')}>
                <Text style={styles.signupLink}>Customer Login</Text>
              </TouchableOpacity>
            </View>
          )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B192C',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  topBrandArea: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: spacing.xxl + 14,
    paddingHorizontal: spacing.xl,
    position: 'relative',
    overflow: 'hidden',
  },
  headerCurveAccent: {
    position: 'absolute',
    right: -60,
    bottom: -76,
    width: 255,
    height: 118,
    borderTopLeftRadius: 220,
    borderTopRightRadius: 40,
    backgroundColor: '#FFC928',
    transform: [{ rotate: '-9deg' }],
    opacity: 0.96,
  },
  brandLogoCenter: {
    marginBottom: spacing.md + 4,
  },
  brandTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.4,
    marginBottom: 10,
  },
  brandTitleAccent: {
    color: '#FFC928',
  },
  taglineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  taglineLine: {
    width: 24,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: '#FFC928',
    opacity: 0.85,
  },
  tagline: {
    color: '#E2E8F0',
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.medium,
    textAlign: 'center',
  },
  sheetContainer: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.xl,
    paddingTop: spacing.xl * 1.25,
    flex: 1,
    justifyContent: 'center',
    ...shadows.lg,
  },
  sheetHeader: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  sheetTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0B192C',
    marginBottom: spacing.xs,
    textAlign: 'center',
  },
  sheetTitleAccent: {
    color: '#F59E0B',
  },
  sheetSubtitle: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  formContainer: {
    gap: spacing.md + 2,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: colors.error,
    padding: spacing.md,
    borderRadius: radius.md,
    gap: spacing.sm,
  },
  errorText: {
    color: colors.error,
    fontSize: typography.sizes.sm,
    flex: 1,
  },
  submitBtn: {
    marginTop: spacing.sm,
  },
  workerLoginButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: '#FFF7E6',
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  workerLoginText: {
    color: colors.primaryDark,
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
  },
  footerContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  footerText: {
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
  },
  signupLink: {
    color: colors.primaryDark,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
  },
  companyLinkBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radius.md,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  companyLinkText: {
    color: colors.accentDark,
    fontSize: typography.sizes.sm,
    fontWeight: '700',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.sm,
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
