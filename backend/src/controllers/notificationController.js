import Notification from '../models/Notification.js';
import NotificationPreference from '../models/NotificationPreference.js';
import DeviceToken from '../models/DeviceToken.js';
import { z } from 'zod';

const registerDeviceTokenSchema = z.object({
    token: z.string().trim().min(10, 'Valid FCM device token is required.').max(4096),
    platform: z.enum(['android', 'ios', 'web']).optional().default('android'),
    deviceId: z.string().trim().max(200).optional().nullable(),
    appVersion: z.string().trim().max(50).optional().nullable(),
});

const unregisterDeviceTokenSchema = z.object({
    token: z.string().trim().min(10, 'Valid FCM device token is required.').max(4096),
});

export const getNotifications = async (req, res) => {
    try {
        const { limit = 20, cursor, status } = req.query;const safeLimit=Math.min(50,Math.max(1,Number(limit)||20));
        if(status&&!['UNREAD','READ','ARCHIVED'].includes(status))return res.status(400).json({message:'Invalid notification status filter.'});
        
        const query = { recipientId: req.user.id };
        if (status) query.status = status;
        if (cursor) query._id = { $lt: cursor };

        const notifications = await Notification.find(query)
            .sort({ _id: -1 })
            .limit(safeLimit + 1)
            .lean();

        const hasMore = notifications.length > safeLimit;
        if (hasMore) notifications.pop();

        res.json({ notifications, hasMore, nextCursor: hasMore ? notifications[notifications.length - 1]._id : null });
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};

export const markNotificationRead = async (req, res) => {
    try {
        const { id } = req.params;
        await Notification.updateOne(
            { _id: id, recipientId: req.user.id },
            { $set: { status: 'READ', readAt: new Date() } }
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};

export const markAllRead = async (req, res) => {
    try {
        await Notification.updateMany(
            { recipientId: req.user.id, status: 'UNREAD' },
            { $set: { status: 'READ', readAt: new Date() } }
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};

export const getPreferences = async (req, res) => {
    try {
        let prefs = await NotificationPreference.findOne({ userId: req.user.id }).lean();
        if (!prefs) {
            prefs = await new NotificationPreference({ userId: req.user.id }).save();
        }
        res.json(prefs);
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};

export const updatePreferences = async (req, res) => {
    try {
        const allowed={};if(req.body.categoryPreferences)allowed.categoryPreferences={...req.body.categoryPreferences,SECURITY:true};if(req.body.channelPreferences)allowed.channelPreferences=req.body.channelPreferences;if(req.body.quietHours)allowed.quietHours=req.body.quietHours;if(req.body.language)allowed.language=req.body.language;if('marketingOptIn'in req.body)allowed.marketingOptIn=Boolean(req.body.marketingOptIn);const prefs = await NotificationPreference.findOneAndUpdate(
            { userId: req.user.id },
            { $set: allowed },
            { new: true, upsert: true }
        ).lean();
        res.json(prefs);
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};
export const archiveNotification=async(req,res)=>{await Notification.updateOne({_id:req.params.id,recipientId:req.user.id},{$set:{status:'ARCHIVED',archivedAt:new Date()}});res.json({success:true});};

export const registerDeviceToken = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?.userId;
        const role = req.user?.role;
        if (!userId || !role) {
            return res.status(401).json({ success: false, errorCode: 'UNAUTHORIZED', message: 'Authentication required.' });
        }

        const parsed = registerDeviceTokenSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_DEVICE_TOKEN',
                message: parsed.error.issues?.[0]?.message || 'Invalid device token payload.',
            });
        }

        const { token, platform, deviceId, appVersion } = parsed.data;
        const now = new Date();

        const saved = await DeviceToken.findOneAndUpdate(
            { token },
            {
                $set: {
                    userId,
                    role,
                    token,
                    platform,
                    deviceId: deviceId || null,
                    appVersion: appVersion || null,
                    isActive: true,
                    lastUsedAt: now,
                    invalidatedAt: null,
                    invalidReason: null,
                },
            },
            { upsert: true, new: true }
        ).lean();

        return res.status(200).json({
            success: true,
            deviceToken: {
                id: saved._id,
                platform: saved.platform,
                isActive: saved.isActive,
                lastUsedAt: saved.lastUsedAt,
            },
        });
    } catch (error) {
        console.error('[FCM] registerDeviceToken error:', error?.message || error);
        return res.status(500).json({ success: false, message: 'Failed to register device token.' });
    }
};

export const unregisterDeviceToken = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, errorCode: 'UNAUTHORIZED', message: 'Authentication required.' });
        }

        const parsed = unregisterDeviceTokenSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_DEVICE_TOKEN',
                message: parsed.error.issues?.[0]?.message || 'Valid token is required.',
            });
        }

        const { token } = parsed.data;
        const result = await DeviceToken.updateOne(
            { token, userId },
            {
                $set: {
                    isActive: false,
                    invalidatedAt: new Date(),
                    invalidReason: 'USER_LOGOUT',
                },
            }
        );

        return res.status(200).json({
            success: true,
            unregistered: result.modifiedCount > 0,
        });
    } catch (error) {
        console.error('[FCM] unregisterDeviceToken error:', error?.message || error);
        return res.status(500).json({ success: false, message: 'Failed to unregister device token.' });
    }
};

export const listDeviceTokens = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?.userId;
        const tokens = await DeviceToken.find({ userId, isActive: true })
            .select('_id platform deviceId appVersion lastUsedAt createdAt')
            .sort({ lastUsedAt: -1 })
            .lean();
        return res.status(200).json({ success: true, devices: tokens });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to list device tokens.' });
    }
};
