import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../src/config/db.js';
import Booking from '../src/models/Booking.js';
import WalletLedger from '../src/models/WalletLedger.js';
import LedgerPostingService from '../src/services/payments/LedgerPostingService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const isApply = process.argv.includes('--apply');

async function main() {
    if (isApply && process.env.APP_ENV !== 'staging' && process.env.NODE_ENV !== 'production') {
        throw new Error('Refusing --apply outside staging/production environment.');
    }

    await connectDB();
    try {
        const allCompleted = await Booking.find({ status: 'COMPLETED' }).lean();
        const eligible = [];
        let alreadyCredited = 0;
        let ineligibleSkipped = 0;

        for (const booking of allCompleted) {
            const isEligiblePayment =
                ['PAID', 'CAPTURED'].includes(booking.paymentStatus) &&
                booking.paymentMethod !== 'CASH' &&
                !['FROZEN', 'REFUNDED'].includes(booking.escrowStatus);

            if (!isEligiblePayment) {
                ineligibleSkipped += 1;
                continue;
            }

            const existing = await WalletLedger.findOne({
                bookingId: booking._id,
                transactionType: { $in: ['BOOKING_COMPLETION_ALLOCATION', 'WORKER_EARNING', 'ESCROW_RELEASE'] },
            }).lean();

            if (existing) {
                alreadyCredited += 1;
                continue;
            }

            const gross = Number(booking.totalAmountPaise || 0);
            const commission = Number(booking.platformFeePaise || 0);
            const net = Number(booking.workerEarningPaise ?? Math.max(0, gross - commission));

            eligible.push({
                bookingNumber: booking.bookingNumber || String(booking._id),
                bookingId: String(booking._id),
                workerId: String(booking.workerId),
                paymentStatus: booking.paymentStatus,
                escrowStatus: booking.escrowStatus,
                grossAmountPaise: gross,
                commissionPaise: commission,
                workerEarningPaise: net,
            });
        }

        console.log(`\nDRY_RUN=${!isApply} TOTAL_COMPLETED=${allCompleted.length} ALREADY_CREDITED=${alreadyCredited} INELIGIBLE_SKIPPED=${ineligibleSkipped} MISSING_ALLOCATIONS=${eligible.length}`);
        console.table(eligible);

        if (isApply && eligible.length > 0) {
            for (const item of eligible) {
                const bookingDoc = await Booking.findById(item.bookingId);
                if (!bookingDoc) continue;
                await LedgerPostingService.postBookingCompletionAllocation(
                    bookingDoc,
                    { userId: bookingDoc.customerId, role: 'SYSTEM_RECONCILIATION' },
                    { requestId: `reconcile-${item.bookingId}` }
                );
                console.log(`CREDITED booking=${item.bookingNumber} worker=${item.workerId} netPaise=${item.workerEarningPaise}`);
            }
        }
    } finally {
        await disconnectDB();
    }
}

main().catch((err) => {
    console.error('Reconciliation failed:', err.message);
    process.exit(1);
});
