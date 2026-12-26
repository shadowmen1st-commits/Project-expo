process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import request from 'supertest';
import {
    startReplicaSetTestEnvironment,
    stopTestEnvironment,
    createTestApp,
} from './helpers/testEnvironment.js';
import { createCustomer, createApprovedWorker } from './helpers/testFixtures.js';

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    let passed = 0;

    async function runTest(name, fn) {
        await fn();
        passed += 1;
        console.log(`PASS ${name}`);
    }

    try {
        const customer = await createCustomer();
        const worker = await createApprovedWorker();

        for (const origin of ['http://localhost:8081', 'http://127.0.0.1:8081']) {
            for (const path of ['/health', '/api/health', '/api/v1/health']) {
                await runTest(`GET ${path} allows ${origin} with ACAO & credentials`, async () => {
                    const res = await request(app).get(path).set('Origin', origin);
                    assert.equal(res.status, 200);
                    assert.equal(res.headers['access-control-allow-origin'], origin);
                    assert.equal(res.headers['access-control-allow-credentials'], 'true');
                });
            }

            await runTest(`OPTIONS /api/v1/auth/oauth/google/start preflight succeeds for ${origin}`, async () => {
                const res = await request(app)
                    .options('/api/v1/auth/oauth/google/start')
                    .set('Origin', origin)
                    .set('Access-Control-Request-Method', 'GET')
                    .set('Access-Control-Request-Headers', 'authorization,content-type');
                assert.equal(res.status, 200);
                assert.equal(res.headers['access-control-allow-origin'], origin);
                assert.equal(res.headers['access-control-allow-credentials'], 'true');
            });

            await runTest(`GET /api/v1/auth/oauth/google/start allows ${origin} without auth (CORS intact)`, async () => {
                const res = await request(app)
                    .get('/api/v1/auth/oauth/google/start')
                    .query({ mode: 'LOGIN', role: 'CUSTOMER', redirect: `${origin}/oauth-callback` })
                    .set('Origin', origin);
                assert.notEqual(res.status, 403);
                assert.notEqual(res.status, 401);
                assert.equal(res.headers['access-control-allow-origin'], origin);
                assert.equal(res.headers['access-control-allow-credentials'], 'true');
            });
        }

        await runTest('POST /api/v1/auth/login (CUSTOMER) succeeds with Origin http://localhost:8081', async () => {
            const res = await request(app)
                .post('/api/v1/auth/login')
                .set('Origin', 'http://localhost:8081')
                .send({ email: customer.email, password: customer.plainPassword || 'Password123!', requiredRole: 'CUSTOMER' });
            assert.equal(res.status, 200);
            assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:8081');
            assert.equal(res.headers['access-control-allow-credentials'], 'true');
        });

        await runTest('POST /api/v1/auth/login (WORKER) succeeds with Origin http://localhost:8081', async () => {
            const res = await request(app)
                .post('/api/v1/auth/login')
                .set('Origin', 'http://localhost:8081')
                .send({ email: worker.email, password: worker.plainPassword || 'Password123!', requiredRole: 'WORKER' });
            assert.equal(res.status, 200);
            assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:8081');
            assert.equal(res.headers['access-control-allow-credentials'], 'true');
        });

        await runTest('Unapproved origin https://evil.invalid is rejected with 403', async () => {
            const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.invalid');
            assert.equal(res.status, 403);
        });

        console.log(`CORS_8081_TESTS_EXECUTED=${passed} CORS_8081_TESTS_PASSED=${passed} CORS_8081_TESTS_FAILED=0`);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((err) => {
    console.error('CORS 8081 test suite failed:', err);
    process.exit(1);
});
