const placeholder = /(change[_-]?me|your[_-]|example|placeholder|\.\.\.|test[_-]?secret|fixture|rzp_test_mock)/i;
const present = value => typeof value === 'string' && value.trim().length > 0;
const secureUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' && !['localhost', '127.0.0.1', '0.0.0.0'].includes(url.hostname); } catch { return false; } };
const deployedHttpsUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' && !['localhost', '127.0.0.1', '0.0.0.0'].includes(url.hostname); } catch { return false; } };
const strong = (value, minimum = 32) => present(value) && value.length >= minimum && !placeholder.test(value);

export const isExactHttpsOrigin = value => {
  if (typeof value !== 'string' || value !== value.trim() || value.includes('*')) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (!url.hostname || ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(url.hostname)) return false;
    if (url.username || url.password) return false;
    if (url.pathname !== '/' || url.search || url.hash) return false;
    return url.origin === value;
  } catch {
    return false;
  }
};

export const parseCorsAllowedOrigins = value => {
  if (typeof value !== 'string' || value.trim() === '') return [];
  const parts = value.split(',').map(origin => origin.trim());
  if (parts.some(origin => !origin)) return [];
  return Array.from(new Set(parts));
};

export function validateProductionEnvironment(env) {
  const errors = [];
  const rawAppEnv = present(env.APP_ENV) ? String(env.APP_ENV).trim().toLowerCase() : 'production';
  if (!['production', 'staging'].includes(rawAppEnv)) {
    errors.push('APP_ENV must be either production or staging');
  }
  const isStaging = rawAppEnv === 'staging';

  const requireValue = key => { if (!present(env[key])) errors.push(`${key} is required`); };
  for (const key of ['PORT','MONGODB_URI','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','CORS_ALLOWED_ORIGINS','LOG_LEVEL','TRUST_PROXY']) requireValue(key);
  const frontend = env.FRONTEND_URL || env.CUSTOMER_APP_URL;
  if (!secureUrl(frontend)) errors.push('FRONTEND_URL/CUSTOMER_APP_URL must be a non-local HTTPS URL');
  if (present(env.BACKEND_URL) && !deployedHttpsUrl(env.BACKEND_URL)) errors.push('BACKEND_URL must be a non-local HTTPS URL');
  if (present(env.PAYMENT_CALLBACK_URL) && !deployedHttpsUrl(env.PAYMENT_CALLBACK_URL)) errors.push('PAYMENT_CALLBACK_URL must be a non-local HTTPS URL');
  if (!strong(env.JWT_ACCESS_SECRET)) errors.push('JWT_ACCESS_SECRET must be at least 32 characters and not a placeholder');
  if (!strong(env.JWT_REFRESH_SECRET)) errors.push('JWT_REFRESH_SECRET must be at least 32 characters and not a placeholder');
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) errors.push('JWT access and refresh secrets must differ');
  if (!/^(1|true)$/i.test(String(env.TRUST_PROXY || ''))) errors.push('TRUST_PROXY must explicitly enable one trusted proxy hop');
  const origins = parseCorsAllowedOrigins(env.CORS_ALLOWED_ORIGINS);
  if (!origins.length || origins.some(origin => !isExactHttpsOrigin(origin))) errors.push('CORS_ALLOWED_ORIGINS must contain exact non-local HTTPS origins separated by commas');
  if (env.PAYMENT_ENABLED !== 'false') {
    const expectedMode = isStaging ? 'test' : 'live';
    const expectedPrefix = isStaging ? 'rzp_test_' : 'rzp_live_';
    if (env.PAYMENT_PROVIDER_MODE !== expectedMode) {
      errors.push(
        isStaging
          ? 'Staging payment provider must use test mode'
          : 'Production payment provider must use live mode'
      );
    }
    for (const key of ['RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','RAZORPAY_WEBHOOK_SECRET']) {
      if (!strong(env[key], key === 'RAZORPAY_KEY_ID' ? 12 : 24)) errors.push(`${key} is missing, weak, or a placeholder`);
    }
    if (present(env.RAZORPAY_KEY_ID) && !env.RAZORPAY_KEY_ID.startsWith(expectedPrefix)) {
      errors.push(
        isStaging
          ? 'RAZORPAY_KEY_ID must be a test-mode key (rzp_test_...) in staging'
          : 'RAZORPAY_KEY_ID must be a live-mode key in production'
      );
    }
  }
  const payoutKey = env.PAYOUT_DATA_ENCRYPTION_KEY;
  if (!present(payoutKey)) {
    errors.push('PAYOUT_DATA_ENCRYPTION_KEY is required');
  } else if (!/^[0-9a-fA-F]{64}$/.test(payoutKey) && (String(payoutKey).length !== 32 || Buffer.byteLength(String(payoutKey), 'utf8') !== 32)) {
    errors.push('PAYOUT_DATA_ENCRYPTION_KEY must be 32 bytes (64 hex characters or 32 ASCII characters)');
  }
  if (env.PAYOUT_ENABLED === 'true') {
    const forbiddenPayoutModes = isStaging ? ['mock'] : ['mock', 'test'];
    if (forbiddenPayoutModes.includes(env.PAYOUT_PROVIDER_MODE)) {
      errors.push(
        isStaging
          ? 'Staging payout provider cannot use mock mode'
          : 'Production payout provider cannot use mock/test mode'
      );
    }
    for (const key of ['RAZORPAYX_KEY_ID','RAZORPAYX_KEY_SECRET','RAZORPAYX_ACCOUNT_NUMBER','RAZORPAYX_WEBHOOK_SECRET','PAYOUT_DATA_ENCRYPTION_KEY']) if (!strong(env[key], key === 'PAYOUT_DATA_ENCRYPTION_KEY' ? 32 : 8)) errors.push(`${key} is required for enabled payouts`);
  }
  if (env.GOOGLE_OAUTH_ENABLED === 'true') { for (const key of ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET']) if (!strong(env[key],12)) errors.push(`${key} is required for Google OAuth`); if (!deployedHttpsUrl(env.GOOGLE_REDIRECT_URI)) errors.push('GOOGLE_REDIRECT_URI must be non-local HTTPS'); }
  if (env.APPLE_OAUTH_ENABLED === 'true') { for (const key of ['APPLE_CLIENT_ID','APPLE_TEAM_ID','APPLE_KEY_ID','APPLE_PRIVATE_KEY']) if (!present(env[key]) || placeholder.test(env[key])) errors.push(`${key} is required for Apple OAuth`); if (!deployedHttpsUrl(env.APPLE_REDIRECT_URI)) errors.push('APPLE_REDIRECT_URI must be non-local HTTPS'); }
  if (env.STORAGE_ENABLED === 'true') for (const key of ['STORAGE_PROVIDER','PRIVATE_STORAGE_BUCKET','SIGNED_URL_SECRET']) if (!strong(env[key],key === 'STORAGE_PROVIDER' ? 2 : 16)) errors.push(`${key} is required for enabled storage`);
  if (env.EMAIL_ENABLED === 'true') for (const key of ['EMAIL_PROVIDER','EMAIL_API_KEY','EMAIL_FROM']) if (!present(env[key]) || placeholder.test(env[key])) errors.push(`${key} is required for enabled email`);
  if (errors.length) { const error = new Error(`Production configuration invalid: ${errors.join('; ')}`); error.code='PRODUCTION_CONFIG_INVALID'; error.details=errors; throw error; }
  return {valid:true,errors:[],environment:rawAppEnv};
}
export default validateProductionEnvironment;
