import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Booking from '../src/models/Booking.js';
import User from '../src/models/User.js';

dotenv.config();

const args = process.argv.slice(2);
const getArg = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
};

const bookingId = getArg('--booking-id');
const workerName = getArg('--worker-name');
const customerTotalPaise = getArg('--customer-total-paise');
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
}

async function main() {
    await mongoose.connect(uri, dbName ? { dbName } : undefined);

    let bookings = [];
    if (bookingId) {
        if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new Error('Invalid booking ID.');
        const booking = await Booking.findById(bookingId).lean();
        bookings = booking ? [booking] : [];
    } else {
        if (!workerName && !customerTotalPaise) {
            console.error('Usage: node scripts/diagnoseBookingAmountBreakdown.js --worker-name <name> --customer-total-paise <64900>');
            process.exit(1);
        }
        let workerIds = null;
        if (workerName) {
            const escaped = workerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const users = await User.find({ name: { $regex: `^${escaped}$`, $options: 'i' } }, { _id: 1 }).lean();
            workerIds = users.map((user) => user._id);
        }
        const query = {};
        if (workerIds) query.workerId = { $in: workerIds };
        if (customerTotalPaise) {
            if (!/^\d+$/.test(customerTotalPaise)) throw new Error('customer-total-paise must be an integer.');
            query.$or = [
                { 'pricingSnapshot.customerTotalPaise': Number(customerTotalPaise) },
                { totalAmount: Number(customerTotalPaise) },
            ];
        }
        bookings = await Booking.find(query).sort({ updatedAt: -1 }).limit(20).lean();
    }

    console.log(JSON.stringify(bookings.map((booking) => {
        const snapshot = booking.pricingSnapshot || {};
        const baseAmountPaise = snapshot.baseAmountPaise ?? booking.baseAmount ?? 0;
        const platformFeePaise = snapshot.platformFeeAmountPaise ?? booking.platformFee ?? 0;
        const taxAmountPaise = snapshot.taxAmountPaise ?? booking.taxAmount ?? 0;
        const discountAmountPaise = snapshot.discountAmountPaise ?? booking.discountAmount ?? 0;
        const customerTotalPaise = snapshot.customerTotalPaise ?? booking.totalAmount ?? 0;
        const commissionAmountPaise = snapshot.commissionAmountPaise ?? booking.commissionAmount ?? 0;
        const workerPayoutPaise = snapshot.workerEarningPaise ?? booking.workerEarning ?? 0;
        return {
            bookingId: String(booking._id),
            workerIdMatch: true,
            baseAmountPaise,
            platformFeePaise,
            taxAmountPaise,
            discountAmountPaise,
            customerTotalPaise,
            commissionAmountPaise,
            workerPayoutPaise,
            differencePaise: customerTotalPaise - workerPayoutPaise - commissionAmountPaise,
            snapshotFormulaValid:
                baseAmountPaise + platformFeePaise + taxAmountPaise - discountAmountPaise === customerTotalPaise
                && baseAmountPaise === workerPayoutPaise + commissionAmountPaise,
        };
    })));
}

main()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });
