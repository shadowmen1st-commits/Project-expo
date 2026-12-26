import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import api, { setCachedAccessToken } from '../config/api';
import { storage } from '../utils/storage';
import { getOAuthCallbackTokens, isTerminalAuthenticationFailure } from '../utils/authSession';
import { registerPushTokenForUser, unregisterPushToken } from '../services/pushNotificationService';
import { clearAllDataCache } from '../services/dataCache';

// Complete auth session if redirected on web or deep linking
WebBrowser.maybeCompleteAuthSession();

export interface UserType {
  _id: string;
  id?: string;
  name: string;
  email: string;
  role: 'CUSTOMER' | 'WORKER' | 'ADMIN' | 'COMPANY';
  phone?: string;
  profileImage?: string | null;
  verificationStatus?: string;
  driverType?: 'AGENCY' | 'SOLO';
  agencyVerificationStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  superAdminVerificationStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  agencyRejectionReason?: string | null;
  superAdminRejectionReason?: string | null;
  kycStatus?: string;
  isKycVerified?: boolean;
  verificationBadge?: boolean;
  isVerified?: boolean;
}

interface AuthContextType {
  user: UserType | null;
  loading: boolean;
  login: (identifier: string, pass: string, requiredRole?: 'CUSTOMER' | 'WORKER') => Promise<UserType>;
  registerUser: (data: any) => Promise<UserType>;
  googleLogin: (mode?: 'LOGIN' | 'SIGNUP', role?: 'CUSTOMER' | 'WORKER') => Promise<UserType>;
  loginWithToken: (accessToken: string, refreshToken?: string) => Promise<UserType>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
  updateUser: (data: Partial<UserType>) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserType | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const router = useRouter();

  const restoreSession = useCallback(async () => {
    try {
      const token = await storage.getItem('accessToken');
      if (!token || token === 'null' || token === 'undefined' || !token.trim()) {
        setCachedAccessToken(null);
        delete api.defaults.headers.common.Authorization;
        setUser(null);
        setLoading(false);
        return;
      }
      if (__DEV__) console.log('AUTH: Restoring session via /auth/me');
      setCachedAccessToken(token.trim());
      api.defaults.headers.common.Authorization = `Bearer ${token.trim()}`;
      const response = await api.get('/auth/me');
      if (response.data?.user) {
        setUser(response.data.user);
        const uid = response.data.user._id || response.data.user.id;
        if (uid) registerPushTokenForUser(String(uid)).catch(() => {});
        if (__DEV__) console.log('AUTH: Session restored successfully for', response.data.user.email);
      } else {
        throw new Error('Session restoration returned no user profile.');
      }
    } catch (err) {
      const status = (err as any)?.response?.status;
      if (__DEV__) console.log('AUTH: restoreSession failed', { status, message: (err as any)?.message });
      if (isTerminalAuthenticationFailure(status)) {
        await storage.removeItem('accessToken');
        await storage.removeItem('refreshToken');
        delete api.defaults.headers.common.Authorization;
        delete api.defaults.headers.common.Authorization;
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  const login = async (
    identifier: string,
    password: string,
    requiredRole?: 'CUSTOMER' | 'WORKER',
  ): Promise<UserType> => {
    setLoading(true);
    const normalizedIdentifier = identifier.trim();
    const identifierType = normalizedIdentifier.includes('@') ? 'email' : 'phone';
    const normalizedPhone = identifierType === 'phone'
      ? normalizedIdentifier.replace(/[\s\-()]/g, '').replace(/^(?:\+91|91)(?=\d{10}$)/, '')
      : '';
    const credentials = identifierType === 'email'
      ? { email: normalizedIdentifier.toLowerCase() }
      : { phone: normalizedPhone };
    const loginEndpoint = `${api.defaults.baseURL}/auth/login`;
    console.log('[LOGIN_START]', { identifierType, endpoint: loginEndpoint, requiredRole: requiredRole || null, timestamp: new Date().toISOString() });
    console.log('[LOGIN_API_URL]', loginEndpoint);
    console.log('[LOGIN_REQUEST]', { identifierType, endpoint: loginEndpoint, hasPassword: Boolean(password), requiredRole: requiredRole || null });

    try {
      const response = await api.post('/auth/login', {
        ...credentials,
        password,
        ...(requiredRole ? { requiredRole } : {}),
      });

      console.log('[LOGIN_RESPONSE]', {
        endpoint: loginEndpoint,
        status: response.status,
        success: response.data?.success,
        role: response.data?.user?.role,
        userId: response.data?.user?.id || response.data?.user?._id,
        hasAccessToken: Boolean(response.data?.accessToken),
        hasRefreshToken: Boolean(response.data?.refreshToken),
      });

      const { accessToken, refreshToken, user: userData } = response.data;

      if (accessToken) {
        setCachedAccessToken(accessToken);
        await storage.setItem('accessToken', accessToken);
        api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
        console.log('[AUTH_TOKEN_STORAGE]', { accessTokenStored: true });
      }
      if (refreshToken) {
        await storage.setItem('refreshToken', refreshToken);
        console.log('[AUTH_TOKEN_STORAGE]', { refreshTokenStored: true });
      }

      console.log('[LOGIN_SUCCESS]', {
        endpoint: loginEndpoint,
        role: userData?.role,
        id: userData?.id || userData?._id,
      });

      setUser(userData);
      const uid = userData?._id || userData?.id;
      if (uid) registerPushTokenForUser(String(uid)).catch(() => {});
      return userData;
    } catch (err: any) {
      if (err.response) {
        console.error('[LOGIN_FAILURE]', {
          endpoint: loginEndpoint,
          status: err.response.status,
          errorCode: err.response.data?.errorCode,
          message: err.response.data?.message || err.message,
          validationDetails: Array.isArray(err.response.data?.validationDetails)
            ? err.response.data.validationDetails.map((d: any) => ({ field: d?.field, message: d?.message }))
            : undefined,
        });
      } else {
        console.error('[LOGIN_NETWORK_ERROR]', {
          endpoint: loginEndpoint,
          status: 0,
          message: err.message,
          code: err.code,
        });
      }
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const registerUser = async (data: any): Promise<UserType> => {
    setLoading(true);
    try {
      const response = await api.post('/auth/register', {
        ...data,
        email: data.email?.trim().toLowerCase(),
      });

      const { accessToken, refreshToken, user: userData } = response.data;

      if (accessToken) {
        setCachedAccessToken(accessToken);
        await storage.setItem('accessToken', accessToken);
        api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
      }
      if (refreshToken) {
        await storage.setItem('refreshToken', refreshToken);
      }

      if (userData) {
        setUser(userData);
        const uid = userData._id || userData.id;
        if (uid) registerPushTokenForUser(String(uid)).catch(() => {});
      }
      return userData;
    } finally {
      setLoading(false);
    }
  };

  const loginWithToken = async (accessToken: string, refreshToken?: string): Promise<UserType> => {
    setLoading(true);
    try {
      if (accessToken) {
        setCachedAccessToken(accessToken);
        await storage.setItem('accessToken', accessToken);
        api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
        if (__DEV__) console.log('AUTH: token stored successfully');
      }
      if (refreshToken) {
        await storage.setItem('refreshToken', refreshToken);
      } else {
        await storage.removeItem('refreshToken');
      }
      const response = await api.get('/auth/me');
      const userData = response.data?.user;
      if (!userData) {
        throw new Error('Failed to retrieve user profile after authentication.');
      }
      setUser(userData);
      const uid = userData?._id || userData?.id;
      if (uid) registerPushTokenForUser(String(uid)).catch(() => {});
      return userData;
    } finally {
      setLoading(false);
    }
  };

  const googleLogin = async (mode: 'LOGIN' | 'SIGNUP' = 'LOGIN', role: 'CUSTOMER' | 'WORKER' = 'CUSTOMER'): Promise<UserType> => {
    setLoading(true);
    try {
      const returnUrl = Linking.createURL('oauth-callback');
      console.log('[GOOGLE_AUTH_START]', { mode, role, returnUrl });

      const startRes = await api.get('/auth/oauth/google/start', {
        params: {
          mode,
          role,
          redirect: returnUrl,
        },
      });

      if (!startRes.data?.success || !startRes.data?.url) {
        throw new Error(startRes.data?.message || 'Google authentication is currently not configured or disabled.');
      }

      const authUrl = startRes.data.url;
      console.log('[GOOGLE_AUTH_OPEN]', { authUrl, returnUrl });

      const authResult = await WebBrowser.openAuthSessionAsync(authUrl, returnUrl);
      console.log('[GOOGLE_AUTH_RESULT]', authResult);

      if (authResult.type === 'success' && authResult.url) {
        const parsedUrl = Linking.parse(authResult.url);
        const { accessToken: token, refreshToken } = getOAuthCallbackTokens(parsedUrl.queryParams || {});
        const oauthStatus = parsedUrl.queryParams?.oauth;
        const errorCode = parsedUrl.queryParams?.errorCode;

        if (oauthStatus === 'failed' || errorCode) {
          throw new Error((parsedUrl.queryParams?.message as string) || `Google login failed (${errorCode || 'UNKNOWN'})`);
        }

        if (token) {
          const userObj = await loginWithToken(token, refreshToken);
          return userObj;
        } else {
          throw new Error('No authentication token received from Google callback.');
        }
      } else if (authResult.type === 'cancel' || authResult.type === 'dismiss') {
        throw new Error('Google sign-in was cancelled.');
      } else {
        throw new Error('Google sign-in could not be completed.');
      }
    } catch (err: any) {
      console.error('[GOOGLE_AUTH_ERROR]', err?.response?.data || err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await unregisterPushToken();
      const refreshToken = await storage.getItem('refreshToken');
      await api.post('/auth/logout', { refreshToken });
    } catch (e) {
      // Ignore logout API network failure
    } finally {
      setCachedAccessToken(null);
      await clearAllDataCache();
      await storage.removeItem('accessToken');
      await storage.removeItem('refreshToken');
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.removeItem('accessToken');
          window.localStorage.removeItem('refreshToken');
          window.localStorage.clear();
        } catch {
          // ignore web storage errors
        }
      }
      setUser(null);
      if (__DEV__) console.log('AUTH: Logout complete, storage tokens cleared');
      try {
        if (user?.role === 'WORKER') {
          router.replace('/worker/login');
        } else if (user?.role === 'ADMIN' || user?.role === 'COMPANY') {
          router.replace('/account/login');
        } else {
          router.replace('/login');
        }
      } catch {
        // ignore router errors if unmounted
      }
    }
  };

  const updateUser = (data: Partial<UserType>) => {
    setUser((prev) => (prev ? { ...prev, ...data } : null));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        registerUser,
        googleLogin,
        loginWithToken,
        logout,
        restoreSession,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
