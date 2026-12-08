process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createServiceCategory, createApprovedWorker } from './helpers/testFixtures.js';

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

async function main() {
  const root = path.resolve(process.cwd(), '..');
  const apiTs = await readFile(path.join(root, 'hyperlocal-mobile/src/config/api.ts'), 'utf8');
  const mobileEnv = await readFile(path.join(root, 'hyperlocal-mobile/.env'), 'utf8');
  const profileTsx = await readFile(path.join(root, 'hyperlocal-mobile/src/app/(worker)/profile.tsx'), 'utf8');

  await test('mobile .env and api.ts target deployed Render API URL', () => {
    assert.ok(mobileEnv.includes('EXPO_PUBLIC_API_URL=https://project-expo-md7o.onrender.com/api/v1'));
    assert.ok(apiTs.includes("https://project-expo-md7o.onrender.com/api/v1"));
    assert.ok(apiTs.includes("config.url.replace(/^\\/v1\\//, '/')"));
  });

  await test('mobile profile.tsx avoids Cache-Control/Pragma headers and web multipart Content-Type override', () => {
    assert.equal(profileTsx.includes("'Cache-Control': 'no-cache'"), false);
    assert.equal(profileTsx.includes("Pragma: 'no-cache'"), false);
    assert.ok(apiTs.includes("config.data instanceof FormData"));
    assert.ok(apiTs.includes("delete config.headers['Content-Type']"));
    assert.ok(apiTs.includes("[API_HTTP_ERROR]"));
    assert.ok(apiTs.includes("HTTP 404"));
    assert.ok(profileTsx.includes("postError?.response?.status === 404"));
    assert.ok(profileTsx.includes("api.put(`/worker/verification/documents/${document.id}`"));
  });

  await startReplicaSetTestEnvironment();
  const app = await createTestApp();
  try {
    const category = await createServiceCategory();
    const worker = await createApprovedWorker({ category });
    const agent = request.agent(app);
    const loginRes = await agent.post('/api/v1/auth/login').send({
      email: worker.email,
      password: 'Password123!',
      requiredRole: 'WORKER',
    });
    assert.equal(loginRes.status, 200);
    const token = loginRes.body.accessToken;
    assert.ok(token);

    await test('CORS preflight accepts localhost web preview and Cache-Control/Pragma headers', async () => {
      const res = await request(app)
        .options('/api/v1/worker/verification')
        .set('Origin', 'http://localhost:8081')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'authorization,cache-control,pragma');
      assert.ok([200, 204].includes(res.status));
      const allowed = String(res.headers['access-control-allow-headers'] || '').toLowerCase();
      assert.ok(allowed.includes('authorization'));
      assert.ok(allowed.includes('cache-control'));
      assert.ok(allowed.includes('pragma'));
    });

    await test('worker profile loads with Bearer token and cache-busting query param', async () => {
      const res = await request(app)
        .get(`/api/v1/worker/verification?_t=${Date.now()}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.ok(res.body.data.profile);
      assert.ok(Array.isArray(res.body.data.uploadedDocuments));
    });

    await test('worker personal details save and persist on reload', async () => {
      const saveRes = await request(app)
        .put('/api/v1/worker/verification/profile')
        .set('Authorization', `Bearer ${token}`)
        .send({
          fullName: 'Verified Worker Name',
          phone: '9876543210',
          dateOfBirth: '1995-04-12',
          address: '42 MG Road',
          city: 'New Delhi',
          state: 'Delhi',
          postalCode: '110001',
        });
      assert.equal(saveRes.status, 200);

      const reloadRes = await request(app)
        .get(`/api/v1/worker/verification?_t=${Date.now()}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(reloadRes.status, 200);
      assert.equal(reloadRes.body.data.profile.fullName, 'Verified Worker Name');
      assert.equal(reloadRes.body.data.profile.city, 'New Delhi');
      assert.equal(reloadRes.body.data.profile.postalCode, '110001');
    });

    await test('worker profile photo upload succeeds and persists on reload', async () => {
      const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const uploadRes = await request(app)
        .post('/api/v1/worker/verification/profile-photo')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', pngBuffer, 'avatar.png');
      assert.equal(uploadRes.status, 200);
      assert.ok(uploadRes.body.photoUrl);

      const reloadRes = await request(app)
        .get(`/api/v1/worker/verification?_t=${Date.now()}`)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(reloadRes.status, 200);
      assert.ok(reloadRes.body.data.profile.profilePhotoId);
      assert.ok(uploadRes.body.photoUrl.includes(reloadRes.body.data.profile.profilePhotoId));
    });
  } finally {
    await stopTestEnvironment();
  }

  console.log(`WORKER_PROFILE_API_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
  if (failed > 0) {
    console.error('FAILURES:', failures);
    process.exitCode = 1;
  }
}

main();
