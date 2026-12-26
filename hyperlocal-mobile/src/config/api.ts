import axios from 'axios';
import { Platform } from 'react-native';
import { storage } from '../utils/storage';
import { isTerminalAuthenticationFailure } from '../utils/authSession';

const DEFAULT_PUBLIC_HTTPS_BACKEND = 'https://project-expo-md7o.onrender.com';

export const normalizeApiUrl = (url?: string) => {
  let cleaned = (url || '').trim();

  // If no URL is provided, fallback cleanly to live HTTPS backend accessible via Wi-Fi and Mobile Data
  if (!cleaned) {
    cleaned = 'https://project-expo-md7o.onrender.com/api/v1';
  }

  // Remove trailing slashes
  cleaned = cleaned.replace(/\/+$/, '');

  // Prevent duplicate prefixes like /api/api or /api/v1/api/v1
  cleaned = cleaned.replace(/\/api\/api$/, '/api');
  cleaned = cleaned.replace(/\/v1\/v1$/, '/v1');
  cleaned = cleaned.replace(/\/api\/v1\/api\/v1$/, '/api/v1');

  if (!cleaned.endsWith('/api') && !cleaned.endsWith('/api/v1')) {
    cleaned += '/api';
  }

  return cleaned;
};

export const normalizeSocketUrl = (url?: string, apiBaseUrl?: string) => {
  let cleaned = (url || '').trim();
  if (!cleaned && apiBaseUrl) {
    cleaned = apiBaseUrl.replace(/\/api(\/v1)?\/?$/, '');
  }
  if (!cleaned) {
    cleaned = DEFAULT_PUBLIC_HTTPS_BACKEND;
  }
  return cleaned.replace(/\/+$/, '');
};

export const API_BASE_URL = normalizeApiUrl(process.env.EXPO_PUBLIC_API_URL);
export const SOCKET_BASE_URL = normalizeSocketUrl(process.env.EXPO_PUBLIC_SOCKET_URL, API_BASE_URL);

console.log('[API_CONFIG]', {
  environment: __DEV__ ? 'development' : 'production',
  apiUrl: API_BASE_URL,
  socketUrl: SOCKET_BASE_URL,
  platform: Platform.OS,
});

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 25000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

// In-memory token mirror to avoid async SecureStore/AsyncStorage reads on every request
let cachedAccessToken: string | null | undefined = undefined;

export const setCachedAccessToken = (token: string | null) => {
  cachedAccessToken = token && token !== 'null' && token !== 'undefined' && token.trim() !== ''
    ? token.trim()
    : null;
};

// Request Interceptor: Attach bearer token & log safely
api.interceptors.request.use(
  async (config) => {
    const isPublicRoute = ['/auth/login', '/auth/register', '/auth/refresh', '/categories', '/services', '/workers/search', '/emergency-contacts', '/locations/search', '/health'].some(
      (path) => config.url?.includes(path)
    );

    if (cachedAccessToken === undefined) {
      const stored = await storage.getItem('accessToken');
      setCachedAccessToken(stored);
    }
    const token = cachedAccessToken;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
      if (__DEV__ && !isPublicRoute) {
        console.log(`[API_AUTH] Authorized request to ${config.url}`);
      }
    } else {
      delete config.headers.Authorization;
    }

    if (Platform.OS === 'web' && typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      delete config.headers['Content-Type'];
    }

    if (config.url && (config.baseURL?.endsWith('/v1') || API_BASE_URL.endsWith('/v1')) && config.url.startsWith('/v1/')) {
      config.url = config.url.replace(/^\/v1\//, '/');
    }

    if (__DEV__) {
      console.log('[API_REQUEST]', {
        method: config.method?.toUpperCase(),
        url: config.url,
        baseURL: config.baseURL || API_BASE_URL,
      });
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let isRefreshing = false;
let failedQueue: Array<{ resolve: (token: string) => void; reject: (err: any) => void }> = [];

const clearStoredSessionTokens = async () => {
  setCachedAccessToken(null);
  await storage.removeItem('accessToken');
  await storage.removeItem('refreshToken');
  delete api.defaults.headers.common.Authorization;
};

export const getAuthenticatedHeaders = async (additionalHeaders: Record<string, string> = {}) => {
  const token = await storage.getItem('accessToken');
  if (!token || token === 'null' || token === 'undefined' || !token.trim()) {
    return { ...additionalHeaders };
  }
  return {
    ...additionalHeaders,
    Authorization: `Bearer ${token.trim()}`,
  };
};

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token!);
    }
  });
  failedQueue = [];
};

/**
 * Public health check diagnostic helper
 */
export const checkServerHealth = async (): Promise<{ ok: boolean; status?: number; data?: any; error?: string }> => {
  const baseForHealth = API_BASE_URL.replace(/\/v1\/?$/, '');
  const healthEndpoint = `${baseForHealth}/v1/health`;
  try {
    const res = await axios.get(healthEndpoint, { timeout: 10000 });
    console.log('[SERVER_HEALTH]', {
      reachable: true,
      status: res.status,
      url: healthEndpoint,
    });
    return { ok: res.status === 200, status: res.status, data: res.data };
  } catch (err: any) {
    try {
      const fallbackUrl = `${baseForHealth}/health`;
      const fallbackRes = await axios.get(fallbackUrl, { timeout: 10000 });
      console.log('[SERVER_HEALTH]', {
        reachable: true,
        status: fallbackRes.status,
        url: fallbackUrl,
      });
      return { ok: fallbackRes.status === 200, status: fallbackRes.status, data: fallbackRes.data };
    } catch (fallbackErr: any) {
      const targetErr = fallbackErr || err;
      const status = targetErr?.response?.status || err?.response?.status || 0;
      const code = targetErr?.code || err?.code || '';
      const safeErrorMsg = targetErr?.message || err?.message || 'Server unreachable';
      let failureType: 'timeout' | 'http_error' | 'cors_or_network' | 'offline' = 'cors_or_network';
      if (code === 'ECONNABORTED' || /timeout/i.test(safeErrorMsg)) {
        failureType = 'timeout';
      } else if (status >= 400) {
        failureType = 'http_error';
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        failureType = 'offline';
      }
      console.log('[SERVER_HEALTH]', {
        reachable: false,
        status,
        failureType,
        url: healthEndpoint,
        error: safeErrorMsg,
      });
      return {
        ok: false,
        status,
        error: safeErrorMsg,
      };
    }
  }
};

// Response Interceptor: Safe status differentiation & error handling
api.interceptors.response.use(
  (response) => {
    console.log('[API_RESPONSE]', {
      status: response.status,
      url: response.config.url,
    });
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    if (!originalRequest) return Promise.reject(error);

    const isAuthRoute = ['/auth/login', '/auth/register', '/auth/refresh'].some((path) =>
      originalRequest.url?.includes(path)
    );

    // Auto-refresh on 401
    if (error.response?.status === 401 && !originalRequest._retry && !isAuthRoute) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refreshToken = await storage.getItem('refreshToken');
        if (!refreshToken || refreshToken === 'null' || refreshToken === 'undefined' || !refreshToken.trim()) {
          await clearStoredSessionTokens();
          processQueue(new Error('No refresh token available'), null);
          return Promise.reject(error);
        }

        const res = await axios.post(
          `${API_BASE_URL}/auth/refresh`,
          { refreshToken: refreshToken.trim() },
          { headers: { 'Content-Type': 'application/json' }, withCredentials: true, timeout: 10000 }
        );

        const newToken = res.data?.accessToken;
        const newRefreshToken = res.data?.refreshToken;

        if (newToken) {
          await storage.setItem('accessToken', newToken);
          if (newRefreshToken) {
            await storage.setItem('refreshToken', newRefreshToken);
          }

          api.defaults.headers.common.Authorization = `Bearer ${newToken}`;
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          processQueue(null, newToken);
          return api(originalRequest);
        } else {
          const missingTokenError = new Error('Refresh response missing token');
          processQueue(missingTokenError, null);
          return Promise.reject(error);
        }
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        const refreshStatus = (refreshErr as any)?.response?.status;
        if (isTerminalAuthenticationFailure(refreshStatus)) {
          await clearStoredSessionTokens();
        }
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    // Determine user-facing friendly message
    if (!error.response) {
      const code = error.code || '';
      const msg = (error.message || '').toLowerCase();
      let userFriendlyMsg = 'Internet connection unavailable.';

      if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || msg.includes('timeout')) {
        userFriendlyMsg = 'SHADOWMEN server request timed out. Please check your connection and try again.';
      } else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || msg.includes('not found') || msg.includes('unknown host')) {
        userFriendlyMsg = 'Unable to reach SHADOWMEN server. Please verify your internet connection.';
      } else if (code === 'ECONNREFUSED' || msg.includes('connection refused')) {
        userFriendlyMsg = 'SHADOWMEN server is temporarily unavailable.';
      } else if (code.includes('SSL') || code.includes('CERT') || msg.includes('ssl') || msg.includes('cert')) {
        userFriendlyMsg = 'Secure SSL/TLS connection failed. Please verify your device connection.';
      } else if (msg.includes('network request failed') || msg.includes('network error')) {
        userFriendlyMsg = 'Unable to connect to SHADOWMEN server. Please check your network connection.';
      }

      console.error('[API_NETWORK_ERROR]', {
        message: error.message,
        code: error.code,
        baseURL: originalRequest?.baseURL || API_BASE_URL,
        url: originalRequest?.url,
      });

      error.userMessage = userFriendlyMsg;
    } else {
      const status = error.response.status;
      const serverMsg = typeof error.response.data === 'object' ? error.response.data?.message : undefined;
      const reqPath = originalRequest?.url || '';
      const reqMethod = (originalRequest?.method || 'GET').toUpperCase();

      console.error('[API_HTTP_ERROR]', {
        status,
        method: reqMethod,
        url: `${originalRequest?.baseURL || API_BASE_URL}${reqPath}`,
        errorCode: typeof error.response.data === 'object' ? error.response.data?.errorCode : undefined,
        message: serverMsg || error.message,
      });

      if (status === 401) {
        error.userMessage = serverMsg || 'Session expired or invalid credentials (401). Please sign in again.';
      } else if (status === 403) {
        error.userMessage = serverMsg || 'Access denied (403). You do not have permission for this action.';
      } else if (status === 404) {
        error.userMessage = serverMsg
          ? `${serverMsg} (HTTP 404)`
          : `Endpoint or resource not found (HTTP 404: ${reqMethod} ${reqPath}).`;
      } else if (status === 408) {
        error.userMessage = serverMsg || 'Request timed out (408). Please try again.';
      } else if (status === 429) {
        error.userMessage = serverMsg || 'Too many requests (429). Please wait a moment and try again.';
      } else if (status === 502) {
        error.userMessage = 'SHADOWMEN gateway error (502). Server is starting up or reloading.';
      } else if (status === 503) {
        error.userMessage = serverMsg || 'SHADOWMEN service is temporarily unavailable (503).';
      } else if (status >= 500) {
        error.userMessage = serverMsg || `SHADOWMEN server encountered an error (HTTP ${status}). Please try again.`;
      } else {
        error.userMessage = serverMsg || error.message || `Request failed (HTTP ${status}). Please try again.`;
      }
    }

    return Promise.reject(error);
  }
);

export default api;

