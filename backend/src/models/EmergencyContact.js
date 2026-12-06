import { Schema, model } from 'mongoose';

const emergencyContactSchema = new Schema(
    {
        category: {
            type: String,
            enum: [
                'NATIONAL_EMERGENCY',
                'AMBULANCE',
                'FIRE_RESCUE',
                'POLICE',
                'WOMEN_SAFETY',
                'CHILD_HELPLINE',
                'FIRST_AID',
                'DISASTER_MANAGEMENT',
                'RAILWAY',
                'CYBER_CRIME',
                'OTHER',
            ],
            required: true,
        },
        displayName: { type: String, required: true, trim: true },
        contactNumber: { type: String, required: true, trim: true },
        description: { type: String, trim: true, default: '' },
        isActive: { type: Boolean, default: true },
        sortOrder: { type: Number, default: 0 },
        updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    { timestamps: true }
);

emergencyContactSchema.index({ category: 1 });
emergencyContactSchema.index({ isActive: 1, sortOrder: 1 });

export const EmergencyContact = model('EmergencyContact', emergencyContactSchema);
export default EmergencyContact;
