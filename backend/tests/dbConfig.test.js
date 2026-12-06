process.env.NODE_ENV = 'test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDatabaseConnectionConfig } from '../src/config/db.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    failures.push(`${name}: ${err.message}`);
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

await test('development mode permits credential-free loopback shadowmen_dev', () => {
  const result = resolveDatabaseConnectionConfig({
    nodeEnv: 'development',
    mongoUri: 'mongodb://127.0.0.1:27017/shadowmen_dev',
    dbName: 'shadowmen_dev',
  });
  assert.equal(result.uri, 'mongodb://127.0.0.1:27017/shadowmen_dev');
  assert.equal(result.options.dbName, 'shadowmen_dev');
});

await test('development mode rejects Atlas URI with credentials', () => {
  assert.throws(
    () =>
      resolveDatabaseConnectionConfig({
        nodeEnv: 'development',
        mongoUri: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal',
        dbName: 'hyperlocal',
      }),
    /Development mode only permits the credential-free loopback shadowmen_dev database\./
  );
});

await test('development mode rejects non-shadowmen_dev loopback database', () => {
  assert.throws(
    () =>
      resolveDatabaseConnectionConfig({
        nodeEnv: 'development',
        mongoUri: 'mongodb://127.0.0.1:27017/other_db',
        dbName: 'other_db',
      }),
    /Development mode only permits the credential-free loopback shadowmen_dev database\./
  );
});

await test('production mode permits Atlas URI without forcing test dbName', () => {
  const atlasUri = 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal';
  const result = resolveDatabaseConnectionConfig({
    nodeEnv: 'production',
    mongoUri: atlasUri,
    dbName: '',
  });
  assert.equal(result.uri, atlasUri);
  assert.equal(result.options.dbName, undefined);
});

await test('production mode respects explicit DB_NAME when provided', () => {
  const atlasUri = 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal';
  const result = resolveDatabaseConnectionConfig({
    nodeEnv: 'production',
    mongoUri: atlasUri,
    dbName: 'hyperlocal',
  });
  assert.equal(result.options.dbName, 'hyperlocal');
});

await test('production mode throws clear error when MONGODB_URI is missing', () => {
  assert.throws(
    () =>
      resolveDatabaseConnectionConfig({
        nodeEnv: 'production',
        mongoUri: '',
        dbName: 'hyperlocal',
      }),
    /MongoDB URI is required when running in production mode/
  );
});

await test('Render runtime defaults unset NODE_ENV to production', async () => {
  const env = {
    ...process.env,
    RENDER: 'true',
    PORT: '5001',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal',
    CUSTOMER_APP_URL: 'https://shadowmen.in',
    WEB_ADMIN_URL: 'https://admin.shadowmen.in',
    FRONTEND_URL: 'https://shadowmen.in',
    CORS_ALLOWED_ORIGINS: 'https://shadowmen.in,https://admin.shadowmen.in',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    LOG_LEVEL: 'info',
    TRUST_PROXY: '1',
    PAYMENT_PROVIDER_MODE: 'live',
    PAYMENT_ENABLED: 'true',
    RAZORPAY_WEBHOOK_SECRET: 'd'.repeat(32),
    GOOGLE_OAUTH_ENABLED: 'false',
  };
  delete env.NODE_ENV;

  const { stdout } = await execFileAsync(
    process.execPath,
    ['-e', "import('./src/config/env.js').then(m => console.log(m.default.NODE_ENV))"],
    { cwd: backendRoot, env }
  );
  assert.equal(stdout.trim(), 'production');
});

await test('Render runtime overrides accidental NODE_ENV=development to production', async () => {
  const env = {
    ...process.env,
    RENDER: 'true',
    NODE_ENV: 'development',
    PORT: '5001',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal',
    CUSTOMER_APP_URL: 'https://shadowmen.in',
    WEB_ADMIN_URL: 'https://admin.shadowmen.in',
    FRONTEND_URL: 'https://shadowmen.in',
    CORS_ALLOWED_ORIGINS: 'https://shadowmen.in,https://admin.shadowmen.in',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    LOG_LEVEL: 'info',
    TRUST_PROXY: '1',
    PAYMENT_PROVIDER_MODE: 'live',
    PAYMENT_ENABLED: 'true',
    RAZORPAY_WEBHOOK_SECRET: 'd'.repeat(32),
    GOOGLE_OAUTH_ENABLED: 'false',
  };

  const { stdout } = await execFileAsync(
    process.execPath,
    ['-e', "import('./src/config/env.js').then(m => console.log(m.default.NODE_ENV))"],
    { cwd: backendRoot, env }
  );
  assert.equal(stdout.trim(), 'production');
});

await test('resolveDatabaseConnectionConfig selects Atlas URI on Render even if nodeEnv=development', () => {
  const atlasUri = 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hyperlocal';
  const result = resolveDatabaseConnectionConfig({
    nodeEnv: 'development',
    mongoUri: atlasUri,
    dbName: 'hyperlocal',
    isRenderRuntime: true,
  });
  assert.equal(result.uri, atlasUri);
  assert.equal(result.options.dbName, 'hyperlocal');
});

await test('Render runtime rejects missing MONGODB_URI with clear validation error', async () => {
  const env = {
    ...process.env,
    RENDER: 'true',
    PORT: '5001',
    CUSTOMER_APP_URL: 'https://shadowmen.in',
    WEB_ADMIN_URL: 'https://admin.shadowmen.in',
    FRONTEND_URL: 'https://shadowmen.in',
    CORS_ALLOWED_ORIGINS: 'https://shadowmen.in',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    LOG_LEVEL: 'info',
    TRUST_PROXY: '1',
    PAYMENT_PROVIDER_MODE: 'live',
    GOOGLE_OAUTH_ENABLED: 'false',
  };
  delete env.NODE_ENV;
  delete env.MONGODB_URI;

  await assert.rejects(
    () =>
      execFileAsync(
        process.execPath,
        ['-e', "import('./src/config/env.js')"],
        { cwd: backendRoot, env }
      ),
    (err) => /MONGODB_URI is required/.test(err.stderr || err.message)
  );
});

console.log(`DB_CONFIG_TESTS_EXECUTED=${passed + failed} DB_CONFIG_TESTS_PASSED=${passed} DB_CONFIG_TESTS_FAILED=${failed}`);
if (failed > 0) {
  console.error('FAILURES:', failures);
  process.exitCode = 1;
}
