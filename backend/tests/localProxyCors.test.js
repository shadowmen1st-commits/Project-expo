import assert from 'node:assert/strict';
import request from 'supertest';
import express from 'express';
import cors from 'cors';
import browserOriginGuard, { isTrustedLocalDevProxy } from '../src/middleware/browserOriginGuard.js';

const TOKEN = 'a'.repeat(64);
process.env.LOCAL_DEV_PROXY_TOKEN = TOKEN;
process.env.NODE_ENV = 'production';

const ALLOWED_ORIGINS = ['https://project-expo-bonon.vercel.app'];

const buildTestApp = () => {
    const app = express();
    app.use(cors((req, callback) => {
        const origin = req.headers.origin;
        if (!origin || ALLOWED_ORIGINS.includes(origin) || isTrustedLocalDevProxy(req, origin)) {
            callback(null, {
                origin: true,
                credentials: true,
                methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
                allowedHeaders: ['Content-Type', 'Authorization', 'X-Local-Dev-Proxy-Token'],
                optionsSuccessStatus: 200,
            });
        } else {
            const err = new Error('CORS origin not allowed');
            err.statusCode = 403;
            err.errorCode = 'CORS_ORIGIN_REJECTED';
            callback(err);
        }
    }));
    app.get('/api/v1/health', (_req, res) => res.status(200).json({ status: 'UP' }));
    app.use(browserOriginGuard(ALLOWED_ORIGINS));
    app.post('/api/v1/auth/login', (_req, res) => res.status(200).json({ ok: true }));
    app.use((err, _req, res, _next) => {
        res.status(err.statusCode || 500).json({ errorCode: err.errorCode || 'ERROR', message: err.message });
    });
    return app;
};

const app = buildTestApp();
let passed = 0;
let failed = 0;

const test = async (name, fn) => {
    try {
        await fn();
        console.log(`PASS ${name}`);
        passed += 1;
    } catch (err) {
        console.error(`FAIL ${name}: ${err.message}`);
        failed += 1;
    }
};

await test('1. Valid local proxy token + http://localhost:3000 -> allowed', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'http://localhost:3000')
        .set('X-Local-Dev-Proxy-Token', TOKEN);
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:3000');
});

await test('2. Missing token + http://localhost:3000 -> rejected (403)', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'http://localhost:3000');
    assert.equal(res.status, 403);
    assert.equal(res.body.errorCode, 'CORS_ORIGIN_REJECTED');
});

await test('3. Invalid token + http://localhost:3000 -> rejected (403)', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'http://localhost:3000')
        .set('X-Local-Dev-Proxy-Token', 'b'.repeat(64));
    assert.equal(res.status, 403);
    assert.equal(res.body.errorCode, 'CORS_ORIGIN_REJECTED');
});

await test('4. Valid token + arbitrary external origin -> rejected (403)', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'https://evil.example.com')
        .set('X-Local-Dev-Proxy-Token', TOKEN);
    assert.equal(res.status, 403);
    assert.equal(res.body.errorCode, 'CORS_ORIGIN_REJECTED');
});

await test('5. Production approved HTTPS origin -> allowed', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'https://project-expo-bonon.vercel.app');
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'https://project-expo-bonon.vercel.app');
});

await test('6. Production unapproved origin -> rejected (403)', async () => {
    const res = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'https://unapproved.example.com');
    assert.equal(res.status, 403);
});

await test('7. OPTIONS preflight with valid token + localhost -> 200', async () => {
    const res = await request(app)
        .options('/api/v1/auth/login')
        .set('Origin', 'http://localhost:3000')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'Content-Type, Authorization')
        .set('X-Local-Dev-Proxy-Token', TOKEN);
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:3000');
});

console.log(`\nLOCAL_PROXY_CORS_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
if (failed > 0) process.exit(1);
