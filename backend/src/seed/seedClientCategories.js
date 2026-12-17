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
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'MCD Office Assistance', slug: 'mcd-office-assistance', description: 'Municipal corporation paperwork and queue assistance.' },
            { name: 'Document Submission at Government Offices', slug: 'document-submission-gov', description: 'Submitting forms and documents at government counters.' },
            { name: 'RTO Office Assistance', slug: 'rto-office-assistance', description: 'RTO registration, license, and counter assistance.' },
            { name: 'Electricity Bill Office Assistance', slug: 'electricity-bill-office-assistance', description: 'Electricity board office visits and bill inquiries.' },
            { name: 'Banking Assistance', slug: 'banking-assistance', description: 'Bank branch queue, passbook, and form assistance.' },
            { name: 'Other Government Office Assistance', slug: 'other-government-office-assistance', description: 'General government office errands and follow-ups.' },
        ],
    },
    {
        name: 'Personal Assistance',
        slug: 'personal-assistance',
        description: 'Trusted companions for walks, shopping, temple visits, and travel.',
        icon: 'walk',
        sortOrder: 2,
        price: 350,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Morning Walk Companion', slug: 'morning-walk-companion', description: 'Friendly companion for safe morning walks.' },
            { name: 'Shopping Assistance', slug: 'shopping-assistance', description: 'Helping carry bags and assist during shopping trips.' },
            { name: 'Temple Visit Assistance', slug: 'temple-visit-assistance', description: 'Respectful assistance for temple visits and darshan.' },
            { name: 'Personal Guide Assistance', slug: 'personal-guide-assistance', description: 'Local city guidance and route accompaniment.' },
            { name: 'Market Visit Companion with Family or Loved Ones', slug: 'market-visit-companion', description: 'Accompanying family members on local market visits.' },
            { name: 'Male/Female Companion for Intercity Travel with Family or Loved Ones', slug: 'intercity-travel-companion', description: 'Dedicated travel companion for intercity trips with family.' },
        ],
    },
    {
        name: 'Medical Assistance',
        slug: 'medical-assistance',
        description: 'Non-clinical hospital queue, billing, medicine, and report assistance.',
        icon: 'medkit',
        sortOrder: 3,
        price: 450,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Hospital Queue Assistance', slug: 'hospital-queue-assistance', description: 'Waiting in OPD/registration queues at hospitals.' },
            { name: 'Hospital Billing Assistance', slug: 'hospital-billing-assistance', description: 'Assisting with hospital billing counters and paperwork.' },
            { name: 'Hospital Visit and Other Assistance', slug: 'hospital-visit-assistance', description: 'General non-clinical accompaniment during hospital visits.' },
            { name: 'Medicine Search and Collection', slug: 'medicine-search-collection', description: 'Locating and picking up prescribed medicines.' },
            { name: 'Medical Report Collection', slug: 'medical-report-collection', description: 'Collecting lab and diagnostic reports.' },
            { name: 'Emergency Assistance at Home', slug: 'emergency-assistance-home', description: 'Coordinating urgent non-clinical support at home (call 112 for medical emergencies).' },
        ],
    },
    {
        name: 'Care & Compassion',
        slug: 'care-and-compassion',
        description: 'Elderly care, school drop/pickup, drivers, and home care support.',
        icon: 'heart',
        sortOrder: 4,
        price: 499,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Elderly Care Assistance', slug: 'elderly-care-assistance', description: 'Compassionate daily assistance for senior citizens.' },
            { name: 'Full-Time Elderly Care', slug: 'full-time-elderly-care', description: 'Extended full-time elderly care support.' },
            { name: 'Children School Drop & Pickup', slug: 'children-school-drop-pickup', description: 'Safe school drop-off and pickup accompaniment.' },
            { name: 'Instant Car Driver', slug: 'instant-car-driver', description: 'On-demand personal car driver.' },
            { name: 'Truck Driver', slug: 'truck-driver', description: 'Licensed commercial truck driver.' },
            { name: 'House Care – Male/Female', slug: 'house-care-male-female', description: 'Reliable male or female house care assistance.' },
            { name: 'House Care by Hours', slug: 'house-care-hours', description: 'Flexible hourly house care support.' },
            { name: 'House Care by Weeks', slug: 'house-care-weeks', description: 'Weekly house care support.' },
            { name: 'House Care by Months', slug: 'house-care-months', description: 'Monthly house care support.' },
            { name: 'Drain Cleaning', slug: 'drain-cleaning', description: 'Household drain cleaning and maintenance.' },
            { name: 'Dishwashing', slug: 'dishwashing', description: 'Kitchen dishwashing and cleanup.' },
        ],
    },
    {
        name: 'Events & Entertainment',
        slug: 'events-and-entertainment',
        description: 'Celebration decorations and private house party staffing.',
        icon: 'sparkles',
        sortOrder: 5,
        price: 599,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Marriage Anniversary Decoration', slug: 'marriage-anniversary-decoration', description: 'Home decoration for marriage anniversaries.' },
            { name: 'Birthday Decoration', slug: 'birthday-decoration', description: 'Balloon and theme decoration for birthdays.' },
            { name: 'Retirement Celebration Decoration', slug: 'retirement-celebration-decoration', description: 'Decoration for retirement celebrations.' },
            { name: 'Promotion Celebration Decoration', slug: 'promotion-celebration-decoration', description: 'Decoration for promotion celebrations.' },
            { name: 'Family Get-Together Decoration', slug: 'family-get-together-decoration', description: 'Decoration for family gatherings.' },
            { name: 'Private House Party – Chef', slug: 'private-house-party-chef', description: 'Private chef for house parties.' },
            { name: 'Private House Party – Bartender', slug: 'private-house-party-bartender', description: 'Private bartender for house parties.' },
        ],
    },
    {
        name: 'Games & Companionship',
        slug: 'games-and-companionship',
        description: 'Indoor and outdoor games companions.',
        icon: 'game-controller',
        sortOrder: 6,
        price: 299,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Indoor Games Companion', slug: 'indoor-games-companion', description: 'Friendly companion for indoor games.' },
            { name: 'Carrom Companion', slug: 'carrom-companion', description: 'Carrom partner and companion.' },
            { name: 'Ludo Companion', slug: 'ludo-companion', description: 'Ludo partner and companion.' },
            { name: 'Other Indoor Games', slug: 'other-indoor-games', description: 'Companion for chess, cards, and other indoor games.' },
            { name: 'Outdoor Games Companion', slug: 'outdoor-games-companion', description: 'Friendly companion for outdoor sports.' },
            { name: 'Cricket Companion', slug: 'cricket-companion', description: 'Cricket practice and match companion.' },
            { name: 'Badminton Companion', slug: 'badminton-companion', description: 'Badminton partner and companion.' },
            { name: 'Other Outdoor Games', slug: 'other-outdoor-games', description: 'Companion for other outdoor games.' },
        ],
    },
    {
        name: 'Emergency & Safety',
        slug: 'emergency-and-safety',
        description: 'Lawful coordination and assistance with official emergency services (call 112 for immediate emergencies).',
        icon: 'shield-checkmark',
        sortOrder: 7,
        price: 499,
        durationHours: 1,
        minimumBookingDuration: 1,
        subcategories: [
            { name: 'Ambulance Assistance', slug: 'ambulance-assistance', description: 'Lawful coordination with local ambulance services (call 112 in emergencies).' },
            { name: 'Police Assistance', slug: 'police-assistance', description: 'Lawful coordination and accompaniment to official police services (call 112 in emergencies).' },
            { name: 'Fire Emergency Assistance', slug: 'fire-emergency-assistance', description: 'Lawful coordination with official fire services (call 112 in emergencies).' },
            { name: 'Women Safety Assistance', slug: 'women-safety-assistance', description: 'Safe accompaniment and lawful coordination with official emergency services (112).' },
        ],
    },
];

export async function seedClientCategories() {
    const activeSlugs = CLIENT_SERVICE_CATEGORIES.map((c) => c.slug);
    await ServiceCategory.updateMany(
        { slug: { $nin: activeSlugs } },
        { $set: { isActive: false } }
    );

    const activeSubSlugs = [];
    for (const cat of CLIENT_SERVICE_CATEGORIES) {
        const categoryDoc = await ServiceCategory.findOneAndUpdate(
            { slug: cat.slug },
            {
                $set: {
                    name: cat.name,
                    slug: cat.slug,
                    description: cat.description,
                    icon: cat.icon,
                    sortOrder: cat.sortOrder,
                    price: cat.price,
                    durationHours: cat.durationHours,
                    minimumBookingDuration: cat.minimumBookingDuration,
                    isActive: true,
                },
            },
            { upsert: true, new: true }
        );

        for (let i = 0; i < cat.subcategories.length; i += 1) {
            const sub = cat.subcategories[i];
            activeSubSlugs.push(sub.slug);
            await ServiceSubcategory.findOneAndUpdate(
                { slug: sub.slug },
                {
                    $set: {
                        categoryId: categoryDoc._id,
                        name: sub.name,
                        normalizedName: sub.name.trim().toLowerCase(),
                        slug: sub.slug,
                        description: sub.description,
                        sortOrder: i + 1,
                        isActive: true,
                    },
                },
                { upsert: true, new: true }
            );
        }
    }

    await ServiceSubcategory.updateMany(
        { slug: { $nin: activeSubSlugs } },
        { $set: { isActive: false } }
    );
}

if (process.argv[1]?.endsWith('seedClientCategories.js')) {
    const uri = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/shadowmen_dev';
    mongoose.connect(uri)
        .then(async () => {
            await seedClientCategories();
            console.log('SHADOWMEN categories & subcategories seeded.');
            await mongoose.disconnect();
        })
        .catch(async (err) => {
            console.error('Seed failed:', err.message);
            await mongoose.disconnect().catch(() => {});
            process.exit(1);
        });
}
