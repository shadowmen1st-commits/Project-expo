import crypto from 'crypto';

const unsafe = new Set(['POST','PUT','PATCH','DELETE']);
const cookieAuth = req => /(?:^|;\s*)(?:access_token|refreshToken)=/.test(String(req.headers.cookie || ''));
const LOCAL_DEV_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:8081',
  'http://127.0.0.1:8081',
]);

export const isTrustedLocalDevProxy = (req, candidateOrigin) => {
  const configured = String(process.env.LOCAL_DEV_PROXY_TOKEN || '');
  const provided = String(req.headers['x-local-dev-proxy-token'] || '');
  if (!configured || !provided || !LOCAL_DEV_ORIGINS.has(candidateOrigin)) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const isOriginAllowed = (origin, allowedOrigins) => {
  if (!origin) return false;
  if (allowedOrigins.includes(origin)) return true;
  if (process.env.NODE_ENV !== 'production') {
    if (/^https?:\/\/localhost(:\d+)?$/.test(origin) || /^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)) return true;
    if (/^https?:\/\/192\.168\.\d+\.\d+(:\d+)?$/.test(origin) || /^https?:\/\/10\.\d+\.\d+\.\d+(:\d+)?$/.test(origin) || /^https?:\/\/172\.(1[6-9]|2[0-9]|3[0-1])\.\d+\.\d+(:\d+)?$/.test(origin) || /^exp:\/\//.test(origin)) return true;
  }
  return false;
};

export const browserOriginGuard = allowedOrigins => (req,res,next) => {
  if (!unsafe.has(req.method) || !cookieAuth(req) || (process.env.NODE_ENV === 'test' && process.env.CSRF_ENFORCE_IN_TEST !== 'true')) return next();
  
  // Bypass CSRF for native mobile/non-browser clients (like Dalvik/OkHttp) which do not send Origin or Referer
  if (!req.headers.origin && !req.headers.referer) return next();

  const candidate = req.headers.origin || (() => { try { return new URL(req.headers.referer).origin; } catch { return ''; } })();
  if (!candidate || (!isOriginAllowed(candidate, allowedOrigins) && !isTrustedLocalDevProxy(req, candidate))) return res.status(403).json({statusCode:403,errorCode:'CSRF_ORIGIN_REJECTED',message:'Request origin is not allowed.'});
  next();
};
export default browserOriginGuard;
