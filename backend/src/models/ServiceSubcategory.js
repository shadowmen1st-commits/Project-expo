import { Schema, model } from 'mongoose';

const serviceSubcategorySchema = new Schema(
    {
        categoryId: { type: Schema.Types.ObjectId, ref: 'ServiceCategory', required: true },
        name: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true, trim: true, lowercase: true },
        slug: { type: String, required: true, trim: true, lowercase: true },
        description: { type: String, trim: true, maxlength: 1000, default: '' },
        basePrice: { type: Number, min: 0, default: 0 },
        pricingType: { type: String, enum: ['FIXED', 'HOURLY', 'DAILY'], default: 'HOURLY' },
        currency: { type: String, trim: true, uppercase: true, default: 'INR' },
        minimumDuration: { type: Number, min: 1, default: 1 },
        status: { type: String, enum: ['ACTIVE', 'INACTIVE', 'ARCHIVED'], default: 'ACTIVE' },
        isActive: { type: Boolean, default: true },
        deletedAt: { type: Date, default: null },
        deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    { timestamps: true }
);

serviceSubcategorySchema.index({ categoryId: 1, normalizedName: 1 }, { unique: true });
serviceSubcategorySchema.index({ categoryId: 1, status: 1, name: 1 });

const ServiceSubcategory = model('ServiceSubcategory', serviceSubcategorySchema);

export { ServiceSubcategory };
export default ServiceSubcategory;
