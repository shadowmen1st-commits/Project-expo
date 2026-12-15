import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { connectDB } from '../src/config/db.js';
import User from '../src/models/User.js';

dotenv.config();

const isApply = process.argv.includes('--apply');

async function run() {
    await connectDB();

    const superAdmins = await User.find({ role: 'SUPER_ADMIN' })
        .select('_id name email role status')
        .lean();
    const existingAdminsCount = await User.countDocuments({ role: 'ADMIN' });

    console.log(JSON.stringify({
        mode: isApply ? 'APPLY' : 'DRY_RUN',
        existingAdminCount: existingAdminsCount,
        superAdminCount: superAdmins.length,
        superAdmins: superAdmins.map((u) => ({ id: String(u._id), email: u.email, status: u.status })),
    }, null, 2));

    if (isApply && superAdmins.length > 0) {
        const result = await User.updateMany(
            { role: 'SUPER_ADMIN' },
            { $set: { role: 'ADMIN' } }
        );
        console.log(JSON.stringify({
            migratedCount: result.modifiedCount,
            matchedCount: result.matchedCount,
        }, null, 2));
    }

    await mongoose.disconnect();
}

run().catch(async (err) => {
    console.error('Migration failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});
