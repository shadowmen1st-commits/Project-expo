import dotenv from 'dotenv';
import mongoose from 'mongoose';
import WorkerPayout from '../src/models/WorkerPayout.js';
import WorkerPayoutAccount from '../src/models/WorkerPayoutAccount.js';
import AuditLog from '../src/models/AuditLog.js';

dotenv.config();

const args = process.argv.slice(2);
const getArg = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
};

const payoutId = getArg('--payout-id');
const requestId = getArg('--request-id');
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
}
if (!payoutId && !requestId) {
    console.error('Usage: node scripts/diagnosePayoutAccount.js --payout-id <id> | --request-id <REQ-ID>');
    process.exit(1);
}

async function main() {
    await mongoose.connect(uri, dbName ? { dbName } : undefined);

    let payout = null;
    if (payoutId) {
        if (!mongoose.Types.ObjectId.isValid(payoutId)) {
            throw new Error('Invalid payout ID.');
        }
        payout = await WorkerPayout.findById(payoutId, { payoutAccountId: 1, workerId: 1 }).lean();
    } else {
        const audit = await AuditLog.findOne(
            { requestId, resourceType: 'WorkerPayout' },
            { resourceId: 1 },
        ).lean();
        if (audit && mongoose.Types.ObjectId.isValid(audit.resourceId)) {
            payout = await WorkerPayout.findById(audit.resourceId, { payoutAccountId: 1, workerId: 1 }).lean();
        }
    }

    if (!payout) {
        console.log(JSON.stringify({ payoutRequestId: payoutId || null, payoutAccountId: null, workerIdMatch: null, accountStatus: null, verificationStatus: null, validationStatus: null }));
        return;
    }

    const account = await WorkerPayoutAccount.findById(
        payout.payoutAccountId,
        { workerId: 1, status: 1, verificationStatus: 1, validationStatus: 1 },
    ).lean();

    console.log(JSON.stringify({
        payoutRequestId: String(payout._id),
        payoutAccountId: account ? String(account._id) : null,
        workerIdMatch: account ? String(account.workerId) === String(payout.workerId) : null,
        accountStatus: account?.status || null,
        verificationStatus: account?.verificationStatus || null,
        validationStatus: account?.validationStatus || null,
    }));
}

main()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });
