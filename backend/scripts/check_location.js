import mongoose from 'mongoose';
import Booking from '../src/models/Booking.js';
import dotenv from 'dotenv';

dotenv.config({ path: '../.env' });

async function checkLocation() {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hyperlocal_db');
    const workerId = '6ac92416ee38f88ebf0548a3'; // Need to fetch latest booking dynamically
    
    // Just fetch the most recent booking
    const booking = await Booking.findOne().sort({ createdAt: -1 });
    console.log(`Booking ID: ${booking._id}`);
    console.log(`Status: ${booking.bookingStatus}`);
    console.log(`Worker Location: ${JSON.stringify(booking.workerLocation)}`);
    console.log(`Location History Count: ${booking.locationHistory?.length || 0}`);
    
    if (booking.locationHistory?.length > 0) {
        console.log(`Latest History Entry: ${JSON.stringify(booking.locationHistory[booking.locationHistory.length - 1])}`);
    }

    await mongoose.disconnect();
}

checkLocation().catch(console.error);
