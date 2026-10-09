/**
 * T-08 verification: Query the BookingLocation collection (correct collection)
 * to confirm location pings created during the test are persisted in DB.
 */
import dotenv from 'dotenv';
dotenv.config({ path: '../.env' });
import mongoose from 'mongoose';
import BookingLocation from '../src/models/BookingLocation.js';
import WorkerProfile from '../src/models/WorkerProfile.js';

async function check() {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hyperlocal_db');
    const total = await BookingLocation.countDocuments();
    const latest = await BookingLocation.findOne().sort({ createdAt: -1 });
    console.log(`BookingLocation collection: ${total} total documents`);
    if (latest) {
        console.log('Most recent ping:');
        console.log(`  bookingId : ${latest.bookingId}`);
        console.log(`  latitude  : ${latest.latitude}`);
        console.log(`  longitude : ${latest.longitude}`);
        console.log(`  accuracy  : ${latest.accuracy}`);
        console.log(`  createdAt : ${latest.createdAt}`);
    }
    // Check WorkerProfile location was updated
    const profile = await WorkerProfile.findOne().sort({ updatedAt: -1 });
    if (profile?.location?.coordinates) {
        console.log(`\nLatest WorkerProfile location: lng=${profile.location.coordinates[0]}, lat=${profile.location.coordinates[1]}`);
        console.log(`  updatedAt: ${profile.updatedAt}`);
    }
    await mongoose.disconnect();
}
check().catch(console.error);
