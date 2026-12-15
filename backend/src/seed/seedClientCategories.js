import dotenv from 'dotenv';
import mongoose from 'mongoose';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';

dotenv.config();

export const CLIENT_SERVICE_CATEGORIES = [
    {
        name: 'Government Works',
        slug: 'government-works',
        description: 'Assistance with municipal, RTO, electricity office, and banking errands.',
        icon: 'business',
        sortOrder: 1,
        price: 399,
        durationHours: 2,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'MC Office Works', slug: 'mc-office-works', description: 'Municipal corporation paperwork and queue assistance.' },
            { name: 'Document Deposit at Government Offices', slug: 'document-deposit-gov', description: 'Submitting forms and documents at government counters.' },
            { name: 'RTO Office Works', slug: 'rto-office-works', description: 'RTO registration, license, and counter assistance.' },
            { name: 'Electricity Bill Office Works', slug: 'electricity-bill-office-works', description: 'Electricity board office visits and bill inquiries.' },
            { name: 'Banking Works', slug: 'banking-works', description: 'Bank branch queue, passbook, and form assistance.' },
            { name: 'Other Government Office Works', slug: 'other-government-office-works', description: 'General government office errands and follow-ups.' },
        ],
    },
    {
        name: 'Personal Works',
        slug: 'personal-works',
        description: 'Trusted companions for walks, shopping, temple visits, and travel.',
        icon: 'walk',
        sortOrder: 2,
        price: 350,
        durationHours: 2,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Morning Walk Personal Assistance', slug: 'morning-walk-assistance', description: 'Friendly companion for safe morning walks.' },
            { name: 'Shopping Personal Assistance', slug: 'shopping-personal-assistance', description: 'Helping carry bags and assist during shopping trips.' },
            { name: 'Temple Visit Assistance', slug: 'temple-visit-assistance', description: 'Respectful assistance for temple visits and darshan.' },
            { name: 'Guide Assistance', slug: 'guide-assistance', description: 'Local city guidance and route accompaniment.' },
            { name: 'Market Visit with Loved Ones', slug: 'market-visit-loved-ones', description: 'Accompanying family members on local market visits.' },
            { name: 'Male/Female Assistant for Traveling to Another City with Loved Ones', slug: 'intercity-travel-assistant', description: 'Dedicated travel companion for intercity trips with family.' },
        ],
    },
    {
        name: 'Medical Works',
        slug: 'medical-works',
        description: 'Non-medical hospital queue, billing, pharmacy, and report collection help.',
        icon: 'medkit',
        sortOrder: 3,
        price: 399,
        durationHours: 2,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Hospital Line / Queue Assistance', slug: 'hospital-queue-assistance', description: 'Standing in OPD/registration queues and coordinating.' },
            { name: 'Hospital Billing Assistance', slug: 'hospital-billing-assistance', description: 'Help with hospital billing counters and paperwork.' },
            { name: 'Other Hospital-Related Assistance', slug: 'other-hospital-assistance', description: 'General non-clinical hospital coordination support.' },
            { name: 'Medicine Search Assistance', slug: 'medicine-search-assistance', description: 'Locating and picking up prescribed medicines from pharmacies.' },
            { name: 'Medical Report Collection', slug: 'medical-report-collection', description: 'Collecting lab and diagnostic reports on your behalf.' },
            { name: 'Home Emergency Assistance when the customer is unavailable', slug: 'home-emergency-assistance', description: 'Immediate non-medical home check-in and family coordination.' },
        ],
    },
    {
        name: 'Care & Compassion Works',
        slug: 'care-compassion-works',
        description: 'Elderly care, day/night look-after, drivers, and household care support.',
        icon: 'heart',
        sortOrder: 4,
        price: 450,
        durationHours: 4,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Elderly Care for Family Members', slug: 'elderly-care-family', description: 'Compassionate daily support and companionship for seniors.' },
            { name: 'Look-After Assistance — Day or Night', slug: 'look-after-day-night', description: 'Attentive day or night care assistance at home.' },
            { name: 'Children Drop & Pickup', slug: 'children-drop-pickup', description: 'Safe school and activity drop-off and pickup accompaniment.' },
            { name: 'Personal Car Driver', slug: 'personal-car-driver', description: 'Experienced driver for personal car trips.' },
            { name: 'Truck Driver', slug: 'truck-driver', description: 'Licensed commercial truck driver for goods transport.' },
            { name: 'House Care Worker — for Hours, Weeks or Months', slug: 'house-care-worker', description: 'Flexible house care support for short or extended stays.' },
            { name: 'Drain Cleaner', slug: 'drain-cleaner', description: 'Drain unblocking and household drainage cleaning.' },
            { name: 'Dish Washer', slug: 'dish-washer', description: 'Kitchen utensil washing and dish cleaning assistance.' },
        ],
    },
    {
        name: 'Event Works / Entertainment',
        slug: 'event-works-entertainment',
        description: 'Celebration decorations, private house party chefs, and bartenders.',
        icon: 'sparkles',
        sortOrder: 5,
        price: 799,
        durationHours: 4,
        minimumBookingDuration: 2,
        subcategories: [
            { name: 'Marriage Anniversary Decoration', slug: 'marriage-anniversary-decoration', description: 'Custom floral and lighting decor for anniversaries.' },
            { name: 'Birthday Decoration', slug: 'birthday-decoration', description: 'Balloon, backdrop, and themed birthday decorations.' },
            { name: 'Retirement Celebration Decoration', slug: 'retirement-celebration-decoration', description: 'Elegant celebration setup for retirement milestones.' },
            { name: 'Promotion Celebration Decoration', slug: 'promotion-celebration-decoration', description: 'Festive home/office decor for career celebrations.' },
            { name: 'Family Get-Together Decoration', slug: 'family-get-together-decoration', description: 'Warm setup for family reunions and gatherings.' },
            { name: 'Private House Party Chef', slug: 'private-house-party-chef', description: 'Experienced chef for home parties and family dinners.' },
            { name: 'Private House Party Bartender', slug: 'private-house-party-bartender', description: 'Professional bartender for mocktails and house events.' },
        ],
    },
    {
        name: 'Other Services',
        slug: 'other-services',
        description: 'Friendly indoor and outdoor games companions for all ages.',
        icon: 'game-controller',
        sortOrder: 6,
        price: 350,
        durationHours: 2,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Indoor Games Companion — Carrom, Ludo, etc.', slug: 'indoor-games-companion', description: 'Engaging companion for board and indoor games.' },
            { name: 'Outdoor Games Companion — Cricket, Badminton, etc.', slug: 'outdoor-games-companion', description: 'Active partner for cricket, badminton, and outdoor sports.' },
        ],
    },
];

/**
 * Idempotently upserts the 6 client service categories and their subcategories
 * without deleting existing categories or creating duplicates.
 */
export async function seedClientCategories() {
    const results = [];
    for (const cat of CLIENT_SERVICE_CATEGORIES) {
        const doc = await ServiceCategory.findOneAndUpdate(
            { slug: cat.slug },
            {
                $set: {
                    name: cat.name,
                    description: cat.description,
                    icon: cat.icon,
                    sortOrder: cat.sortOrder,
                    price: cat.price,
                    durationHours: cat.durationHours,
                    minimumBookingDuration: cat.minimumBookingDuration,
                    subcategories: cat.subcategories,
                    status: 'ACTIVE',
                    isActive: true,
                    deletedAt: null,
                },
                $setOnInsert: {
                    slug: cat.slug,
                    defaultCommission: 10,
                },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        for (const subcategory of cat.subcategories) {
            const name = subcategory.name.trim().replace(/\s+/g, ' ');
            await ServiceSubcategory.updateOne(
                { categoryId: doc._id, normalizedName: name.toLowerCase() },
                {
                    $setOnInsert: {
                        categoryId: doc._id,
                        name,
                        normalizedName: name.toLowerCase(),
                        slug: subcategory.slug,
                        description: subcategory.description,
                        status: 'ACTIVE',
                        isActive: true,
                        deletedAt: null,
                    },
                },
                { upsert: true }
            );
        }
        results.push({ slug: doc.slug, id: String(doc._id), subcategoriesCount: doc.subcategories?.length || 0 });
    }
    return results;
}

// Run directly when invoked via CLI
const isDirectRun = process.argv[1] && process.argv[1].endsWith('seedClientCategories.js');
if (isDirectRun) {
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
    const dbName = process.env.MONGODB_DB_NAME || undefined;
    if (!mongoUri) {
        console.error('Missing MONGO_URI or MONGODB_URI in environment.');
        process.exit(1);
    }
    mongoose
        .connect(mongoUri, dbName ? { dbName } : {})
        .then(async () => {
            const seeded = await seedClientCategories();
            console.log('Seeded client service categories:', JSON.stringify(seeded, null, 2));
            await mongoose.disconnect();
            process.exit(0);
        })
        .catch((err) => {
            console.error('Seed failed:', err);
            process.exit(1);
        });
}
