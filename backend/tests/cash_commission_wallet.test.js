process.env.NODE_ENV = 'test';
process.env.PAYMENT_PROVIDER_MODE = 'mock';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import {
    startReplicaSetTestEnvironment,
    stopTestEnvironment,
    createTestApp,
} from './helpers/testEnvironment.js';
import {
    createCustomer,
    createApprovedWorker,
    createServiceCategory,
    authHeaderFor,
} from './helpers/testFixtures.js';
import Booking from '../src/models/Booking.js';
import WorkerWallet from '../src/models/WorkerWallet.js';
import WorkerEarning from '../src/models/WorkerEarning.js';
import DisputeCase from '../src/models/DisputeCase.js';
import PayoutPolicy from '../src/models/PayoutPolicy.js';
import WorkerPayoutAccount from '../src/models/WorkerPayoutAccount.js';
import PayoutAccountService from '../src/services/payments/PayoutAccountService.js';
import LedgerPostingService from '../src/services/payments/LedgerPostingService.js';
import SettlementReleaseService from '../src/services/payments/SettlementReleaseService.js';
import LedgerReconciliationService from '../src/services/payments/LedgerReconciliationService.js';

function makeCashBooking({ customerId, workerId, categoryId, basePaise = 10000, commissionPaise = 2500 }) {
    const netPaise = basePaise - commissionPaise;
    return new Booking({
        bookingNumber: `CASH-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        customerId,
        workerId,
        serviceCategoryId: categoryId,
        serviceAddress: 'Rajouri Garden, New Delhi',
        scheduledStart: new Date(Date.now() + 3600000),
        scheduledEnd: new Date(Date.now() + 7200000),
        durationMinutes: 60,
        pricingType: 'HOURLY',
        paymentMethod: 'CASH',
        paymentMethodSelected: true,
        paymentStatus: 'PAID',
        bookingStatus: 'COMPLETED',
        status: 'COMPLETED',
        baseAmount: basePaise,
        platformFee: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: basePaise,
        commissionPercentage: 25,
        commissionAmount: commissionPaise,
        workerEarning: netPaise,
        pricingSnapshot: {
            pricingVersion: 1,
            currency: 'INR',
            pricingType: 'HOURLY',
            durationMinutes: 60,
            baseAmountPaise: basePaise,
            platformFeeAmountPaise: 0,
            taxAmountPaise: 0,
            discountAmountPaise: 0,
            customerTotalPaise: basePaise,
            commissionPercentageBps: 2500,
            commissionAmountPaise: commissionPaise,
            workerEarningPaise: netPaise,
        },
    });
}

async function seedAvailableBalance(workerId, amountPaise, key) {
    await LedgerPostingService.postTransaction({
        transactionType: 'TEST_EARNING',
        businessEvent: 'TEST_EARNING',
        workerId,
        idempotencyKey: key,
        description: `Seed ₹${(amountPaise / 100).toFixed(2)} available balance`,
        entries: [
            { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise },
            { code: 'WORKER_EARNINGS_AVAILABLE', ownerType: 'WORKER', ownerId: workerId, direction: 'CREDIT', amountPaise },
        ],
    });
}

async function main() {
    await startReplicaSetTestEnvironment();
    const app = await createTestApp();
    let passed = 0;

    async function runTest(name, fn) {
        await fn();
        passed += 1;
        console.log(`PASS ${name}`);
    }

    try {
        const customer = await createCustomer();
        const category = await createServiceCategory();

        // 1. ₹100 cash booking with ₹100 wallet balance: deduct ₹25
        await runTest('1. ₹100 cash booking with ₹100 wallet balance deducts ₹25', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 10000, `SEED-1-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            const res = await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });
            assert.equal(res.deductedFromWalletPaise, 2500);
            assert.equal(res.outstandingCommissionPaise, 0);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 7500);
            assert.equal(wallet.outstandingCommissionPaise, 0);
        });

        // 2. ₹100 cash booking with ₹10 wallet balance: deduct ₹10, outstanding ₹15
        await runTest('2. ₹100 cash booking with ₹10 wallet balance deducts ₹10 and records ₹15 outstanding', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 1000, `SEED-2-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            const res = await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });
            assert.equal(res.deductedFromWalletPaise, 1000);
            assert.equal(res.outstandingCommissionPaise, 1500);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 0);
            assert.equal(wallet.outstandingCommissionPaise, 1500);
        });

        // 3. ₹100 cash booking with ₹0 wallet balance: outstanding ₹25
        // 4. Future wallet credit recovers outstanding commission first
        await runTest('3 & 4. ₹0 wallet records ₹25 outstanding and future credit recovers it first', async () => {
            const w = await createApprovedWorker({ category });
            const bCash = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            const cashRes = await LedgerPostingService.postCashCompletionAllocation(bCash, { userId: customer._id });
            assert.equal(cashRes.deductedFromWalletPaise, 0);
            assert.equal(cashRes.outstandingCommissionPaise, 2500);

            let wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 0);
            assert.equal(wallet.outstandingCommissionPaise, 2500);

            // Future ₹100 online booking (net ₹75) is completed and released
            const bOnline = await new Booking({
                bookingNumber: `ONL-${Date.now()}`,
                customerId: customer._id,
                workerId: w._id,
                serviceCategoryId: category._id,
                serviceAddress: 'Rajouri Garden, New Delhi',
                scheduledStart: new Date(Date.now() + 3600000),
                scheduledEnd: new Date(Date.now() + 7200000),
                durationMinutes: 60,
                pricingType: 'HOURLY',
                paymentMethod: 'ONLINE',
                paymentMethodSelected: true,
                paymentStatus: 'PAID',
                escrowStatus: 'HELD',
                bookingStatus: 'COMPLETED',
                status: 'COMPLETED',
                baseAmount: 10000,
                platformFee: 0,
                taxAmount: 0,
                discountAmount: 0,
                totalAmount: 10000,
                commissionPercentage: 25,
                commissionAmount: 2500,
                workerEarning: 7500,
                pricingSnapshot: {
                    pricingVersion: 1,
                    currency: 'INR',
                    pricingType: 'HOURLY',
                    durationMinutes: 60,
                    baseAmountPaise: 10000,
                    platformFeeAmountPaise: 0,
                    taxAmountPaise: 0,
                    discountAmountPaise: 0,
                    customerTotalPaise: 10000,
                    commissionPercentageBps: 2500,
                    commissionAmountPaise: 2500,
                    workerEarningPaise: 7500,
                },
            }).save();

            await LedgerPostingService.postTransaction({
                transactionType: 'PAYMENT_CAPTURED',
                businessEvent: 'PAYMENT_CAPTURED',
                bookingId: bOnline._id,
                customerId: customer._id,
                idempotencyKey: `CAP-${bOnline._id}`,
                entries: [
                    { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise: 10000 },
                    { code: 'CUSTOMER_FUNDS_HELD', ownerType: 'SYSTEM', direction: 'CREDIT', amountPaise: 10000 },
                ],
            });
            await LedgerPostingService.postBookingCompletionAllocation(bOnline, { userId: customer._id });
            await WorkerEarning.updateOne({ bookingId: bOnline._id }, { $set: { availableAt: new Date(Date.now() - 1000) } });
            await SettlementReleaseService.releaseEligibleEarnings({ workerId: w._id });
            await LedgerPostingService.syncWorkerWallet(w._id);

            wallet = await WorkerWallet.findOne({ workerId: w._id });
            // ₹75 released minus ₹25 outstanding commission = ₹50 available!
            assert.equal(wallet.outstandingCommissionPaise, 0);
            assert.equal(wallet.availableBalancePaise, 5000);
        });

        // D. Outstanding ₹15, future eligible online earning ₹75 -> ₹15 recovery, ₹60 available
        await runTest('D. Outstanding ₹15 + future ₹75 online earning -> ₹15 recovered, ₹60 available', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 1000, `SEED-D-${w._id}`); // ₹10 available
            const bCash = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();
            await LedgerPostingService.postCashCompletionAllocation(bCash, { userId: customer._id });
            let wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.outstandingCommissionPaise, 1500);
            assert.equal(wallet.availableBalancePaise, 0);

            const bOnline = await new Booking({
                bookingNumber: `ONLD-${Date.now()}`,
                customerId: customer._id,
                workerId: w._id,
                serviceCategoryId: category._id,
                serviceAddress: 'Rajouri Garden, New Delhi',
                scheduledStart: new Date(Date.now() + 3600000),
                scheduledEnd: new Date(Date.now() + 7200000),
                durationMinutes: 60,
                pricingType: 'HOURLY',
                paymentMethod: 'ONLINE',
                paymentMethodSelected: true,
                paymentStatus: 'PAID',
                escrowStatus: 'HELD',
                bookingStatus: 'COMPLETED',
                status: 'COMPLETED',
                baseAmount: 10000,
                platformFee: 0,
                taxAmount: 0,
                discountAmount: 0,
                totalAmount: 10000,
                commissionPercentage: 25,
                commissionAmount: 2500,
                workerEarning: 7500,
                pricingSnapshot: {
                    pricingVersion: 1,
                    currency: 'INR',
                    pricingType: 'HOURLY',
                    durationMinutes: 60,
                    baseAmountPaise: 10000,
                    platformFeeAmountPaise: 0,
                    taxAmountPaise: 0,
                    discountAmountPaise: 0,
                    customerTotalPaise: 10000,
                    commissionPercentageBps: 2500,
                    commissionAmountPaise: 2500,
                    workerEarningPaise: 7500,
                },
            }).save();
            await LedgerPostingService.postTransaction({
                transactionType: 'PAYMENT_CAPTURED',
                businessEvent: 'PAYMENT_CAPTURED',
                bookingId: bOnline._id,
                customerId: customer._id,
                idempotencyKey: `CAPD-${bOnline._id}`,
                entries: [
                    { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise: 10000 },
                    { code: 'CUSTOMER_FUNDS_HELD', ownerType: 'SYSTEM', direction: 'CREDIT', amountPaise: 10000 },
                ],
            });
            await LedgerPostingService.postBookingCompletionAllocation(bOnline, { userId: customer._id });
            await WorkerEarning.updateOne({ bookingId: bOnline._id }, { $set: { availableAt: new Date(Date.now() - 1000) } });
            await SettlementReleaseService.releaseEligibleEarnings({ workerId: w._id });
            await LedgerPostingService.syncWorkerWallet(w._id);

            wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.outstandingCommissionPaise, 0);
            assert.equal(wallet.availableBalancePaise, 6000);
        });

        // 5. Wallet never becomes negative
        await runTest('5. Direct debit exceeding available wallet balance is blocked (never negative)', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 500, `SEED-5-${w._id}`);
            await assert.rejects(
                () => LedgerPostingService.postTransaction({
                    transactionType: 'ADMIN_CORRECTIVE_JOURNAL',
                    businessEvent: 'TEST_OVER_DEBIT',
                    workerId: w._id,
                    idempotencyKey: `OVERDEBIT-${w._id}`,
                    entries: [
                        { code: 'WORKER_EARNINGS_AVAILABLE', ownerType: 'WORKER', ownerId: w._id, direction: 'DEBIT', amountPaise: 1000 },
                        { code: 'PLATFORM_COMMISSION_REVENUE', ownerType: 'SYSTEM', direction: 'CREDIT', amountPaise: 1000 },
                    ],
                }),
                (err) => err.errorCode === 'INSUFFICIENT_WALLET_BALANCE'
            );
            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 500);
        });

        // 6. Duplicate settlement request does not double-deduct
        await runTest('6. Duplicate cash settlement request is idempotent', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 10000, `SEED-6-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            const first = await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });
            const second = await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });
            assert.equal(first.alreadyProcessed, false);
            assert.equal(second.alreadyProcessed, true);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 7500);
        });

        // 7. Two simultaneous cash booking settlements do not overspend wallet balance
        await runTest('7. Concurrent cash settlements never overspend wallet balance', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 3000, `SEED-7-${w._id}`); // ₹30 available
            const b1 = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save(); // ₹25 comm
            const b2 = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save(); // ₹25 comm

            await Promise.all([
                LedgerPostingService.postCashCompletionAllocation(b1, { userId: customer._id }),
                LedgerPostingService.postCashCompletionAllocation(b2, { userId: customer._id }),
            ]);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 0);
            assert.equal(wallet.outstandingCommissionPaise, 2000); // ₹30 + ₹20 = ₹50 total commission
        });

        // F2. Concurrent cash completion requests for the SAME booking settle exactly once
        await runTest('F2. Concurrent cash settlements for same booking settle exactly once', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 10000, `SEED-F2-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            const results = await Promise.all([
                LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id }),
                LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id }),
            ]);
            assert.equal(results.filter((r) => !r.alreadyProcessed).length, 1);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 7500);
            assert.equal(wallet.outstandingCommissionPaise, 0);
        });

        // 8. Online payment commission is not deducted twice
        await runTest('8. Online booking applies 25% commission exactly once', async () => {
            const w = await createApprovedWorker({ category });
            const bOnline = await new Booking({
                bookingNumber: `ONL8-${Date.now()}`,
                customerId: customer._id,
                workerId: w._id,
                serviceCategoryId: category._id,
                serviceAddress: 'Rajouri Garden, New Delhi',
                scheduledStart: new Date(Date.now() + 3600000),
                scheduledEnd: new Date(Date.now() + 7200000),
                durationMinutes: 60,
                pricingType: 'HOURLY',
                paymentMethod: 'ONLINE',
                paymentMethodSelected: true,
                paymentStatus: 'PAID',
                escrowStatus: 'HELD',
                bookingStatus: 'COMPLETED',
                status: 'COMPLETED',
                baseAmount: 10000,
                platformFee: 0,
                taxAmount: 0,
                discountAmount: 0,
                totalAmount: 10000,
                commissionPercentage: 25,
                commissionAmount: 2500,
                workerEarning: 7500,
                pricingSnapshot: {
                    pricingVersion: 1,
                    currency: 'INR',
                    pricingType: 'HOURLY',
                    durationMinutes: 60,
                    baseAmountPaise: 10000,
                    platformFeeAmountPaise: 0,
                    taxAmountPaise: 0,
                    discountAmountPaise: 0,
                    customerTotalPaise: 10000,
                    commissionPercentageBps: 2500,
                    commissionAmountPaise: 2500,
                    workerEarningPaise: 7500,
                },
            }).save();
            await LedgerPostingService.postTransaction({
                transactionType: 'PAYMENT_CAPTURED',
                businessEvent: 'PAYMENT_CAPTURED',
                bookingId: bOnline._id,
                customerId: customer._id,
                idempotencyKey: `CAP8-${bOnline._id}`,
                entries: [
                    { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise: 10000 },
                    { code: 'CUSTOMER_FUNDS_HELD', ownerType: 'SYSTEM', direction: 'CREDIT', amountPaise: 10000 },
                ],
            });
            await LedgerPostingService.postBookingCompletionAllocation(bOnline, { userId: customer._id });
            await LedgerPostingService.syncWorkerWallet(w._id);

            const earningImmediate = await WorkerEarning.findOne({ bookingId: bOnline._id });
            assert.equal(earningImmediate.status, 'AVAILABLE');
            assert.equal(earningImmediate.amountPaise, 7500);

            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.pendingBalancePaise, 0);
            assert.equal(wallet.availableBalancePaise, 7500);
            assert.equal(wallet.outstandingCommissionPaise, 0);
        });

        // 8b. Disputed booking is NOT released automatically on completion allocation
        await runTest('8b. Disputed booking remains PENDING and is not auto-released', async () => {
            const w = await createApprovedWorker({ category });
            const bDisputed = await new Booking({
                bookingNumber: `DISP8B-${Date.now()}`,
                customerId: customer._id,
                workerId: w._id,
                serviceCategoryId: category._id,
                serviceAddress: 'Rajouri Garden, New Delhi',
                scheduledStart: new Date(Date.now() + 3600000),
                scheduledEnd: new Date(Date.now() + 7200000),
                durationMinutes: 60,
                pricingType: 'HOURLY',
                paymentMethod: 'ONLINE',
                paymentMethodSelected: true,
                paymentStatus: 'PAID',
                escrowStatus: 'HELD',
                bookingStatus: 'COMPLETED',
                status: 'COMPLETED',
                baseAmount: 10000,
                platformFee: 0,
                taxAmount: 0,
                discountAmount: 0,
                totalAmount: 10000,
                commissionPercentage: 25,
                commissionAmount: 2500,
                workerEarning: 7500,
                pricingSnapshot: {
                    pricingVersion: 1,
                    currency: 'INR',
                    pricingType: 'HOURLY',
                    durationMinutes: 60,
                    baseAmountPaise: 10000,
                    platformFeeAmountPaise: 0,
                    taxAmountPaise: 0,
                    discountAmountPaise: 0,
                    customerTotalPaise: 10000,
                    commissionPercentageBps: 2500,
                    commissionAmountPaise: 2500,
                    workerEarningPaise: 7500,
                },
            }).save();
            await DisputeCase.create({
                disputeNumber: `DISP-${Date.now()}`,
                bookingId: bDisputed._id,
                customerId: customer._id,
                workerId: w._id,
                openedByType: 'CUSTOMER',
                openedById: customer._id,
                disputeType: 'SERVICE_NOT_PROVIDED',
                reasonCode: 'QUALITY_ISSUE',
                title: 'Disputed work quality',
                description: 'Customer disputed service quality',
                claimedAmountPaise: 10000,
                status: 'OPEN',
            });
            await LedgerPostingService.postTransaction({
                transactionType: 'PAYMENT_CAPTURED',
                businessEvent: 'PAYMENT_CAPTURED',
                bookingId: bDisputed._id,
                customerId: customer._id,
                idempotencyKey: `CAP8B-${bDisputed._id}`,
                entries: [
                    { code: 'PAYMENT_GATEWAY_RECEIVABLE', ownerType: 'SYSTEM', direction: 'DEBIT', amountPaise: 10000 },
                    { code: 'CUSTOMER_FUNDS_HELD', ownerType: 'SYSTEM', direction: 'CREDIT', amountPaise: 10000 },
                ],
            });
            await LedgerPostingService.postBookingCompletionAllocation(bDisputed, { userId: customer._id });
            await LedgerPostingService.syncWorkerWallet(w._id);

            const earningDisputed = await WorkerEarning.findOne({ bookingId: bDisputed._id });
            assert.equal(earningDisputed.status, 'PENDING');
            const wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 0);
            assert.equal(wallet.pendingBalancePaise, 7500);
        });

        // 9. Cancellation/refund reverses cash commission accounting
        await runTest('9. Cash commission reversal restores deducted wallet balance and clears liability', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 1000, `SEED-9-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();

            await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });
            let wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 0);
            assert.equal(wallet.outstandingCommissionPaise, 1500);

            const rev = await LedgerPostingService.postCashCommissionReversal(b, 'Booking cancelled', { userId: customer._id, role: 'ADMIN' });
            assert.equal(rev.reversed, true);
            wallet = await WorkerWallet.findOne({ workerId: w._id });
            assert.equal(wallet.availableBalancePaise, 1000);
            assert.equal(wallet.outstandingCommissionPaise, 0);
        });

        // 10. Earnings dashboard totals reconcile with ledger records
        await runTest('10. Wallet details API and LedgerReconciliationService reconcile', async () => {
            const w = await createApprovedWorker({ category });
            await seedAvailableBalance(w._id, 1000, `SEED-10-${w._id}`);
            const b = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();
            await LedgerPostingService.postCashCompletionAllocation(b, { userId: customer._id });

            const apiRes = await request(app)
                .get('/api/v1/wallet/details')
                .set(authHeaderFor(w));
            assert.equal(apiRes.status, 200);
            assert.equal(apiRes.body.balances.available, 0);
            assert.equal(apiRes.body.balances.outstandingCommission, 1500);
            assert.equal(apiRes.body.balances.totalCommissionDeducted, 1000);

            const recon = await LedgerReconciliationService.reconcileWorkerWallet(w._id);
            assert.equal(recon.reconciled, true);
            assert.equal(recon.walletStatus, 'RECONCILED');
            assert.equal(recon.computed.outstandingCommission, 1500);
        });

        // I & J. Payout request rejected with outstanding liability, allowed without outstanding liability
        await runTest('I & J. Payout rejected with outstanding liability and allowed when cleared', async () => {
            process.env.PAYOUT_PROVIDER = 'mock';
            process.env.PAYOUT_PROVIDER_MODE = 'mock';
            process.env.PAYOUT_DATA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
            process.env.PAYOUT_DATA_ENCRYPTION_KEY_VERSION = 'v1';

            await PayoutPolicy.create({
                minimumPayoutPaise: 1000,
                maximumPayoutPaise: 500000,
                dailyPayoutLimitPaise: 2000000,
                monthlyPayoutLimitPaise: 5000000,
                maximumDailyRequests: 20,
                manualReviewThresholdPaise: 200000,
                supportedModes: ['IMPS', 'UPI'],
                payoutAccountValidationRequired: true,
                KycRequired: true,
                coolDownMinutes: 0,
                isActive: true,
                effectiveFrom: new Date(Date.now() - 10000),
                createdBy: 'SYSTEM',
                updatedBy: 'SYSTEM',
            });

            const w = await createApprovedWorker({ category });
            const account = await PayoutAccountService.createAccount({
                workerId: w._id,
                accountType: 'VPA',
                displayName: 'UPI',
                beneficiaryName: 'Worker',
                vpa: 'worker@upi',
                provider: 'mock',
            });
            await WorkerPayoutAccount.updateOne(
                { _id: account._id },
                { $set: { verificationStatus: 'VERIFIED', validationStatus: 'VALID', status: 'ACTIVE' } }
            );

            // Seed ₹100 available, then create ₹15 outstanding liability via ₹100 cash booking after ₹10
            // Actually: seed ₹0, cash booking ₹100 -> ₹25 outstanding, then seed ₹100 available WITHOUT recovery?
            // Better: simulate ₹25 outstanding, then verify payout is rejected even if available is seeded before recovery,
            // and after recovery (₹75 available, ₹0 outstanding) payout is allowed!
            const bCash = await makeCashBooking({ customerId: customer._id, workerId: w._id, categoryId: category._id }).save();
            await LedgerPostingService.postCashCompletionAllocation(bCash, { userId: customer._id });

            const blockedRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(w))
                .set('Idempotency-Key', `payout-blocked-${w._id}`)
                .send({
                    amountPaise: 2000,
                    payoutAccountId: account._id.toString(),
                    preferredMode: 'UPI',
                    currency: 'INR',
                });
            assert.equal(blockedRes.status, 409, JSON.stringify(blockedRes.body));
            assert.equal(blockedRes.body.errorCode, 'OUTSTANDING_COMMISSION_DUE');

            // Credit ₹100 and recover ₹25 outstanding -> ₹75 available, ₹0 outstanding
            await seedAvailableBalance(w._id, 10000, `SEED-J-${w._id}`);
            await LedgerPostingService.recoverOutstandingCommission(w._id, `REC-J-${w._id}`);
            await LedgerPostingService.syncWorkerWallet(w._id);

            const allowedRes = await request(app)
                .post('/api/v1/workers/payouts')
                .set(authHeaderFor(w))
                .set('Idempotency-Key', `payout-allowed-${w._id}`)
                .send({
                    amountPaise: 5000,
                    payoutAccountId: account._id.toString(),
                    preferredMode: 'UPI',
                    currency: 'INR',
                });
            assert.equal(allowedRes.status, 201, JSON.stringify(allowedRes.body));

            const walletAfterPayout = await request(app)
                .get('/api/v1/wallet/details')
                .set(authHeaderFor(w));
            assert.equal(walletAfterPayout.status, 200);
            assert.equal(walletAfterPayout.body.payoutPolicy.available, true);
            assert.equal(walletAfterPayout.body.payoutPolicy.minimumPayoutPaise, 1000);
            assert.equal(walletAfterPayout.body.balances.available, 2500);
            assert.equal(walletAfterPayout.body.balances.reserved, 5000);
        });

        console.log(`CASH_COMMISSION_WALLET_TESTS_EXECUTED=${passed} PASSED=${passed} FAILED=0`);
    } finally {
        await stopTestEnvironment();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
