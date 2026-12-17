import mongoose from 'mongoose';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';
import {
    subcategoryCreateSchema,
    subcategoryUpdateSchema,
} from '../utils/validation.js';

const isValidCategoryId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const normalizeName = (name) => name.trim().replace(/\s+/g, ' ');
const isActiveCategory = (category) =>
    category &&
    category.status === 'ACTIVE' &&
    category.isActive === true &&
    !category.deletedAt;

const slugify = (value) =>
    value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subcategory';

const duplicateResponse = (res) => res.status(409).json({
    success: false,
    statusCode: 409,
    errorCode: 'DUPLICATE_SUBCATEGORY',
    message: 'A subcategory with this name already exists under the selected category.',
});

export const getActiveSubcategories = async (req, res, next) => {
    try {
        const { categoryId } = req.params;
        if (!isValidCategoryId(categoryId)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_CATEGORY_ID',
                message: 'A valid category ID is required.',
            });
        }

        const category = await ServiceCategory.findById(categoryId).select('status isActive deletedAt');
        if (!isActiveCategory(category)) {
            return res.status(404).json({
                success: false,
                errorCode: 'SERVICE_NOT_AVAILABLE',
                message: 'This service category is currently unavailable.',
            });
        }

        const subcategories = await ServiceSubcategory.find({
            categoryId,
            status: 'ACTIVE',
            isActive: true,
            deletedAt: null,
        }).sort({ name: 1 }).select('_id categoryId name description slug basePrice pricingType currency minimumDuration');

        return res.status(200).json({ success: true, subcategories });
    } catch (error) {
        return next(error);
    }
};

export const getAdminSubcategories = async (req, res, next) => {
    try {
        const query = {};
        if (req.query.categoryId) {
            if (!isValidCategoryId(req.query.categoryId)) {
                return res.status(400).json({
                    success: false,
                    errorCode: 'INVALID_CATEGORY_ID',
                    message: 'A valid category ID is required.',
                });
            }
            query.categoryId = req.query.categoryId;
        }

        const subcategories = await ServiceSubcategory.find(query)
            .populate('categoryId', 'name status isActive')
            .sort({ categoryId: 1, name: 1 });
        return res.status(200).json({ success: true, subcategories });
    } catch (error) {
        return next(error);
    }
};

export const createSubcategory = async (req, res, next) => {
    try {
        const data = subcategoryCreateSchema.parse(req.body);
        const category = await ServiceCategory.findById(data.categoryId).select('_id');
        if (!category) {
            return res.status(404).json({
                success: false,
                errorCode: 'CATEGORY_NOT_FOUND',
                message: 'Parent service category was not found.',
            });
        }

        const name = normalizeName(data.name);
        const normalizedName = name.toLowerCase();
        const exists = await ServiceSubcategory.exists({ categoryId: category._id, normalizedName });
        if (exists) return duplicateResponse(res);

        const subcategory = await ServiceSubcategory.create({
            categoryId: category._id,
            name,
            normalizedName,
            slug: slugify(data.name),
            description: data.description,
            basePrice: data.basePrice,
            pricingType: data.pricingType,
            currency: data.currency,
            minimumDuration: data.minimumDuration,
            status: data.status,
            isActive: data.status === 'ACTIVE',
        });
        return res.status(201).json({ success: true, subcategory });
    } catch (error) {
        if (error?.code === 11000) return duplicateResponse(res);
        return next(error);
    }
};

export const updateSubcategory = async (req, res, next) => {
    try {
        const { subcategoryId } = req.params;
        if (!isValidCategoryId(subcategoryId)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_SUBCATEGORY_ID',
                message: 'A valid subcategory ID is required.',
            });
        }

        const data = subcategoryUpdateSchema.parse(req.body);
        if (Object.keys(data).length === 0) {
            return res.status(400).json({
                success: false,
                errorCode: 'EMPTY_SUBCATEGORY_UPDATE',
                message: 'At least one subcategory field must be provided.',
            });
        }

        const subcategory = await ServiceSubcategory.findById(subcategoryId);
        if (!subcategory) {
            return res.status(404).json({
                success: false,
                errorCode: 'SUBCATEGORY_NOT_FOUND',
                message: 'Subcategory was not found.',
            });
        }
        if (subcategory.status === 'ARCHIVED') {
            return res.status(409).json({
                success: false,
                errorCode: 'SUBCATEGORY_ARCHIVED',
                message: 'Archived subcategories cannot be edited.',
            });
        }

        const categoryId = data.categoryId || subcategory.categoryId;
        if (data.categoryId && !(await ServiceCategory.exists({ _id: categoryId }))) {
            return res.status(404).json({
                success: false,
                errorCode: 'CATEGORY_NOT_FOUND',
                message: 'Parent service category was not found.',
            });
        }

        const name = normalizeName(data.name || subcategory.name);
        const normalizedName = name.toLowerCase();
        const duplicate = await ServiceSubcategory.exists({
            _id: { $ne: subcategory._id },
            categoryId,
            normalizedName,
        });
        if (duplicate) return duplicateResponse(res);

        subcategory.categoryId = categoryId;
        subcategory.name = name;
        subcategory.normalizedName = normalizedName;
        subcategory.slug = slugify(name);
        if (data.description !== undefined) subcategory.description = data.description;
        if (data.basePrice !== undefined) subcategory.basePrice = data.basePrice;
        if (data.pricingType !== undefined) subcategory.pricingType = data.pricingType;
        if (data.currency !== undefined) subcategory.currency = data.currency;
        if (data.minimumDuration !== undefined) subcategory.minimumDuration = data.minimumDuration;
        await subcategory.save();
        return res.status(200).json({ success: true, subcategory });
    } catch (error) {
        if (error?.code === 11000) return duplicateResponse(res);
        return next(error);
    }
};

export const setSubcategoryStatus = async (req, res, next) => {
    try {
        const { subcategoryId } = req.params;
        if (!isValidCategoryId(subcategoryId)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_SUBCATEGORY_ID',
                message: 'A valid subcategory ID is required.',
            });
        }
        const { status } = req.body;
        if (!['ACTIVE', 'INACTIVE'].includes(status)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_SUBCATEGORY_STATUS',
                message: 'Status must be ACTIVE or INACTIVE.',
            });
        }

        const subcategory = await ServiceSubcategory.findById(subcategoryId);
        if (!subcategory) {
            return res.status(404).json({
                success: false,
                errorCode: 'SUBCATEGORY_NOT_FOUND',
                message: 'Subcategory was not found.',
            });
        }
        if (subcategory.status === 'ARCHIVED') {
            return res.status(409).json({
                success: false,
                errorCode: 'SUBCATEGORY_ARCHIVED',
                message: 'Archived subcategories cannot be reactivated.',
            });
        }
        subcategory.status = status;
        subcategory.isActive = status === 'ACTIVE';
        await subcategory.save();
        return res.status(200).json({ success: true, subcategory });
    } catch (error) {
        return next(error);
    }
};

export const archiveSubcategory = async (req, res, next) => {
    try {
        const { subcategoryId } = req.params;
        if (!isValidCategoryId(subcategoryId)) {
            return res.status(400).json({
                success: false,
                errorCode: 'INVALID_SUBCATEGORY_ID',
                message: 'A valid subcategory ID is required.',
            });
        }

        const subcategory = await ServiceSubcategory.findById(subcategoryId);
        if (!subcategory) {
            return res.status(404).json({
                success: false,
                errorCode: 'SUBCATEGORY_NOT_FOUND',
                message: 'Subcategory was not found.',
            });
        }
        if (subcategory.status === 'ARCHIVED') {
            return res.status(409).json({
                success: false,
                errorCode: 'SUBCATEGORY_ALREADY_ARCHIVED',
                message: 'This subcategory has already been archived.',
            });
        }

        subcategory.status = 'ARCHIVED';
        subcategory.isActive = false;
        subcategory.deletedAt = new Date();
        subcategory.deletedBy = req.user?.userId || req.user?.id || null;
        await subcategory.save();
        return res.status(200).json({ success: true, subcategory });
    } catch (error) {
        return next(error);
    }
};
