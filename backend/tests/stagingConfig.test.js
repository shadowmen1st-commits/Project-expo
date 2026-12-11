import assert from 'node:assert/strict';
import test from 'node:test';
import { validateProductionEnvironment } from '../src/config/productionConfigValidator.js';

const validProdEnv = {
  NODE_ENV: 'production',
  APP_ENV: 'production',
  PORT: '5001',
  MONGODB_URI: 'mongodb+srv://cluster.invalid/app',
  FRONTEND_URL: 'https://app.marketplace.invalid',
  CUSTOMER_APP_URL: 'https://app.marketplace.invalid',
  CORS_ALLOWED_ORIGINS: 'https://app.marketplace.invalid,https://admin.marketplace.invalid',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  JWT_REFRESH_SECRET: 'b'.repeat(48),
  LOG_LEVEL: 'info',
  TRUST_PROXY: '1',
  PAYMENT_ENABLED: 'true',
  PAYMENT_PROVIDER_MODE: 'live',
  RAZORPAY_KEY_ID: 'rzp_live_1234567890ab',
  RAZORPAY_KEY_SECRET: 'c'.repeat(32),
  RAZORPAY_WEBHOOK_SECRET: 'd'.repeat(32),
  PAYOUT_DATA_ENCRYPTION_KEY: 'e'.repeat(64),
  PAYOUT_DATA_ENCRYPTION_KEY_VERSION: 'v1',
  BACKEND_URL: 'https://api.marketplace.invalid',
  PAYMENT_CALLBACK_URL: 'https://api.marketplace.invalid/api/v1/payments/verify',
  PAYOUT_ENABLED: 'false',
  GOOGLE_OAUTH_ENABLED: 'false',
  APPLE_OAUTH_ENABLED: 'false',
  STORAGE_ENABLED: 'false',
  EMAIL_ENABLED: 'false',
};

const validStagingEnv = {
  ...validProdEnv,
  APP_ENV: 'staging',
  PAYMENT_PROVIDER_MODE: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_1234567890ab',
  BACKEND_URL: 'https://project-expo-md7o.onrender.com',
  PAYMENT_CALLBACK_URL: 'https://project-expo-md7o.onrender.com/api/v1/payments/verify',
};

test('staging + Razorpay test keys passes validation under production runtime', () => {
  const result = validateProductionEnvironment(validStagingEnv);
  assert.equal(result.valid, true);
  assert.equal(result.environment, 'staging');
});

test('production + Razorpay test keys fails validation', () => {
  assert.throws(
    () =>
      validateProductionEnvironment({
        ...validProdEnv,
        PAYMENT_PROVIDER_MODE: 'test',
        RAZORPAY_KEY_ID: 'rzp_test_1234567890ab',
      }),
    (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
  );
  assert.throws(
    () =>
      validateProductionEnvironment({
        ...validProdEnv,
        PAYMENT_PROVIDER_MODE: 'live',
        RAZORPAY_KEY_ID: 'rzp_test_1234567890ab',
      }),
    (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
  );
});

test('production + Razorpay live keys passes validation when secrets are valid', () => {
  const result = validateProductionEnvironment(validProdEnv);
  assert.equal(result.valid, true);
  assert.equal(result.environment, 'production');
});

test('exact HTTPS CORS origins pass and malformed variants fail', () => {
  assert.equal(validateProductionEnvironment({
    ...validProdEnv,
    CORS_ALLOWED_ORIGINS: 'https://app.marketplace.invalid,https://admin.marketplace.invalid',
  }).valid, true);

  for (const cors of [
    '',
    'http://app.marketplace.invalid',
    'https://localhost:5173',
    '*',
    'https://app.marketplace.invalid/admin',
    'https://app.marketplace.invalid/',
    'not-a-url',
  ]) {
    assert.throws(
      () => validateProductionEnvironment({ ...validProdEnv, CORS_ALLOWED_ORIGINS: cors }),
      (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
    );
  }
});

test('missing or weak RAZORPAY_WEBHOOK_SECRET fails in both production and staging', () => {
  for (const base of [validProdEnv, validStagingEnv]) {
    for (const badSecret of ['', 'short', 'your_webhook_secret', 'test_secret_12345678901234567890']) {
      assert.throws(
        () => validateProductionEnvironment({ ...base, RAZORPAY_WEBHOOK_SECRET: badSecret }),
        (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
      );
    }
  }
});

test('staging rejects mock keys, unrecognized APP_ENV, and localhost callback URLs', () => {
  assert.throws(
    () => validateProductionEnvironment({ ...validStagingEnv, RAZORPAY_KEY_ID: 'rzp_test_mock_123456' }),
    (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
  );
  assert.throws(
    () => validateProductionEnvironment({ ...validStagingEnv, APP_ENV: 'development' }),
    (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
  );
  assert.throws(
    () =>
      validateProductionEnvironment({
        ...validStagingEnv,
        PAYMENT_CALLBACK_URL: 'http://localhost:5001/api/v1/payments/verify',
      }),
    (err) => err.code === 'PRODUCTION_CONFIG_INVALID'
  );
});
