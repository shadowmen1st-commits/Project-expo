import { Schema, model } from 'mongoose';

const deviceTokenSchema = new Schema(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        role: {
            type: String,
            enum: ['CUSTOMER', 'WORKER', 'ADMIN', 'COMPANY'],
            required: true,
        },
        token: { type: String, required: true, trim: true },
        platform: {
            type: String,
            enum: ['android', 'ios', 'web'],
            default: 'android',
        },
        deviceId: { type: String, default: null },
        appVersion: { type: String, default: null },
        isActive: { type: Boolean, default: true },
        lastUsedAt: { type: Date, default: Date.now },
        invalidatedAt: { type: Date, default: null },
        invalidReason: { type: String, default: null },
    },
    { timestamps: true }
);

deviceTokenSchema.index({ token: 1 }, { unique: true });
deviceTokenSchema.index({ userId: 1, isActive: 1 });

export const DeviceToken = model('DeviceToken', deviceTokenSchema);
export default DeviceToken;
