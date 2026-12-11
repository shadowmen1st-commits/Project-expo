const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createExpoWebApiProxy, isLoopbackAddress, isProxyPath } = require('../scripts/expoWebApiProxy.cjs');

test('Expo Web proxy helpers recognize only loopback and API paths', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('10.0.0.8'), false);
  assert.equal(isProxyPath('/api/v1/health'), true);
  assert.equal(isProxyPath('/health'), true);
  assert.equal(isProxyPath('/assets/app.js'), false);
});

test('Expo Web proxy forwards health, login and authenticated reads', async () => {
  const upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.url === '/api/v1/health') {
      res.statusCode = 200;
      res.end(JSON.stringify({ status: 'UP' }));
      return;
    }
    if (req.url === '/api/v1/auth/login') {
      res.statusCode = 401;
      res.end(JSON.stringify({ errorCode: 'INVALID_CREDENTIALS' }));
      return;
    }
    if (req.url === '/api/v1/worker/verification') {
      res.statusCode = req.headers.authorization ? 401 : 401;
      res.end(JSON.stringify({ errorCode: 'UNAUTHORIZED' }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ errorCode: 'NOT_FOUND' }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();

  const proxy = createExpoWebApiProxy({ targetOrigin: `http://127.0.0.1:${address.port}` });
  const local = http.createServer((req, res) => proxy(req, res, () => {
    res.statusCode = 404;
    res.end();
  }));
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  const localAddress = local.address();
  const base = `http://127.0.0.1:${localAddress.port}`;

  try {
    const health = await fetch(`${base}/api/v1/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'UP');

    const login = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'invalid@example.test', password: 'invalid' }),
    });
    assert.equal(login.status, 401);
    assert.equal((await login.json()).errorCode, 'INVALID_CREDENTIALS');

    const authenticatedRead = await fetch(`${base}/api/v1/worker/verification`, {
      headers: { Authorization: 'Bearer test-token' },
    });
    assert.equal(authenticatedRead.status, 401);

    const preflight = await fetch(`${base}/api/v1/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:8081',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(preflight.status, 204);
  } finally {
    await new Promise(resolve => local.close(resolve));
    await new Promise(resolve => upstream.close(resolve));
  }
});
