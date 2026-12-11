process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';
process.env.PAYOUT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from './helpers/testEnvironment.js';
import { createServiceCategory, createApprovedWorker } from './helpers/testFixtures.js';
import {
  normalizeVerificationProfileResponse,
  normalizeWalletDetailsResponse,
  normalizeWorkerBookingsResponse,
  normalizeCollectionResponse,
  paiseToRupees,
  formatPaiseAsInr,
  normalizeLedgerHistory,
} from '../../hyperlocal-mobile/src/utils/workerDashboardState.mjs';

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

    await test('worker verification submission succeeds without GPS/location when required docs are persisted', async () => {
      assert.ok(profileTsx.includes('[KYC_SUBMIT_REQUEST]'));
      assert.ok(profileTsx.includes('[KYC_SUBMIT_RESPONSE]'));
      assert.ok(profileTsx.includes('[KYC_SUBMIT_ERROR]'));
      assert.ok(profileTsx.includes('requiresBack && !doc?.hasBack'));
      assert.equal(/Location\.getCurrentPositionAsync|Location\.requestForegroundPermissionsAsync/.test(profileTsx), false);

      const profRes = await request(app)
        .put('/api/v1/worker/verification/professional-details')
        .set('Authorization', `Bearer ${token}`)
        .send({
          primaryServiceCategoryId: category._id.toString(),
          serviceCategoryIds: [category._id.toString()],
          skills: ['Plumbing'],
          languages: ['English'],
          hourlyRate: 35000,
          dailyRate: 280000,
          yearsOfExperience: 3,
          bio: 'Experienced and verified local service technician.',
          serviceRadiusKm: 10,
        });
      assert.equal(profRes.status, 200);

      const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const aadhaarFront = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set('Authorization', `Bearer ${token}`)
        .field('documentType', 'AADHAAR')
        .field('documentNumber', '123412341234')
        .attach('file', pngBuffer, 'aadhaar-front.png');
      assert.equal(aadhaarFront.status, 201);

      const aadhaarBack = await request(app)
        .post(`/api/v1/worker/verification/documents/${aadhaarFront.body.document.id}/sides/back`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', pngBuffer, 'aadhaar-back.png');
      assert.equal(aadhaarBack.status, 200);

      const panFront = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set('Authorization', `Bearer ${token}`)
        .field('documentType', 'PAN')
        .field('documentNumber', 'ABCDE1234F')
        .attach('file', pngBuffer, 'pan.png');
      assert.equal(panFront.status, 201);

      const policeCertificate = await request(app)
        .post('/api/v1/worker/verification/documents')
        .set('Authorization', `Bearer ${token}`)
        .field('documentType', 'POLICE_VERIFICATION')
        .field('documentNumber', 'PV-REF-NO-EXPIRY')
        .field('issueDate', '2026-01-15')
        .attach('file', pngBuffer, 'police-verification.png');
      assert.equal(policeCertificate.status, 201);

      const reloadWithPolice = await request(app)
        .get(`/api/v1/worker/verification?_t=${Date.now()}`)
        .set('Authorization', `Bearer ${token}`);
      const savedPoliceCertificate = reloadWithPolice.body.data.uploadedDocuments.find(
        document => document.id === policeCertificate.body.document.id
      );
      assert.equal(savedPoliceCertificate.documentType, 'POLICE_VERIFICATION');
      assert.equal(savedPoliceCertificate.issueDate, '2026-01-15T00:00:00.000Z');
      assert.equal(savedPoliceCertificate.expiryDate, undefined);

      const submitRes = await request(app)
        .post('/api/v1/worker/verification/submit')
        .set('Authorization', `Bearer ${token}`)
        .send({ declarationAccepted: true, consentAccepted: true });
      assert.equal(submitRes.status, 200);
      assert.equal(submitRes.body.success, true);
      assert.equal(submitRes.body.data.status, 'PENDING_APPROVAL');
    });

    await test('worker dashboard state normalizers unwrap nested profile and safely handle missing/undefined shapes', () => {
      const nestedProfile = { success: true, data: { profile: { verificationStatus: 'APPROVED', averageRating: 4.9 } } };
      assert.deepEqual(normalizeVerificationProfileResponse(nestedProfile), { verificationStatus: 'APPROVED', averageRating: 4.9 });
      assert.equal(normalizeVerificationProfileResponse(undefined), null);
      assert.equal(normalizeVerificationProfileResponse({ success: true, data: {} }), null);

      assert.deepEqual(normalizeWorkerBookingsResponse(undefined), []);
      assert.deepEqual(normalizeWorkerBookingsResponse({ success: true, bookings: [null, { id: 'b1' }] }), [{ id: 'b1' }]);

      assert.equal(normalizeWalletDetailsResponse(undefined), null);
      const directWallet = normalizeWalletDetailsResponse({ success: true, balances: { totalEarned: 500 } });
      assert.equal(directWallet.balances.totalEarned, 500);
      const wrappedWallet = normalizeWalletDetailsResponse({
        success: true,
        data: {
          success: true,
          balances: { available: 135000, pending: 0, reserved: 0, totalEarned: 135000, totalWithdrawn: 0 },
          history: [],
        },
      });
      assert.equal(wrappedWallet.balances.available, 135000);
      assert.equal(paiseToRupees(wrappedWallet.balances.available), 1350);
      assert.equal(formatPaiseAsInr(wrappedWallet.balances.available), '₹1,350.00');
      assert.equal(formatPaiseAsInr(wrappedWallet.balances.pending), '₹0.00');
      assert.deepEqual(normalizeCollectionResponse({ success: true, data: [] }), []);
      assert.deepEqual(normalizeCollectionResponse({ success: true, data: { data: [{ id: 'p1' }] } }), [{ id: 'p1' }]);

      const ledger = normalizeLedgerHistory({
        history: [
          { id: '1', reference: 'TX-1', direction: 'CREDIT', amount: 12550 },
          { id: '1', reference: 'TX-1', direction: 'CREDIT', amount: 12550 },
          { id: '2', reference: 'TX-2', direction: 'DEBIT', amount: 5000 },
        ],
      });
      assert.equal(ledger.length, 2);
      assert.equal(ledger[0].direction, 'CREDIT');
      assert.equal(ledger[1].direction, 'DEBIT');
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
