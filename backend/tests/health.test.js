process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret';
process.env.CUSTOMER_APP_URL = process.env.CUSTOMER_APP_URL || 'http://test.local';
process.env.WEB_ADMIN_URL = process.env.WEB_ADMIN_URL || 'http://admin.test.local';

import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import mongoose from 'mongoose';

const { createApp } = await import('../src/app.js');

const app = createApp();
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`PASS ${name}`);
    } catch (error) {
        failed++;
        console.error(`FAIL ${name}: ${error.message}`);
    }
}

await runTest('GET /health works without MongoDB connection and returns HTTP 200', async () => {
    assert.notEqual(mongoose.connection.readyState, 1, 'Expected MongoDB to be disconnected');
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.service, 'SHADOWMEN API');
    assert.equal(typeof res.body.timestamp, 'string');
    assert.ok(!Number.isNaN(Date.parse(res.body.timestamp)), 'timestamp must be valid ISO string');
    assert.deepEqual(Object.keys(res.body).sort(), ['service', 'status', 'timestamp']);
});

await runTest('HEAD /health returns HTTP 200 with empty response body', async () => {
    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = server.address();
        const { statusCode, rawBody } = await new Promise((resolve, reject) => {
            const req = http.request({
                hostname: '127.0.0.1',
                port,
                path: '/health',
                method: 'HEAD',
            }, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => resolve({
                    statusCode: res.statusCode,
                    rawBody: Buffer.concat(chunks).toString('utf8'),
                }));
            });
            req.on('error', reject);
            req.end();
        });
        assert.equal(statusCode, 200);
        assert.equal(rawBody, '');
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

await runTest('GET /api/health and /api/v1/health remain compatible', async () => {
    for (const path of ['/api/health', '/api/v1/health']) {
        const res = await request(app).get(path);
        assert.equal(res.status, 200);
        assert.equal(res.body.status, 'ok');
        assert.equal(res.body.service, 'SHADOWMEN API');
    }
});

console.log(`HEALTH_TESTS_EXECUTED=${passed + failed} HEALTH_TESTS_PASSED=${passed} HEALTH_TESTS_FAILED=${failed}`);
if (failed > 0) {
    process.exitCode = 1;
}
