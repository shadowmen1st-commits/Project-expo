import EmergencyContact from '../models/EmergencyContact.js';
import AuditLog from '../models/AuditLog.js';

const VALID_CATEGORIES = [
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
];
const PHONE_REGEX = /^[0-9+\-\s()]{3,20}$/;

function validatePhone(num) {
    if (typeof num !== 'string') return false;
    const trimmed = num.trim();
    const digits = trimmed.replace(/\D/g, '');
    return PHONE_REGEX.test(trimmed) && digits.length >= 3 && digits.length <= 15;
}

/**
 * Public endpoint: returns ONLY active emergency contacts.
 * GET /api/v1/emergency-contacts
 */
export const getPublicEmergencyContacts = async (_req, res, next) => {
    try {
        const contacts = await EmergencyContact.find({ isActive: true })
            .select('category displayName contactNumber description isActive sortOrder updatedAt')
            .sort({ sortOrder: 1, createdAt: 1 })
            .lean();

        res.status(200).json({
            success: true,
            configured: contacts.length > 0,
            contacts,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin endpoint: returns all emergency contacts (active & inactive) with audit metadata.
 * GET /api/v1/admin/emergency-contacts
 */
export const getAdminEmergencyContacts = async (_req, res, next) => {
    try {
        const contacts = await EmergencyContact.find({})
            .populate('updatedBy', 'name email')
            .sort({ sortOrder: 1, createdAt: 1 })
            .lean();

        res.status(200).json({
            success: true,
            configured: contacts.some((c) => c.isActive),
            contacts,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin endpoint: create a new emergency contact.
 * POST /api/v1/admin/emergency-contacts
 */
export const createEmergencyContact = async (req, res, next) => {
    try {
        const { category, displayName, contactNumber, description = '', isActive = true, sortOrder = 0 } = req.body || {};

        if (!VALID_CATEGORIES.includes(category)) {
            return res.status(400).json({
                success: false,
                message: `Category must be one of: ${VALID_CATEGORIES.join(', ')}.`,
            });
        }
        if (typeof displayName !== 'string' || displayName.trim().length < 2) {
            return res.status(400).json({
                success: false,
                message: 'Display Name is required (minimum 2 characters).',
            });
        }
        if (!validatePhone(contactNumber)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a valid emergency phone or helpline number (3-15 digits).',
            });
        }

        const contact = await EmergencyContact.create({
            category,
            displayName: displayName.trim(),
            contactNumber: contactNumber.trim(),
            description: typeof description === 'string' ? description.trim() : '',
            isActive: Boolean(isActive),
            sortOrder: Number(sortOrder) || 0,
            updatedBy: req.user?.userId || null,
        });

        await AuditLog.create({
            actor: req.user?.userId,
            action: 'EMERGENCY_CONTACT_CREATED',
            resourceType: 'EmergencyContact',
            resourceId: String(contact._id),
            afterSnapshot: {
                category: contact.category,
                displayName: contact.displayName,
                contactNumber: contact.contactNumber,
                isActive: contact.isActive,
            },
        }).catch(() => {});

        res.status(201).json({
            success: true,
            message: 'Emergency contact created successfully.',
            contact,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin endpoint: update an existing emergency contact.
 * PUT /api/v1/admin/emergency-contacts/:id
 */
export const updateEmergencyContact = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { category, displayName, contactNumber, description, isActive, sortOrder } = req.body || {};

        const contact = await EmergencyContact.findById(id);
        if (!contact) {
            return res.status(404).json({ success: false, message: 'Emergency contact not found.' });
        }

        if (category !== undefined) {
            if (!VALID_CATEGORIES.includes(category)) {
                return res.status(400).json({ success: false, message: 'Invalid emergency category.' });
            }
            contact.category = category;
        }
        if (displayName !== undefined) {
            if (typeof displayName !== 'string' || displayName.trim().length < 2) {
                return res.status(400).json({ success: false, message: 'Display Name must be at least 2 characters.' });
            }
            contact.displayName = displayName.trim();
        }
        if (contactNumber !== undefined) {
            if (!validatePhone(contactNumber)) {
                return res.status(400).json({ success: false, message: 'Please provide a valid phone or helpline number.' });
            }
            contact.contactNumber = contactNumber.trim();
        }
        if (description !== undefined) {
            contact.description = typeof description === 'string' ? description.trim() : '';
        }
        if (isActive !== undefined) {
            contact.isActive = Boolean(isActive);
        }
        if (sortOrder !== undefined) {
            contact.sortOrder = Number(sortOrder) || 0;
        }
        contact.updatedBy = req.user?.userId || contact.updatedBy;

        await contact.save();

        await AuditLog.create({
            actor: req.user?.userId,
            action: 'EMERGENCY_CONTACT_UPDATED',
            resourceType: 'EmergencyContact',
            resourceId: String(contact._id),
            afterSnapshot: {
                category: contact.category,
                displayName: contact.displayName,
                contactNumber: contact.contactNumber,
                isActive: contact.isActive,
            },
        }).catch(() => {});

        res.status(200).json({
            success: true,
            message: 'Emergency contact updated successfully.',
            contact,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Admin endpoint: activate / deactivate emergency contact.
 * PATCH /api/v1/admin/emergency-contacts/:id/status
 */
export const toggleEmergencyContactStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { isActive } = req.body || {};

        const contact = await EmergencyContact.findById(id);
        if (!contact) {
            return res.status(404).json({ success: false, message: 'Emergency contact not found.' });
        }

        contact.isActive = typeof isActive === 'boolean' ? isActive : !contact.isActive;
        contact.updatedBy = req.user?.userId || contact.updatedBy;
        await contact.save();

        await AuditLog.create({
            actor: req.user?.userId,
            action: contact.isActive ? 'EMERGENCY_CONTACT_ACTIVATED' : 'EMERGENCY_CONTACT_DEACTIVATED',
            resourceType: 'EmergencyContact',
            resourceId: String(contact._id),
            afterSnapshot: { isActive: contact.isActive },
        }).catch(() => {});

        res.status(200).json({
            success: true,
            message: `Emergency contact ${contact.isActive ? 'activated' : 'deactivated'}.`,
            contact,
        });
    } catch (error) {
        next(error);
    }
};
