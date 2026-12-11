import crypto from 'crypto';
import config from '../../config/env.js';

const keyValue = () => process.env.PAYOUT_DATA_ENCRYPTION_KEY || config.PAYOUT_DATA_ENCRYPTION_KEY || '';
const keyVersion = () => process.env.PAYOUT_DATA_ENCRYPTION_KEY_VERSION || config.PAYOUT_DATA_ENCRYPTION_KEY_VERSION || 'v1';

function getKeyBuffer() {
    const key = keyValue();
    if (!key) {
        throw new Error('PAYOUT_DATA_ENCRYPTION_KEY must be configured.');
    }
    return deriveKeyBuffer(key);
}

function deriveKeyBuffer(key) {
    const value = String(key).trim();
    if (/^[a-fA-F0-9]{64}$/.test(value)) {
        return Buffer.from(value, 'hex');
    }
    if (!value) throw new Error('Payout encryption key is empty.');
    if (Buffer.byteLength(value, 'utf8') === 32) {
        return Buffer.from(value, 'utf8');
    }
    throw new Error('PAYOUT_DATA_ENCRYPTION_KEY must be 32 bytes (64 hex characters or 32 ASCII characters).');
}

function getKeyBufferForVersion(requestedVersion) {
    if (requestedVersion === keyVersion()) return getKeyBuffer();
    const keyRing = process.env.PAYOUT_DATA_ENCRYPTION_KEYS || '';
    if (!keyRing) throw new Error(`Encryption key version ${requestedVersion} is unavailable.`);
    let ring;
    try {
        ring = JSON.parse(keyRing);
    } catch {
        throw new Error('PAYOUT_DATA_ENCRYPTION_KEYS must be valid JSON.');
    }
    if (!ring || typeof ring !== 'object' || !ring[requestedVersion]) {
        throw new Error(`Encryption key version ${requestedVersion} is unavailable.`);
    }
    return deriveKeyBuffer(ring[requestedVersion]);
}

export const EncryptionService = {
    getKeyVersion() {
        return keyVersion();
    },
    assertConfigured() {
        getKeyBuffer();
        return true;
    },
    encryptValue(value) {
        const key = getKeyBuffer();
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const plaintext = Buffer.from(String(value), 'utf8');
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const tag = cipher.getAuthTag();
        return {
            value: `${iv.toString('hex')}:${ciphertext.toString('hex')}:${tag.toString('hex')}:${keyVersion()}`,
            keyVersion: keyVersion(),
        };
    },
    decryptValue(value, requestedKeyVersion = keyVersion()) {
        if (!value || typeof value !== 'string') {
            throw new Error('Encrypted value is missing.');
        }
        const parts = value.split(':');
        if (parts.length !== 4) {
            throw new Error('Encrypted value format is invalid.');
        }
        const [ivHex, cipherHex, tagHex, storedKeyVersion] = parts;
        if (!ivHex || !cipherHex || !tagHex) {
            throw new Error('Encrypted value format is invalid.');
        }
        if (storedKeyVersion !== requestedKeyVersion) throw new Error('Encryption key version is unavailable.');
        const key = getKeyBufferForVersion(storedKeyVersion);
        const iv = Buffer.from(ivHex, 'hex');
        const ciphertext = Buffer.from(cipherHex, 'hex');
        const tag = Buffer.from(tagHex, 'hex');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        try {
            decipher.setAuthTag(tag);
            const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
            return plaintext.toString('utf8');
        } catch (error) {
            throw error;
        }
    },
};

export default EncryptionService;
