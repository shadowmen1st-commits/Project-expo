import dotenv from 'dotenv';
import mongoose from 'mongoose';
import ServiceCategory from '../models/ServiceCategory.js';
import ServiceSubcategory from '../models/ServiceSubcategory.js';

dotenv.config();

const slugify = (value) =>
    value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subcategory';

export async function migrateServiceSubcategories() {
    const categories = await ServiceCategory.find({
        'subcategories.0': { $exists: true },
    }).select('_id subcategories');
    let migrated = 0;
    let skipped = 0;

    for (const category of categories) {
        for (const legacySubcategory of category.subcategories || []) {
            const name = String(legacySubcategory.name || '').trim().replace(/\s+/g, ' ');
            if (!name) {
                skipped++;
                continue;
            }
            const normalizedName = name.toLowerCase();
            const result = await ServiceSubcategory.updateOne(
                { categoryId: category._id, normalizedName },
                {
                    $setOnInsert: {
                        categoryId: category._id,
                        name,
                        normalizedName,
                        slug: legacySubcategory.slug || slugify(name),
                        description: String(legacySubcategory.description || '').trim(),
                        status: 'ACTIVE',
                        isActive: true,
                    },
                },
                { upsert: true }
            );
            if (result.upsertedCount) migrated++;
            else skipped++;
        }
    }

    return { categoriesScanned: categories.length, migrated, skipped };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('migrateServiceSubcategories.js');
if (isDirectRun) {
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!mongoUri) {
        console.error('Missing MONGO_URI or MONGODB_URI in environment.');
        process.exit(1);
    }

    try {
        await mongoose.connect(mongoUri, {
            dbName: process.env.MONGODB_DB_NAME || undefined,
        });
        const result = await migrateServiceSubcategories();
        console.log('Legacy subcategory migration complete:', result);
    } catch (error) {
        console.error('Legacy subcategory migration failed:', error);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}
