import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import User from '../models/User.js';
import { hashPassword } from '../utils/authUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function resetAdmin() {
    const mongoUri = process.env.MONGODB_URI;
    const dbName = process.env.MONGODB_DB_NAME || undefined;
    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@test.com').trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD;
    const adminName = process.env.ADMIN_NAME || 'System Admin';

    if (!mongoUri) {
        console.error('Error: MONGODB_URI is not defined.');
        process.exit(1);
    }

    if (!adminPassword || adminPassword.length < 8) {
        console.error('Error: ADMIN_PASSWORD environment variable must be set (min 8 characters).');
        process.exit(1);
    }

    try {
        await mongoose.connect(mongoUri, dbName ? { dbName } : {});
        const passwordHash = await hashPassword(adminPassword);

        const existing = await User.findOne({ email: adminEmail }).select('+passwordHash');
        if (existing) {
            existing.passwordHash = passwordHash;
            existing.role = 'ADMIN';
            existing.status = 'ACTIVE';
            existing.failedLoginAttempts = 0;
            existing.lockedUntil = undefined;
            if (!existing.name) existing.name = adminName;
            await existing.save();
            console.log(`Updated admin account (${existing.email}) with role=${existing.role}, status=${existing.status}.`);
        } else {
            const created = await User.create({
                name: adminName,
                email: adminEmail,
                passwordHash,
                role: 'ADMIN',
                status: 'ACTIVE',
                emailVerified: true,
            });
            console.log(`Created admin account (${created.email}) with role=${created.role}, status=${created.status}.`);
        }
    } catch (error) {
        console.error('Failed to reset admin account:', error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

resetAdmin();
