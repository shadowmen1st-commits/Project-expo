import crypto from 'crypto';
import PriceQuote from '../models/PriceQuote.js';
import CommissionRule from '../models/CommissionRule.js';
import AuditLog from '../models/AuditLog.js';
import PricingService from '../services/PricingService.js';
import AvailabilityService from '../services/availabilityService.js';
import CommissionResolverService from '../services/CommissionResolverService.js';
import { paiseToDisplayRupees, rupeesToPaise } from '../utils/moneyUtils.js';
import { z } from 'zod';

const priceQuoteRequestSchema = z.object({
    workerId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    serviceCategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    subcategoryId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
    scheduledStart: z.string().datetime(),
    scheduledEnd: z.string().datetime(),
    pricingType: z.enum(['FIXED', 'HOURLY', 'DAILY']).default('HOURLY'),
    bookingType: z.enum(['INSTANT', 'SCHEDULED']).default('SCHEDULED'),
    couponCode: z.string().optional(),
    serviceLocation: z.object({
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        city: z.string().trim().optional(),
        state: z.string().trim().optional(),
        postalCode: z.string().trim().optional(),
    }).optional(),
}).superRefine((data, context) => {
    const location = data.serviceLocation;
    const hasLocation = Boolean(
        location &&
        (
            (location.latitude !== undefined && location.longitude !== undefined) ||
            location.city ||
            location.postalCode
        )
    );
    if (data.bookingType === 'INSTANT' && !hasLocation) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['serviceLocation'],
            message: 'A service location is required for an instant booking quote.',
        });
    }
});

/**
 * Customer Action: Generate Server-Side Price Quote
 * POST /api/v1/pricing/quote
 */
export const createPriceQuote = async (req, res, next) => {
    const user = req.user;
    if (!user || user.role !== 'CUSTOMER') {
        res.status(403).json({ success: false, message: 'Only customers can request price quotes.' });
        return;
    }
    try {
        const request = priceQuoteRequestSchema.parse(req.body);
        const { workerId, serviceCategoryId, pricingStart, pricingEnd, pricingType, bookingType, couponCode } = {
            ...request,
            pricingStart: request.scheduledStart,
            pricingEnd: request.scheduledEnd,
        };
        const schedule = AvailabilityService.resolveSchedule({
            bookingType,
            scheduledStart: pricingStart,
            scheduledEnd: pricingEnd,
        });

        const availabilityResult = await AvailabilityService.validateAvailability({
            workerId,
            serviceCategoryId,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            pricingType,
            bookingType,
            serviceLocation: request.serviceLocation,
        });

        const pricingResult = await PricingService.calculatePrice({
            workerId,
            serviceCategoryId,
            subcategoryId: request.subcategoryId || null,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            pricingType,
            couponCode,
            customerId: user.userId,
        });

        // Instant availability is time-sensitive; scheduled quotes retain the standard lifetime.
        const quoteNumber = `QTE-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const expiresAt = new Date(Date.now() + (bookingType === 'INSTANT' ? 2 : 15) * 60 * 1000);

        const quote = new PriceQuote({
            quoteNumber,
            customerId: user.userId,
            workerId,
            serviceCategoryId,
            scheduledStart: schedule.scheduledStart,
            scheduledEnd: schedule.scheduledEnd,
            timezone: availabilityResult.workerProfile.timezone || 'Asia/Kolkata',
            pricingType,
            bookingType,
            durationMinutes: pricingResult.pricingSnapshot.durationMinutes,
            durationDays: pricingResult.pricingSnapshot.durationDays,
            pricingSnapshot: pricingResult.pricingSnapshot,
            status: 'ACTIVE',
            expiresAt,
        });

        await quote.save();

        res.status(201).json({
            success: true,
            quoteId: quote._id,
            quoteNumber: quote.quoteNumber,
            expiresAt: quote.expiresAt,
            bookingType: quote.bookingType,
            scheduledStart: quote.scheduledStart,
            scheduledEnd: quote.scheduledEnd,
            timezone: quote.timezone,
            currency: pricingResult.pricingSnapshot.currency,
            pricingType: pricingResult.pricingSnapshot.pricingType,
            durationMinutes: pricingResult.pricingSnapshot.durationMinutes,
            breakdown: {
                baseAmountPaise: pricingResult.baseAmount,
                baseAmountRupees: paiseToDisplayRupees(pricingResult.baseAmount),
                platformFeePaise: pricingResult.platformFee,
                platformFeeRupees: paiseToDisplayRupees(pricingResult.platformFee),
                taxAmountPaise: pricingResult.taxAmount,
                taxAmountRupees: paiseToDisplayRupees(pricingResult.taxAmount),
                discountAmountPaise: pricingResult.discountAmount,
                discountAmountRupees: paiseToDisplayRupees(pricingResult.discountAmount),
                totalAmountPaise: pricingResult.totalAmount,
                totalAmountRupees: paiseToDisplayRupees(pricingResult.totalAmount),
            },
        });
    } catch (error) {
        if (error.name === 'ZodError') {
            res.status(400).json({
                success: false,
                statusCode: 400,
                errorCode: 'INVALID_PRICE_QUOTE_REQUEST',
                message: 'Provide a valid worker, category, schedule, and booking type.',
            });
            return;
        }
        if (error.statusCode) {
            console.warn('[QUOTE_REJECTION_DIAGNOSTIC]', {
                workerId: String(req.body?.workerId || ''),
                bookingType: req.body?.bookingType || 'SCHEDULED',
                customerLatitude: req.body?.serviceLocation?.latitude ?? null,
                customerLongitude: req.body?.serviceLocation?.longitude ?? null,
                errorCode: error.errorCode || 'QUOTE_CALCULATION_FAILED',
                reason: error.message,
            });
            res.status(error.statusCode).json({
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode || 'QUOTE_CALCULATION_FAILED',
                message: error.message,
            });
            return;
        }
        next(error);
    }
};

/**
 * Admin Action: List All Commission Rules
 * GET /api/v1/admin/commission-rules
 */
export const getCommissionRules = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        res.status(403).json({ success: false, message: 'Forbidden' });
        return;
    }
    try {
        const { scope, status } = req.query;
        const query = {};
        if (scope) query.scope = scope;
        if (status) query.status = status;

        const rules = await CommissionRule.find(query)
            .populate('serviceCategoryId', 'name icon')
            .populate('workerId', 'name email')
            .populate('createdBy', 'name')
            .sort({ priority: 1, createdAt: -1 });

        res.status(200).json({ success: true, rules });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin Action: Get Single Commission Rule Details
 * GET /api/v1/admin/commission-rules/:id
 */
export const getCommissionRuleDetails = async (req, res, next) => {
    const { id } = req.params;
    try {
        const rule = await CommissionRule.findById(id)
            .populate('serviceCategoryId', 'name icon')
            .populate('workerId', 'name email');
        if (!rule) {
            res.status(404).json({ success: false, message: 'Commission rule not found.' });
            return;
        }
        res.status(200).json({ success: true, rule });
    } catch (error) {
        next(error);
    }
};

export const updateCommissionRule = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    try {
        const rule = await CommissionRule.findById(req.params.id);
        if (!rule) return res.status(404).json({ success: false, message: 'Commission rule not found.' });

        const allowedFields = [
            'name', 'description', 'scope', 'serviceCategoryId', 'workerId',
            'calculationType', 'percentageBps', 'fixedAmountPaise',
            'minimumCommissionPaise', 'maximumCommissionPaise', 'priority',
            'effectiveFrom', 'effectiveUntil',
        ];
        const before = {
            name: rule.name,
            scope: rule.scope,
            priority: rule.priority,
            percentageBps: rule.percentageBps,
            calculationType: rule.calculationType,
        };
        for (const field of allowedFields) {
            if (Object.prototype.hasOwnProperty.call(req.body, field)) {
                if (field === 'effectiveFrom' || field === 'effectiveUntil') {
                    rule[field] = req.body[field] ? new Date(req.body[field]) : null;
                } else {
                    rule[field] = req.body[field];
                }
            }
        }
        if (rule.scope === 'GLOBAL' && (rule.serviceCategoryId || rule.workerId)) {
            return res.status(400).json({ success: false, message: 'GLOBAL rules must not specify category or worker.' });
        }
        if (rule.scope === 'CATEGORY' && !rule.serviceCategoryId) {
            return res.status(400).json({ success: false, message: 'CATEGORY rules require a serviceCategoryId.' });
        }
        if (rule.scope === 'WORKER' && !rule.workerId) {
            return res.status(400).json({ success: false, message: 'WORKER rules require a workerId.' });
        }
        const conflicts = await CommissionResolverService.detectConflicts({
            scope: rule.scope,
            serviceCategoryId: rule.serviceCategoryId,
            workerId: rule.workerId,
            priority: rule.priority,
            effectiveFrom: rule.effectiveFrom,
            effectiveUntil: rule.effectiveUntil,
            excludeRuleId: rule._id,
        });
        if (conflicts.length > 0) {
            return res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'COMMISSION_RULE_CONFLICT',
                message: 'Conflicting active rule exists with same scope and priority.',
                conflictingRules: conflicts.map((c) => ({ id: c._id, name: c.name, scope: c.scope })),
            });
        }
        rule.updatedBy = user.userId;
        rule.version = (rule.version || 1) + 1;
        await rule.save();
        await new AuditLog({
            actor: user.userId,
            action: 'COMMISSION_RULE_UPDATED',
            resourceType: 'CommissionRule',
            resourceId: rule._id.toString(),
            beforeSnapshot: before,
            afterSnapshot: {
                ruleName: rule.name,
                scope: rule.scope,
                priority: rule.priority,
                percentageBps: rule.percentageBps,
                calculationType: rule.calculationType,
                version: rule.version,
            },
            requestId: req.requestId,
        }).save();
        return res.status(200).json({ success: true, rule });
    } catch (error) {
        next(error);
    }
};

export const deactivateCommissionRule = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    try {
        const rule = await CommissionRule.findById(req.params.id);
        if (!rule) return res.status(404).json({ success: false, message: 'Commission rule not found.' });
        if (!rule.isActive) {
            return res.status(200).json({ success: true, alreadyInactive: true, rule });
        }

        if (rule.scope === 'GLOBAL') {
            const replacement = await CommissionRule.findOne({
                _id: { $ne: rule._id },
                scope: 'GLOBAL',
                isActive: true,
                status: 'ACTIVE',
                effectiveFrom: { $lte: new Date() },
                $or: [
                    { effectiveUntil: { $exists: false } },
                    { effectiveUntil: null },
                    { effectiveUntil: { $gte: new Date() } },
                ],
            });
            if (!replacement) {
                return res.status(409).json({
                    success: false,
                    statusCode: 409,
                    errorCode: 'MANDATORY_GLOBAL_DEFAULT_REQUIRED',
                    message: 'The mandatory global default cannot be removed without an active replacement global rule.',
                });
            }
        }

        const now = new Date();
        rule.isActive = false;
        rule.status = 'INACTIVE';
        rule.effectiveUntil = now;
        rule.updatedBy = user.userId;
        rule.deactivatedBy = user.userId;
        rule.deactivatedAt = now;
        await rule.save();
        await new AuditLog({
            actor: user.userId,
            action: 'COMMISSION_RULE_DEACTIVATED',
            resourceType: 'CommissionRule',
            resourceId: rule._id.toString(),
            beforeSnapshot: { isActive: true, status: 'ACTIVE' },
            afterSnapshot: { isActive: false, status: 'INACTIVE', deactivatedBy: user.userId, deactivatedAt: now },
            requestId: req.requestId,
        }).save();
        return res.status(200).json({ success: true, rule });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin Action: Preview Commission Calculation for Custom Amount
 * POST /api/v1/admin/commission-rules/preview
 */
export const previewCommissionRule = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        res.status(403).json({ success: false, message: 'Forbidden' });
        return;
    }
    try {
        const { percentageBps, fixedAmountPaise, minimumCommissionPaise, maximumCommissionPaise, sampleAmountsRupees } = req.body;
        const amounts = sampleAmountsRupees || [500, 1000, 2500];

        const previews = amounts.map((rupees) => {
            const basePaise = rupeesToPaise(rupees);
            const pctPaise = Math.round((basePaise * (percentageBps || 0)) / 10000);
            let commPaise = pctPaise + (fixedAmountPaise || 0);

            if (minimumCommissionPaise && commPaise < minimumCommissionPaise) {
                commPaise = minimumCommissionPaise;
            }
            if (maximumCommissionPaise && commPaise > maximumCommissionPaise) {
                commPaise = maximumCommissionPaise;
            }
            if (commPaise > basePaise) {
                commPaise = basePaise;
            }

            const workerEarningPaise = Math.max(0, basePaise - commPaise);

            return {
                sampleRupees: rupees,
                basePaise,
                commissionPaise: commPaise,
                commissionRupees: paiseToDisplayRupees(commPaise),
                workerEarningPaise,
                workerEarningRupees: paiseToDisplayRupees(workerEarningPaise),
            };
        });

        res.status(200).json({ success: true, previews });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin Action: Create New Commission Rule with Conflict Detection
 * POST /api/v1/admin/commission-rules
 */
export const createCommissionRule = async (req, res, next) => {
    const user = req.user;
    if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
        res.status(403).json({ success: false, message: 'Forbidden' });
        return;
    }
    try {
        const {
            name,
            description,
            scope,
            serviceCategoryId,
            workerId,
            calculationType,
            percentageBps,
            fixedAmountPaise,
            minimumCommissionPaise,
            maximumCommissionPaise,
            priority,
            effectiveFrom,
            effectiveUntil,
        } = req.body;

        // Scope validation
        if (scope === 'GLOBAL') {
            if (serviceCategoryId || workerId) {
                res.status(400).json({ success: false, message: 'GLOBAL rules must not specify category or worker.' });
                return;
            }
        } else if (scope === 'CATEGORY') {
            if (!serviceCategoryId || workerId) {
                res.status(400).json({ success: false, message: 'CATEGORY rules require serviceCategoryId and no workerId.' });
                return;
            }
        } else if (scope === 'WORKER') {
            if (!workerId) {
                res.status(400).json({ success: false, message: 'WORKER rules require workerId.' });
                return;
            }
        }

        // Conflict check
        const conflicts = await CommissionResolverService.detectConflicts({
            scope,
            serviceCategoryId,
            workerId,
            priority: priority || (scope === 'WORKER' ? 1 : scope === 'CATEGORY' ? 2 : 3),
            effectiveFrom: effectiveFrom || new Date(),
            effectiveUntil,
        });

        if (conflicts.length > 0) {
            res.status(409).json({
                success: false,
                statusCode: 409,
                errorCode: 'COMMISSION_RULE_CONFLICT',
                message: 'Conflicting active rule exists with same scope and priority.',
                conflictingRules: conflicts.map((c) => ({ id: c._id, name: c.name, scope: c.scope })),
            });
            return;
        }

        const rule = new CommissionRule({
            name,
            description,
            scope,
            serviceCategoryId: serviceCategoryId || null,
            workerId: workerId || null,
            calculationType: calculationType || 'PERCENTAGE',
            percentageBps: percentageBps ?? 1000,
            fixedAmountPaise: fixedAmountPaise || 0,
            minimumCommissionPaise: minimumCommissionPaise || 0,
            maximumCommissionPaise: maximumCommissionPaise || null,
            priority: priority || (scope === 'WORKER' ? 1 : scope === 'CATEGORY' ? 2 : 3),
            effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : new Date(),
            effectiveUntil: effectiveUntil ? new Date(effectiveUntil) : null,
            isActive: true,
            status: 'ACTIVE',
            createdBy: user.userId,
        });

        await rule.save();

        // Audit Log
        await new AuditLog({
            actor: user.userId,
            action: 'COMMISSION_RULE_CREATED',
            resourceType: 'CommissionRule',
            resourceId: rule._id.toString(),
            afterSnapshot: { ruleName: rule.name, scope: rule.scope, priority: rule.priority },
        }).save();

        res.status(201).json({ success: true, message: 'Commission rule created successfully.', rule });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin Action: Resolve Rule Preview for Context
 * POST /api/v1/admin/commission-rules/resolve-preview
 */
export const resolveCommissionPreview = async (req, res, next) => {
    try {
        const { workerId, serviceCategoryId, targetDate } = req.body;
        const resolution = await CommissionResolverService.resolveCommissionRule({
            workerId: workerId || '000000000000000000000000',
            serviceCategoryId,
            targetDate: targetDate ? new Date(targetDate) : new Date(),
        });
        res.status(200).json({ success: true, resolution });
    } catch (error) {
        if (error.statusCode) {
            res.status(error.statusCode).json({
                success: false,
                statusCode: error.statusCode,
                errorCode: error.errorCode || 'RESOLUTION_FAILED',
                message: error.message,
            });
            return;
        }
        next(error);
    }
};
