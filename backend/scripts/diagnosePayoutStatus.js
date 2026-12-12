import dotenv from 'dotenv';
import mongoose from 'mongoose';
import WorkerPayout from '../src/models/WorkerPayout.js';
import User from '../src/models/User.js';

dotenv.config();

const args = process.argv.slice(2);
const getArg = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
};

const payoutId = getArg('--payout-id');
const workerName = getArg('--worker-name');
const amountPaise = getArg('--amount-paise');
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
}

async function main() {
    await mongoose.connect(uri, dbName ? { dbName } : undefined);

    let payouts = [];
    if (payoutId) {
        if (!mongoose.Types.ObjectId.isValid(payoutId)) throw new Error('Invalid payout ID.');
        const payout = await WorkerPayout.findById(payoutId).lean();
        payouts = payout ? [payout] : [];
    } else {
        if (!workerName && !amountPaise) {
            console.error('Usage: node scripts/diagnosePayoutStatus.js --payout-id <id> | --worker-name <name> --amount-paise <13500>');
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
        if (amountPaise) {
            if (!/^\d+$/.test(amountPaise)) throw new Error('amount-paise must be an integer.');
            query.amountPaise = Number(amountPaise);
        }
        payouts = await WorkerPayout.find(query)
            .sort({ updatedAt: -1 })
            .limit(20)
            .lean();
    }

    const results = payouts.map((payout) => {
        const metadata = payout.metadata && typeof payout.metadata === 'object' ? payout.metadata : {};
        return {
            payoutRequestId: String(payout._id),
            status: payout.status,
            providerStatus: payout.providerStatus || null,
            providerPayoutIdPresent: Boolean(payout.providerPayoutId),
            manualPayment: metadata.manualPayment === true,
            processedAt: payout.processedAt ? new Date(payout.processedAt).toISOString() : null,
            ledgerProcessedTransactionPresent: Boolean(payout.ledgerProcessedTransactionId),
        };
    });

    console.log(JSON.stringify(results));
}

main()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });
