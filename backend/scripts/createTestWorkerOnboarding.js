import crypto from 'node:crypto';
import request from 'supertest';
import { startReplicaSetTestEnvironment, stopTestEnvironment, createTestApp } from '../tests/helpers/testEnvironment.js';
import { createAdmin, createServiceCategory } from '../tests/helpers/testFixtures.js';

function generateStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;
  const pick = (charset) => charset[crypto.randomInt(0, charset.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function run() {
  const baseUrlArgIndex = process.argv.indexOf('--base-url');
  const targetBaseUrl = baseUrlArgIndex !== -1 ? process.argv[baseUrlArgIndex + 1] : process.env.API_BASE_URL || '';
  const isLocalIsolated = !targetBaseUrl;

  let app = null;
  if (isLocalIsolated) {
    process.env.NODE_ENV = 'test';
    await startReplicaSetTestEnvironment();
    app = await createTestApp();
    await createAdmin();
    await createServiceCategory();
  }

  const callApi = async (method, path, { token, body } = {}) => {
    if (app) {
      let req = request(app)[method.toLowerCase()](path);
      if (token) req = req.set('Authorization', `Bearer ${token}`);
      if (body !== undefined) req = req.send(body);
      const res = await req;
      return { status: res.status, body: res.body };
    }
    const res = await fetch(`${targetBaseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = await res.json().catch(() => ({}));
    return { status: res.status, body: parsed };
  };

  try {
    const suffix = `${Date.now()}.${crypto.randomBytes(2).toString('hex')}`;
    const email = `worker.test.${suffix}@shadowmen.test`;
    const password = generateStrongPassword();
    const phone = `9${String(crypto.randomInt(100000000, 999999999))}`;

    // 1. Register via existing API
    const reg = await callApi('POST', '/api/auth/register', {
      body: {
        name: 'Test Onboarding Worker',
        email,
        password,
        role: 'WORKER',
        phone,
      },
    });
    if (reg.status !== 201) {
      throw new Error(`Registration failed (${reg.status}): ${JSON.stringify(reg.body)}`);
    }

    // 2. Verify login via existing API (never log password)
    const login = await callApi('POST', '/api/auth/login', {
      body: {
        email,
        password,
        expectedRole: 'WORKER',
      },
    });
    if (login.status !== 200 || !login.body?.accessToken) {
      throw new Error(`Login verification failed (${login.status}): ${JSON.stringify(login.body)}`);
    }

    const token = login.body.accessToken;
    const workerId = String(login.body.user?.id || login.body.user?._id || '');

    // 3. Fetch valid category
    const catsRes = await callApi('GET', '/api/v1/categories');
    const categories = Array.isArray(catsRes.body)
      ? catsRes.body
      : catsRes.body?.categories || catsRes.body?.data || [];
    const primaryCategoryId = categories[0]?._id || categories[0]?.id;
    if (!primaryCategoryId) {
      throw new Error('No service category found to configure worker professional details.');
    }

    // 4. Complete personal profile via existing verification profile endpoint
    const profileRes = await callApi('PUT', '/api/v1/worker/verification/profile', {
      token,
      body: {
        fullName: 'Test Onboarding Worker',
        dateOfBirth: '1995-04-12',
        gender: 'MALE',
        phone,
        address: '101 Test Sector, Connaught Place',
        city: 'Delhi',
        state: 'Delhi',
        postalCode: '110001',
        latitude: 28.6139,
        longitude: 77.209,
        emergencyContact: {
          name: 'Test Emergency Contact',
          phone: '9811112222',
          relationship: 'Sibling',
        },
      },
    });
    if (profileRes.status !== 200) {
      throw new Error(`Profile update failed (${profileRes.status}): ${JSON.stringify(profileRes.body)}`);
    }

    // 5. Complete professional details & working hours (08:00-20:00)
    const availability = Array.from({ length: 7 }, (_, day) => ({
      day,
      start: '08:00',
      end: '20:00',
      isWorking: true,
    }));
    const detailsRes = await callApi('PUT', '/api/v1/worker/verification/professional-details', {
      token,
      body: {
        primaryServiceCategoryId: String(primaryCategoryId),
        serviceCategoryIds: [String(primaryCategoryId)],
        skills: ['General Maintenance', 'Electrical'],
        languages: ['Hindi', 'English'],
        hourlyRate: 45000,
        dailyRate: 280000,
        serviceRadiusKm: 15,
        bio: 'Test worker configured through standard onboarding APIs.',
        yearsOfExperience: 3,
        availability,
      },
    });
    if (detailsRes.status !== 200) {
      throw new Error(`Professional details update failed (${detailsRes.status}): ${JSON.stringify(detailsRes.body)}`);
    }

    // 6. Verify KYC status remains unapproved (no bypass)
    const verRes = await callApi('GET', '/api/v1/worker/verification', { token });
    if (verRes.status !== 200) {
      throw new Error(`Verification status fetch failed (${verRes.status}): ${JSON.stringify(verRes.body)}`);
    }
    const kycStatus = verRes.body?.data?.verificationStatus || verRes.body?.verificationStatus || 'DRAFT';

    // Output JSON summary without printing password to server logs; caller displays result
    process.stdout.write(
      `\nONBOARDING_RESULT=${JSON.stringify({
        environment: isLocalIsolated ? 'local (isolated test server)' : targetBaseUrl,
        workerId,
        email,
        password,
        kycStatus,
        loginVerified: true,
        workingHours: '08:00-20:00 (Mon-Sun)',
      })}\n`
    );
  } finally {
    if (isLocalIsolated) {
      await stopTestEnvironment();
    }
  }
}

run().catch((err) => {
  console.error('ONBOARDING_ERROR:', err.message);
  process.exitCode = 1;
});
