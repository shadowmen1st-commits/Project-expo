import dotenv from 'dotenv';
import mongoose from 'mongoose';
import EmergencyContact from '../models/EmergencyContact.js';

dotenv.config();

// Verified official national emergency numbers (India)
export const OFFICIAL_EMERGENCY_CONTACTS = [
    {
        category: 'AMBULANCE',
        displayName: 'Ambulance',
        contactNumber: '102',
        description: 'Medical emergency ambulance helpline',
        isActive: true,
        sortOrder: 1,
    },
    {
        category: 'POLICE',
        displayName: 'Police',
        contactNumber: '112',
        description: 'National emergency police helpline',
        isActive: true,
        sortOrder: 2,
    },
    {
        category: 'FIRST_AID',
        displayName: 'First Aid & Medical Response',
        contactNumber: '108',
        description: '24/7 emergency medical & trauma response',
        isActive: true,
        sortOrder: 3,
    },
    {
        category: 'WOMEN_SAFETY',
        displayName: 'Women Safety Helpline',
        contactNumber: '1091',
        description: '24/7 Women safety emergency helpline',
        isActive: true,
        sortOrder: 4,
    },
];

export async function seedEmergencyContacts() {
    const results = [];
    for (const item of OFFICIAL_EMERGENCY_CONTACTS) {
        const doc = await EmergencyContact.findOneAndUpdate(
            { category: item.category },
            { $setOnInsert: item },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        results.push({ category: doc.category, displayName: doc.displayName, contactNumber: doc.contactNumber, isActive: doc.isActive });
    }
    return results;
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seedEmergencyContacts.js');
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
            const seeded = await seedEmergencyContacts();
            console.log('Seeded emergency contacts:', JSON.stringify(seeded, null, 2));
            await mongoose.disconnect();
            process.exit(0);
        })
        .catch((err) => {
            console.error('Seed failed:', err);
            process.exit(1);
        });
}
