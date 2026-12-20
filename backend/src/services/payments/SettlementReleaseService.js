import WorkerEarning from '../../models/WorkerEarning.js';
import LedgerPostingService from './LedgerPostingService.js';
import DisputeCase from '../../models/DisputeCase.js';
import Booking from '../../models/Booking.js';
import config from '../../config/env.js';

export class SettlementReleaseService {
    /**
     * Sweep pending earnings that are eligible for release and move them to AVAILABLE.
     */
    static async releaseEligibleEarnings(requestMeta = {}) {
        const now = new Date();
        const holdHours = Math.max(0, Number(config.PAYMENT_SETTLEMENT_HOLD_HOURS ?? 0));
        const query = {
            status: 'PENDING',
            ...(holdHours > 0 ? { availableAt: { $lte: now } } : {}),
        };
        if (requestMeta.workerId) query.workerId = requestMeta.workerId;
        const pendingEarnings = await WorkerEarning.find(query);

        let processedCount = 0;
        let totalReleasedAmount = 0;

        for (const earning of pendingEarnings) {
            try {
                const booking = await Booking.findById(earning.bookingId)
                    .select('bookingStatus escrowStatus paymentStatus')
                    .lean();
                if (
                    !booking ||
                    ['DISPUTED', 'CANCELLED', 'REFUNDED'].includes(booking.bookingStatus) ||
                    booking.escrowStatus === 'FROZEN' ||
                    !['PAID', 'CAPTURED'].includes(booking.paymentStatus)
                ) {
                    continue;
                }

                // Check if there is an active dispute case for this booking
                const hasActiveDispute = await DisputeCase.exists({
                    bookingId: earning.bookingId,
                    status: { $in: ['OPEN', 'UNDER_REVIEW', 'EVIDENCE_REQUIRED', 'CUSTOMER_RESPONSE_REQUIRED', 'WORKER_RESPONSE_REQUIRED', 'RESOLUTION_PENDING'] },
                });
                if (hasActiveDispute) {
                    console.log(`Skipping settlement release for earning ${earning.earningNumber} due to active dispute.`);
                    continue;
                }

                const res = await LedgerPostingService.postSettlementRelease(earning, requestMeta);
                if (res) {
                    await Booking.findByIdAndUpdate(earning.bookingId, { escrowStatus: 'RELEASED' });
                    processedCount++;
                    totalReleasedAmount += earning.amountPaise;
                }
            } catch (err) {
                console.error(`Failed to release earning ${earning.earningNumber}:`, err);
                // Continue with next earning to prevent single-failure blocking
            }
        }

        return {
            processedCount,
            totalReleasedAmount,
        };
    }
}

export default SettlementReleaseService;
