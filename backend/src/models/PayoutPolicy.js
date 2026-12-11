import { Schema, model } from 'mongoose';

const payoutPolicySchema = new Schema({
    minimumPayoutPaise: { type: Number, required: true, default: 10000, min: 1, validate: Number.isInteger },
    maximumPayoutPaise: { type: Number, required: true, default: 500000, min: 1, validate: Number.isInteger },
    dailyPayoutLimitPaise: { type: Number, required: true, default: 200000, min: 1, validate: Number.isInteger },
    monthlyPayoutLimitPaise: { type: Number, required: true, default: 1000000, min: 1, validate: Number.isInteger },
    maximumDailyRequests: { type: Number, required: true, default: 3, min: 1, validate: Number.isInteger },
    settlementSchedule: { type: String, default: 'T+1' },
    manualReviewThresholdPaise: { type: Number, required: true, default: 200000 },
    supportedModes: [{ type: String, enum: ['IMPS', 'NEFT', 'RTGS', 'UPI'] }],
    providerFeesPolicy: { type: Schema.Types.Mixed, default: {} },
    taxPolicy: { type: Schema.Types.Mixed, default: {} },
    payoutAccountValidationRequired: { type: Boolean, default: true },
    KycRequired: { type: Boolean, default: true },
    coolDownMinutes: { type: Number, default: 0 },
    effectiveFrom: { type: Date, required: true },
    effectiveUntil: { type: Date },
    isActive: { type: Boolean, default: true },
    createdBy: { type: String, trim: true },
    updatedBy: { type: String, trim: true },
}, { timestamps: true });

payoutPolicySchema.pre('validate', function validateEffectiveRange(next) {
    if (this.effectiveUntil && this.effectiveFrom && this.effectiveUntil < this.effectiveFrom) {
        next(new Error('effectiveUntil must be on or after effectiveFrom'));
        return;
    }
    if (this.minimumPayoutPaise > this.maximumPayoutPaise) {
        next(new Error('minimumPayoutPaise must not exceed maximumPayoutPaise'));
        return;
    }
    next();
});

payoutPolicySchema.index({ isActive: 1, effectiveFrom: -1 });

export const PayoutPolicy = model('PayoutPolicy', payoutPolicySchema);
export default PayoutPolicy;
