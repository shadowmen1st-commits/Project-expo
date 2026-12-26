import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import fs from 'node:fs';
import path from 'node:path';
import DeviceToken from '../../models/DeviceToken.js';
import NotificationPreference from '../../models/NotificationPreference.js';

const FCM_MULTICAST_BATCH_SIZE = 500;
const PERMANENT_INVALID_TOKEN_CODES = new Set([
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
    'messaging/mismatched-credential',
]);

const SENSITIVE_DATA_KEYS = new Set([
    'otp',
    'startotp',
    'startotphash',
    'password',
    'passwordhash',
    'secret',
    'accesstoken',
    'refreshtoken',
    'token',
    'razorpaykeysecret',
    'razorpay_signature',
]);

let firebaseApp = null;
let initAttempted = false;
let testMessagingClient = null;

function parseServiceAccountFromEnv() {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        try {
            const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
            if (parsed.private_key) {
                parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
            }
            return parsed;
        } catch (err) {
            console.error('[FCM] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err.message);
            return null;
        }
    }

    const projectId = process.env.FIREBASE_PROJECT_ID;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY;
    if (projectId && clientEmail && privateKeyRaw) {
        return {
            project_id: projectId,
            client_email: clientEmail,
            private_key: privateKeyRaw.replace(/\\n/g, '\n'),
        };
    }

    const credPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (credPath) {
        const resolved = path.resolve(credPath);
        if (fs.existsSync(resolved)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
                if (parsed.private_key) {
                    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
                }
                return parsed;
            } catch (err) {
                console.error('[FCM] Failed to read Firebase credential file:', err.message);
                return null;
            }
        }
    }

    return null;
}

function getMessagingClient() {
    if (testMessagingClient) {
        return testMessagingClient;
    }

    if (!firebaseApp && !initAttempted) {
        initAttempted = true;
        const serviceAccount = parseServiceAccountFromEnv();
        if (serviceAccount) {
            try {
                const existing = getApps().find((a) => a && a.name === 'shadowmen-fcm');
                firebaseApp = existing || initializeApp(
                    {
                        credential: cert(serviceAccount),
                    },
                    'shadowmen-fcm'
                );
            } catch (err) {
                console.error('[FCM] Firebase Admin initialization failed:', err.message);
                firebaseApp = null;
            }
        }
    }

    return firebaseApp ? getMessaging(firebaseApp) : null;
}

function sanitizeDataPayload(rawData = {}) {
    const clean = {};
    for (const [key, value] of Object.entries(rawData || {})) {
        if (value === undefined || value === null) continue;
        if (SENSITIVE_DATA_KEYS.has(String(key).toLowerCase())) continue;
        clean[String(key)] = typeof value === 'string' ? value : String(value);
    }
    return clean;
}

export class FcmPushService {
    static setMessagingClientForTesting(client) {
        testMessagingClient = client;
    }

    static resetMessagingClientForTesting() {
        testMessagingClient = null;
    }

    static isConfigured() {
        return Boolean(getMessagingClient());
    }

    static async sendToUsers({
        userIds = [],
        title,
        body,
        data = {},
        category = 'BOOKING',
        channelId = 'shadowmen_bookings',
        priority = 'HIGH',
    }) {
        const normalizedIds = Array.from(
            new Set((userIds || []).map((id) => (id ? String(id) : '')).filter(Boolean))
        );
        if (normalizedIds.length === 0) {
            return { attempted: 0, sent: 0, failed: 0, skipped: 'NO_RECIPIENTS' };
        }

        const messaging = getMessagingClient();
        if (!messaging) {
            return { attempted: 0, sent: 0, failed: 0, skipped: 'FCM_NOT_CONFIGURED' };
        }

        const prefsList = await NotificationPreference.find({ userId: { $in: normalizedIds } })
            .select('userId channelPreferences categoryPreferences')
            .lean();
        const prefsByUser = new Map(prefsList.map((p) => [String(p.userId), p]));

        const eligibleUserIds = normalizedIds.filter((uid) => {
            if (priority === 'CRITICAL') return true;
            const prefs = prefsByUser.get(uid);
            if (!prefs) return true;
            if (prefs.channelPreferences?.PUSH === false) return false;
            if (prefs.categoryPreferences && prefs.categoryPreferences[category] === false) return false;
            return true;
        });

        if (eligibleUserIds.length === 0) {
            return { attempted: 0, sent: 0, failed: 0, skipped: 'PREFERENCES_DISABLED' };
        }

        const tokenDocs = await DeviceToken.find({
            userId: { $in: eligibleUserIds },
            isActive: true,
        })
            .select('_id token userId')
            .lean();

        if (!tokenDocs.length) {
            return { attempted: 0, sent: 0, failed: 0, skipped: 'NO_ACTIVE_TOKENS' };
        }

        const safeData = sanitizeDataPayload(data);
        let sent = 0;
        let failed = 0;
        const invalidTokenIds = [];
        const invalidReasonsById = new Map();

        for (let i = 0; i < tokenDocs.length; i += FCM_MULTICAST_BATCH_SIZE) {
            const batch = tokenDocs.slice(i, i + FCM_MULTICAST_BATCH_SIZE);
            const tokens = batch.map((doc) => doc.token);
            try {
                const response = await messaging.sendEachForMulticast({
                    tokens,
                    notification: {
                        title: String(title || 'SHADOWMEN'),
                        body: String(body || ''),
                    },
                    data: safeData,
                    android: {
                        priority: priority === 'HIGH' || priority === 'CRITICAL' ? 'high' : 'normal',
                        notification: {
                            channelId,
                            sound: 'default',
                            defaultVibrateTimings: true,
                            color: '#F7941D',
                        },
                    },
                });

                const responses = Array.isArray(response?.responses) ? response.responses : [];
                responses.forEach((resp, idx) => {
                    if (resp?.success) {
                        sent += 1;
                    } else {
                        failed += 1;
                        const code = resp?.error?.code || 'UNKNOWN';
                        if (PERMANENT_INVALID_TOKEN_CODES.has(code)) {
                            const doc = batch[idx];
                            invalidTokenIds.push(doc._id);
                            invalidReasonsById.set(String(doc._id), code);
                        }
                    }
                });
            } catch (err) {
                failed += batch.length;
                console.error('[FCM] Multicast batch failed:', err?.message || err);
            }
        }

        if (invalidTokenIds.length > 0) {
            const now = new Date();
            await Promise.all(
                invalidTokenIds.map((id) =>
                    DeviceToken.updateOne(
                        { _id: id },
                        {
                            $set: {
                                isActive: false,
                                invalidatedAt: now,
                                invalidReason: invalidReasonsById.get(String(id)) || 'INVALID_TOKEN',
                            },
                        }
                    )
                )
            );
        }

        return {
            attempted: tokenDocs.length,
            sent,
            failed,
            invalidated: invalidTokenIds.length,
        };
    }
}

export default FcmPushService;
