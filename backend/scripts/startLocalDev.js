import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(backendRoot, '.env.development.local');
const loaded = dotenv.config({ path: envFile, override: true });

if (loaded.error) {
    console.error('Local development environment file is missing or unreadable.');
    process.exit(1);
}

let databaseUrl;
try {
    databaseUrl = new URL(process.env.MONGODB_URI || '');
} catch {
    console.error('Local development MongoDB URI is invalid.');
    process.exit(1);
}

const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, ''));
if (
    databaseUrl.protocol !== 'mongodb:'
    || process.env.NODE_ENV !== 'development'
    || !localHosts.has(databaseUrl.hostname)
    || databaseUrl.username
    || databaseUrl.password
    || databaseName !== 'shadowmen_dev'
    || process.env.DB_NAME !== 'shadowmen_dev'
) {
    console.error('Local startup requires development mode and the credential-free shadowmen_dev database on loopback.');
    process.exit(1);
}

const jwtSecrets = [process.env.JWT_ACCESS_SECRET, process.env.JWT_REFRESH_SECRET];
if (jwtSecrets.some(secret => !secret || secret.length < 32 || /replace|change.?me/i.test(secret))) {
    console.error('Local startup requires two independent local-only JWT secrets of at least 32 characters.');
    process.exit(1);
}

process.env.SHADOWMEN_ENV_FILE = envFile;
await import('../src/index.js');
