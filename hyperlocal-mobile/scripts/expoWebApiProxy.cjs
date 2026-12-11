const http = require('http');
const https = require('https');

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopbackAddress(address) {
  return LOOPBACK_ADDRESSES.has(address);
}

function isProxyPath(pathname) {
  return pathname === '/health'
    || pathname === '/api'
    || pathname === '/api/'
    || pathname.startsWith('/api/')
    || pathname === '/ready'
    || pathname === '/api/ready';
}

function createExpoWebApiProxy({
  targetOrigin = process.env.EXPO_PROXY_TARGET || 'https://project-expo-md7o.onrender.com',
} = {}) {
  let target;
  try {
    target = new URL(targetOrigin);
  } catch {
    throw new Error('EXPO_PROXY_TARGET must be an absolute HTTP(S) origin.');
  }
  if (!['http:', 'https:'].includes(target.protocol) || target.pathname !== '/' || target.search || target.hash) {
    throw new Error('EXPO_PROXY_TARGET must be an origin without a path or query.');
  }

  const transport = target.protocol === 'https:' ? https : http;

  return function expoWebApiProxy(req, res, next) {
    const remoteAddress = req.socket && req.socket.remoteAddress;
    if (!isLoopbackAddress(remoteAddress)) return next();

    const requestUrl = new URL(req.url || '/', 'http://localhost');
    if (!isProxyPath(requestUrl.pathname)) return next();

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Accept,Origin,X-Requested-With,Idempotency-Key,X-Request-Id');
      res.setHeader('Access-Control-Max-Age', '600');
      res.end();
      return;
    }

    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const headers = { ...req.headers };
      delete headers.host;
      delete headers.origin;
      delete headers.referer;
      headers.host = target.host;
      headers['x-forwarded-host'] = req.headers.host || target.host;
      headers['x-forwarded-proto'] = 'https';

      const upstream = transport.request({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        method: req.method,
        path: `${requestUrl.pathname}${requestUrl.search}`,
        headers,
      }, upstreamResponse => {
        res.statusCode = upstreamResponse.statusCode || 502;
        for (const [name, value] of Object.entries(upstreamResponse.headers)) {
          if (!['content-length', 'transfer-encoding', 'connection'].includes(name) && value !== undefined) {
            res.setHeader(name, value);
          }
        }
        upstreamResponse.pipe(res);
      });

      upstream.setTimeout(25000, () => upstream.destroy(new Error('Expo Web API proxy timed out')));
      upstream.on('error', error => {
        if (res.headersSent) return res.end();
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ statusCode: 502, errorCode: 'EXPO_WEB_PROXY_ERROR', message: 'Local Expo Web API proxy could not reach the backend.' }));
      });
      if (body.length) upstream.write(body);
      upstream.end();
    });
  };
}

module.exports = {
  createExpoWebApiProxy,
  isLoopbackAddress,
  isProxyPath,
};
