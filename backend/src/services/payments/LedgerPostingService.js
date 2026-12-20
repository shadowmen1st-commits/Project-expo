import mongoose from 'mongoose';
import crypto from 'crypto';
import LedgerAccount from '../../models/LedgerAccount.js';
import LedgerTransaction from '../../models/LedgerTransaction.js';
import LedgerEntry from '../../models/LedgerEntry.js';
import WorkerEarning from '../../models/WorkerEarning.js';
import WorkerWallet from '../../models/WorkerWallet.js';
import AuditLog from '../../models/AuditLog.js';
import Notification from '../../models/Notification.js';
import Booking from '../../models/Booking.js';
import DisputeCase from '../../models/DisputeCase.js';
import config from '../../config/env.js';

// Helper to determine if we can use MongoDB Transactions in current env
let isTransactionSupported = null;
async function checkTransactionSupport() {
    if (isTransactionSupported !== null) return isTransactionSupported;
    try {
        const session = await mongoose.startSession();
        session.startTransaction();
        // Execute a database query with session to force verification on the MongoDB server
        await LedgerAccount.findOne({}).session(session);
        await session.abortTransaction();
        session.endSession();
        isTransactionSupported = true;
    } catch (e) {
        isTransactionSupported = false;
        if (process.env.NODE_ENV === 'test') {
            throw new Error(`Transaction-capable MongoDB is required for financial tests: ${e.message}`, { cause: e });
        }
        console.warn('⚠️ WARNING: MongoDB Transaction support is not available on this deployment. Falling back to non-transactional execution (durable sequential writes with idempotency).');
    }
    return isTransactionSupported;
}

export class LedgerPostingService {
    /**
     * Resolve or create a LedgerAccount deterministically.
     */
    static async resolveAccount(code, ownerType, ownerId = null, currency = 'INR', session = null) {
        const query = { code, ownerType, ownerId: ownerId || null, currency };
        let account = await LedgerAccount.findOne(query).session(session);
        if (!account) {
            // Generate deterministic unique account number
            const hashSource = `${code}::${ownerType}::${ownerId ? ownerId.toString() : 'SYSTEM'}::${currency}`;
            const accountNumber = crypto.createHash('md5').update(hashSource).digest('hex').substring(0, 16).toUpperCase();
            
            // Determine account type and normal balance
            let accountType = 'LIABILITY';
            let normalBalance = 'CREDIT';

            if (
                code === 'PAYMENT_GATEWAY_RECEIVABLE' ||
                code === 'PAYMENT_GATEWAY_CLEARING' ||
                code === 'CASH_RECEIVED' ||
                code === 'WORKER_COMMISSION_LIABILITY'
            ) {
                accountType = 'ASSET';
                normalBalance = 'DEBIT';
            } else if (
                code === 'PLATFORM_FUNDED_DISCOUNT_EXPENSE' ||
                code === 'REVERSAL_ADJUSTMENT' ||
                code === 'PLATFORM_REFUND_EXPENSE' ||
                code === 'DISPUTE_COMPENSATION_EXPENSE'
            ) {
                accountType = 'EXPENSE';
                normalBalance = 'DEBIT';
            } else if (code === 'PLATFORM_COMMISSION_REVENUE' || code === 'CUSTOMER_PLATFORM_FEE_REVENUE') {
                accountType = 'REVENUE';
                normalBalance = 'CREDIT';
            }

            const name = `${code.replace(/_/g, ' ')} (${ownerType})`;
            
            account = new LedgerAccount({
                accountNumber,
                code,
                name,
                description: `System resolved account for ${code}`,
                accountType,
                normalBalance,
                ownerType,
                ownerId: ownerId || undefined,
                currency,
                status: 'ACTIVE',
                systemManaged: true,
            });
            await account.save({ session });
        }
        return account;
    }

    /**
     * Post a raw balanced ledger transaction.
     */
    static async postTransaction({
        transactionType,
        businessEvent,
        referenceType,
        referenceId,
        bookingId,
        paymentOrderId,
        paymentTransactionId,
        workerId,
        customerId,
        idempotencyKey,
        reversalOfTransactionId,
        description,
        entries, // Array of { code, ownerType, ownerId, direction, amountPaise, description }
        postedByType = 'SYSTEM',
        postedById = null,
        requestId = '',
        ipAddress = '',
        userAgent = '',
        session = null,
    }) {
        // 1. Enforce unique idempotencyKey
        const existingTx = await LedgerTransaction.findOne({ idempotencyKey }).session(session);
        if (existingTx) {
            return { transaction: existingTx, alreadyProcessed: true };
        }

        // 2. Validate entry values and match debits/credits
        let totalDebit = 0;
        let totalCredit = 0;
        const processedEntries = [];
        
        for (const entry of entries) {
            const { amountPaise, direction } = entry;
            if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
                const err = new Error('Amount must be a positive safe integer paise.');
                err.statusCode = 400;
                err.errorCode = 'INVALID_AMOUNT';
                throw err;
            }
            if (direction === 'DEBIT') {
                totalDebit += amountPaise;
            } else if (direction === 'CREDIT') {
                totalCredit += amountPaise;
            } else {
                const err = new Error('Invalid entry direction.');
                err.statusCode = 400;
                err.errorCode = 'INVALID_DIRECTION';
                throw err;
            }
        }

        if (totalDebit !== totalCredit) {
            const err = new Error('Unbalanced transaction: sum of DEBITS must equal sum of CREDITS.');
            err.statusCode = 400;
            err.errorCode = 'TRANSACTION_UNBALANCED';
            throw err;
        }

        const transactionNumber = `TXN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        const hasTxSupport = await checkTransactionSupport();
        const shouldUseTransactions = hasTxSupport;
        
        const executePosting = async (session) => {
            // Save transaction in DRAFT/POSTING state first
            const transaction = new LedgerTransaction({
                transactionNumber,
                transactionType,
                status: 'POSTING',
                currency: 'INR',
                businessEvent,
                referenceType,
                referenceId,
                bookingId,
                paymentOrderId,
                paymentTransactionId,
                workerId,
                customerId,
                idempotencyKey,
                reversalOfTransactionId,
                totalDebitPaise: totalDebit,
                totalCreditPaise: totalCredit,
                description,
                postedByType,
                postedById,
                requestId,
            });
            await transaction.save({ session });

            let lineNum = 1;
            for (const entry of entries) {
                const account = await LedgerPostingService.resolveAccount(
                    entry.code,
                    entry.ownerType,
                    entry.ownerId,
                    'INR',
                    session
                );

                if (account.status === 'FROZEN') {
                    const err = new Error(`Cannot post to frozen account: ${account.accountNumber}`);
                    err.statusCode = 400;
                    err.errorCode = 'ACCOUNT_FROZEN';
                    throw err;
                }

                // Balance before and after projection calculations
                const balanceBefore = account.cachedBalancePaise;
                let balanceAfter = balanceBefore;
                const change = entry.amountPaise;

                if (account.normalBalance === 'DEBIT') {
                    balanceAfter = entry.direction === 'DEBIT' ? balanceBefore + change : balanceBefore - change;
                } else {
                    balanceAfter = entry.direction === 'CREDIT' ? balanceBefore + change : balanceBefore - change;
                }

                // Update account balances (enforce non-negative WORKER_EARNINGS_AVAILABLE atomically)
                const updateQuery = {};
                if (entry.direction === 'DEBIT') {
                    updateQuery.$inc = { cachedDebitTotalPaise: change, cachedBalancePaise: account.normalBalance === 'DEBIT' ? change : -change };
                } else {
                    updateQuery.$inc = { cachedCreditTotalPaise: change, cachedBalancePaise: account.normalBalance === 'CREDIT' ? change : -change };
                }
                updateQuery.lastPostedAt = new Date();

                const filter = { _id: account._id };
                if (entry.code === 'WORKER_EARNINGS_AVAILABLE' && entry.direction === 'DEBIT') {
                    filter.cachedBalancePaise = { $gte: change };
                }
                const updatedAccount = await LedgerAccount.findOneAndUpdate(filter, updateQuery, { session, new: true });
                if (!updatedAccount) {
                    const err = new Error('Insufficient available worker wallet balance.');
                    err.statusCode = 409;
                    err.errorCode = 'INSUFFICIENT_WALLET_BALANCE';
                    throw err;
                }

                const ledgerEntry = new LedgerEntry({
                    ledgerTransactionId: transaction._id,
                    lineNumber: lineNum++,
                    accountId: account._id,
                    direction: entry.direction,
                    amountPaise: change,
                    currency: 'INR',
                    bookingId,
                    workerId: entry.ownerType === 'WORKER' ? entry.ownerId : undefined,
                    customerId: entry.ownerType === 'CUSTOMER' ? entry.ownerId : undefined,
                    balanceBeforePaise: balanceBefore,
                    balanceAfterPaise: balanceAfter,
                    description: entry.description || description,
                    effectiveAt: transaction.effectiveAt,
                });
                await ledgerEntry.save({ session });
                processedEntries.push(ledgerEntry);
            }

            // Update transaction to POSTED
            transaction.status = 'POSTED';
            transaction.postedAt = new Date();
            await transaction.save({ session });

            // Trigger worker wallet projection update if applicable
            if (workerId) {
                await LedgerPostingService.syncWorkerWallet(workerId, session);
            }

            return { transaction, entries: processedEntries, alreadyProcessed: false };
        };

        if (session) {
            return await executePosting(session);
        } else if (shouldUseTransactions) {
            const dbSession = await mongoose.startSession();
            try {
                dbSession.startTransaction();
                const res = await executePosting(dbSession);
                await dbSession.commitTransaction();
                return res;
            } catch (err) {
                if (dbSession.inTransaction()) {
                    await dbSession.abortTransaction();
                }
                throw err;
            } finally {
                dbSession.endSession();
            }
        } else {
            // Fallback non-transactional
            return await executePosting(null);
        }
    }

    /**
     * Post PAYMENT_CAPTURED funding transaction.
     */
    static async postPaymentCaptured(booking, paymentOrderId, paymentTransactionId, providerPaymentId, requestMeta = {}) {
        const amountPaise = booking.pricingSnapshot?.customerTotalPaise || booking.totalAmount;
        const idempotencyKey = `PAYMENT_CAPTURED:${providerPaymentId}`;

        const entries = [
            {
                code: 'PAYMENT_GATEWAY_RECEIVABLE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise,
                description: `Razorpay Payment Gateway Receivable for booking ${booking.bookingNumber}`,
            },
            {
                code: 'CUSTOMER_FUNDS_HELD',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise,
                description: `Customer funds held internally for booking ${booking.bookingNumber}`,
            }
        ];

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'PAYMENT_CAPTURED',
            businessEvent: 'PAYMENT_CAPTURED',
            referenceType: 'PaymentTransaction',
            referenceId: paymentTransactionId,
            bookingId: booking._id,
            paymentOrderId,
            paymentTransactionId,
            customerId: booking.customerId,
            idempotencyKey,
            description: `Payment captured for booking ${booking.bookingNumber}`,
            entries,
            ...requestMeta,
        });

        if (!res.alreadyProcessed) {
            await AuditLog.create({
                actor: requestMeta.actorId || booking.customerId.toString(),
                action: 'LEDGER_PAYMENT_CAPTURED_POSTED',
                resourceType: 'Booking',
                resourceId: booking._id.toString(),
                beforeSnapshot: { escrowStatus: 'NOT_FUNDED' },
                afterSnapshot: { escrowStatus: 'HELD', ledgerTransactionId: res.transaction._id.toString() },
                requestId: requestMeta.requestId,
                ipAddress: requestMeta.ipAddress,
                userAgent: requestMeta.userAgent,
            });
        }
        return res;
    }

    /**
     * Post an additional post-work/outstanding Razorpay capture.
     * This is deliberately separate from the original booking payment capture
     * and is idempotent by provider payment ID.
     */
    static async postOutstandingPaymentCaptured(booking, paymentOrderId, paymentTransactionId, providerPaymentId, amountPaise, requestMeta = {}) {
        const idempotencyKey = `OUTSTANDING_PAYMENT_CAPTURED:${providerPaymentId}`;
        const commissionBps = Number(
            booking.pricingSnapshot?.commissionPercentageBps ||
            (Number(booking.commissionPercentage || 0) * 100) ||
            0
        );
        const commissionPaise = commissionBps > 0
            ? Math.round((amountPaise * commissionBps) / 10000)
            : 0;
        const workerEarningPaise = Math.max(0, amountPaise - commissionPaise);
        const entries = [
            {
                code: 'PAYMENT_GATEWAY_RECEIVABLE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise,
                description: `Razorpay outstanding balance receivable for booking ${booking.bookingNumber}`,
            },
            ...(workerEarningPaise > 0 ? [{
                code: 'WORKER_EARNINGS_PENDING',
                ownerType: 'WORKER',
                ownerId: booking.workerId,
                direction: 'CREDIT',
                amountPaise: workerEarningPaise,
                description: `Worker overtime earnings pending for booking ${booking.bookingNumber}`,
            }] : []),
            ...(commissionPaise > 0 ? [{
                code: 'PLATFORM_COMMISSION_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise: commissionPaise,
                description: `Platform commission from overtime for booking ${booking.bookingNumber}`,
            }] : []),
        ];
        const res = await LedgerPostingService.postTransaction({
            transactionType: 'OUTSTANDING_PAYMENT_CAPTURED',
            businessEvent: 'OUTSTANDING_PAYMENT_CAPTURED',
            referenceType: 'PaymentTransaction',
            referenceId: paymentTransactionId,
            bookingId: booking._id,
            paymentOrderId,
            paymentTransactionId,
            customerId: booking.customerId,
            idempotencyKey,
            description: `Outstanding Razorpay balance captured for booking ${booking.bookingNumber}`,
            entries,
            ...requestMeta,
        });
        if (!res.alreadyProcessed) {
            await AuditLog.create({
                actor: requestMeta.actorId || booking.customerId.toString(),
                action: 'LEDGER_OUTSTANDING_PAYMENT_CAPTURED_POSTED',
                resourceType: 'Booking',
                resourceId: booking._id.toString(),
                afterSnapshot: { outstandingAmountPaise: amountPaise, ledgerTransactionId: res.transaction._id.toString() },
                requestId: requestMeta.requestId,
                ipAddress: requestMeta.ipAddress,
                userAgent: requestMeta.userAgent,
            });
            if (workerEarningPaise > 0 && booking.workerId) {
                await WorkerEarning.findOneAndUpdate(
                    { bookingId: booking._id },
                    {
                        $inc: { amountPaise: workerEarningPaise },
                        $setOnInsert: {
                            earningNumber: `ERN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
                            workerId: booking.workerId,
                            bookingId: booking._id,
                            ledgerTransactionId: res.transaction._id,
                            currency: 'INR',
                            status: 'PENDING',
                            earnedAt: new Date(),
                            availableAt: new Date(Date.now() + Math.max(0, Number(config.PAYMENT_SETTLEMENT_HOLD_HOURS ?? 0)) * 60 * 60 * 1000),
                            idempotencyKey: `WORKER_EARNING:${booking._id}`,
                        },
                    },
                    { upsert: true, new: true }
                );
                const pendingAccount = await LedgerPostingService.resolveAccount(
                    'WORKER_EARNINGS_PENDING',
                    'WORKER',
                    booking.workerId
                );
                await WorkerWallet.findOneAndUpdate(
                    { workerId: booking.workerId },
                    { $set: { pendingBalancePaise: Math.max(0, pendingAccount.cachedBalancePaise) } },
                    { upsert: true }
                );
            }
        }
        return res;
    }

    static async postCashCompletionAllocation(booking, actor, requestMeta = {}) {
        const snap = booking.pricingSnapshot;
        if (!snap) throw Object.assign(new Error('Booking pricing snapshot is missing.'), { statusCode: 400, errorCode: 'BOOKING_SNAPSHOT_MISSING' });
        const baseAmount = Number(snap.baseAmountPaise ?? booking.baseAmount ?? 0);
        const commissionAmount = Number(snap.commissionAmountPaise ?? booking.commissionAmount ?? 0);
        const workerNetEarning = Number(snap.workerEarningPaise ?? booking.workerEarning ?? Math.max(0, baseAmount - commissionAmount));
        if (!Number.isInteger(commissionAmount) || commissionAmount < 0) {
            throw Object.assign(new Error('Invalid commission amount in booking pricing snapshot.'), { statusCode: 400, errorCode: 'INVALID_COMMISSION_AMOUNT' });
        }

        const idempotencyKey = `CASH_COMMISSION_SETTLEMENT:${booking._id}`;
        const existingTx = await LedgerTransaction.findOne({ idempotencyKey });
        if (existingTx) {
            return { transaction: existingTx, alreadyProcessed: true };
        }

        if (commissionAmount === 0) {
            await Booking.findByIdAndUpdate(booking._id, {
                $set: {
                    escrowStatus: 'RELEASED',
                    cashCommissionSettlement: {
                        baseAmountPaise: baseAmount,
                        commissionAmountPaise: 0,
                        commissionDeductedFromWalletPaise: 0,
                        outstandingCommissionPaise: 0,
                        workerNetEarningPaise: workerNetEarning,
                        settledAt: new Date(),
                    },
                },
            });
            return { transaction: null, alreadyProcessed: false, deductedFromWalletPaise: 0, outstandingCommissionPaise: 0 };
        }

        const hasTxSupport = await checkTransactionSupport();
        const runSettlementAttempt = async (session = null) => {
            const availableAccount = await LedgerPostingService.resolveAccount(
                'WORKER_EARNINGS_AVAILABLE',
                'WORKER',
                booking.workerId,
                'INR',
                session
            );
            const availableBalance = Math.max(0, availableAccount.cachedBalancePaise || 0);
            const deductPaise = Math.min(availableBalance, commissionAmount);
            const outstandingPaise = commissionAmount - deductPaise;

            const entries = [];
            if (deductPaise > 0) {
                entries.push({
                    code: 'WORKER_EARNINGS_AVAILABLE',
                    ownerType: 'WORKER',
                    ownerId: booking.workerId,
                    direction: 'DEBIT',
                    amountPaise: deductPaise,
                    description: `Cash booking commission deducted from wallet for ${booking.bookingNumber}`,
                });
            }
            if (outstandingPaise > 0) {
                entries.push({
                    code: 'WORKER_COMMISSION_LIABILITY',
                    ownerType: 'WORKER',
                    ownerId: booking.workerId,
                    direction: 'DEBIT',
                    amountPaise: outstandingPaise,
                    description: `Outstanding company commission recorded for cash booking ${booking.bookingNumber}`,
                });
            }
            entries.push({
                code: 'PLATFORM_COMMISSION_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise: commissionAmount,
                description: `Company commission (25%) for cash booking ${booking.bookingNumber}`,
            });

            const res = await LedgerPostingService.postTransaction({
                transactionType: 'CASH_COMMISSION_SETTLEMENT',
                businessEvent: 'CASH_BOOKING_COMMISSION_SETTLEMENT',
                referenceType: 'Booking',
                referenceId: booking._id,
                bookingId: booking._id,
                workerId: booking.workerId,
                customerId: booking.customerId,
                idempotencyKey,
                description: `Cash commission settlement for booking ${booking.bookingNumber}`,
                entries,
                postedByType: actor?.role === 'ADMIN' ? 'ADMIN' : 'SYSTEM',
                postedById: actor?.userId || null,
                session,
                ...requestMeta,
            });

            if (!res.alreadyProcessed) {
                await Booking.findByIdAndUpdate(
                    booking._id,
                    {
                        $set: {
                            escrowStatus: 'RELEASED',
                            cashCommissionSettlement: {
                                baseAmountPaise: baseAmount,
                                commissionAmountPaise: commissionAmount,
                                commissionDeductedFromWalletPaise: deductPaise,
                                outstandingCommissionPaise: outstandingPaise,
                                workerNetEarningPaise: workerNetEarning,
                                settledAt: new Date(),
                                ledgerTransactionId: res.transaction._id,
                            },
                        },
                    },
                    { session }
                );
            }
            return { ...res, deductedFromWalletPaise: deductPaise, outstandingCommissionPaise: outstandingPaise };
        };

        if (!hasTxSupport) {
            return await runSettlementAttempt(null);
        }

        const maxRetries = 5;
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const dbSession = await mongoose.startSession();
            try {
                let result;
                await dbSession.withTransaction(async () => {
                    result = await runSettlementAttempt(dbSession);
                });
                return result;
            } catch (err) {
                const isTransient =
                    err?.errorLabels?.includes('TransientTransactionError') ||
                    err?.code === 112 ||
                    err?.errorCode === 'INSUFFICIENT_WALLET_BALANCE';
                if (err?.code === 11000) {
                    const raced = await LedgerTransaction.findOne({ idempotencyKey });
                    if (raced) return { transaction: raced, alreadyProcessed: true };
                    if (attempt < maxRetries) {
                        await new Promise((r) => setTimeout(r, 25 * attempt));
                        continue;
                    }
                }
                if (isTransient && attempt < maxRetries) {
                    await new Promise((r) => setTimeout(r, 25 * attempt));
                    continue;
                }
                throw err;
            } finally {
                dbSession.endSession();
            }
        }
    }

    /**
     * Recover any outstanding worker commission liability from available wallet balance.
     */
    static async recoverOutstandingCommission(workerId, triggerId, requestMeta = {}, session = null) {
        if (!workerId) return { recoveredPaise: 0, alreadyProcessed: false };
        const idempotencyKey = `COMMISSION_RECOVERY:${workerId}:${triggerId}`;
        const existingTx = await LedgerTransaction.findOne({ idempotencyKey }).session(session);
        if (existingTx) {
            return { transaction: existingTx, recoveredPaise: existingTx.totalDebitPaise || 0, alreadyProcessed: true };
        }

        const runRecovery = async (activeSession) => {
            const liabilityAccount = await LedgerPostingService.resolveAccount(
                'WORKER_COMMISSION_LIABILITY',
                'WORKER',
                workerId,
                'INR',
                activeSession
            );
            const availableAccount = await LedgerPostingService.resolveAccount(
                'WORKER_EARNINGS_AVAILABLE',
                'WORKER',
                workerId,
                'INR',
                activeSession
            );
            const outstandingPaise = Math.max(0, liabilityAccount.cachedBalancePaise || 0);
            const availablePaise = Math.max(0, availableAccount.cachedBalancePaise || 0);
            const recoverPaise = Math.min(availablePaise, outstandingPaise);
            if (recoverPaise <= 0) {
                return { recoveredPaise: 0, alreadyProcessed: false };
            }

            const res = await LedgerPostingService.postTransaction({
                transactionType: 'COMMISSION_LIABILITY_RECOVERY',
                businessEvent: 'COMMISSION_LIABILITY_RECOVERY',
                referenceType: 'WorkerWallet',
                referenceId: workerId,
                workerId,
                idempotencyKey,
                description: `Recovered outstanding company commission of ₹${(recoverPaise / 100).toFixed(2)} from wallet credit`,
                entries: [
                    {
                        code: 'WORKER_EARNINGS_AVAILABLE',
                        ownerType: 'WORKER',
                        ownerId: workerId,
                        direction: 'DEBIT',
                        amountPaise: recoverPaise,
                        description: 'Auto-recovery of outstanding company commission',
                    },
                    {
                        code: 'WORKER_COMMISSION_LIABILITY',
                        ownerType: 'WORKER',
                        ownerId: workerId,
                        direction: 'CREDIT',
                        amountPaise: recoverPaise,
                        description: 'Clear outstanding company commission liability',
                    },
                ],
                session: activeSession,
                ...requestMeta,
            });
            return { ...res, recoveredPaise: recoverPaise };
        };

        if (session || !(await checkTransactionSupport())) {
            return await runRecovery(session);
        }

        const dbSession = await mongoose.startSession();
        try {
            let result;
            await dbSession.withTransaction(async () => {
                result = await runRecovery(dbSession);
            });
            return result;
        } finally {
            dbSession.endSession();
        }
    }

    /**
     * Reverse a cash booking's company commission settlement on cancellation or refund.
     */
    static async postCashCommissionReversal(booking, reason, actor, requestMeta = {}) {
        const originalTx = await LedgerTransaction.findOne({
            idempotencyKey: `CASH_COMMISSION_SETTLEMENT:${booking._id}`,
            status: 'POSTED',
        });
        if (!originalTx) {
            return { alreadyProcessed: false, reversed: false };
        }
        const reversalIdempotencyKey = `CASH_COMMISSION_REVERSAL:${booking._id}`;
        const existingReversal = await LedgerTransaction.findOne({ idempotencyKey: reversalIdempotencyKey });
        if (existingReversal) {
            return { transaction: existingReversal, alreadyProcessed: true, reversed: true };
        }

        const commissionAmount = Number(originalTx.totalCreditPaise || 0);
        if (commissionAmount <= 0) {
            return { alreadyProcessed: false, reversed: false };
        }

        const liabilityAccount = await LedgerPostingService.resolveAccount(
            'WORKER_COMMISSION_LIABILITY',
            'WORKER',
            booking.workerId,
            'INR'
        );
        const currentLiability = Math.max(0, liabilityAccount.cachedBalancePaise || 0);
        const originalLiabilityEntry = await LedgerEntry.findOne({
            ledgerTransactionId: originalTx._id,
            accountId: liabilityAccount._id,
            direction: 'DEBIT',
        });
        const originalLiabilityAmount = Number(originalLiabilityEntry?.amountPaise || 0);
        const liabilityCreditPaise = Math.min(currentLiability, originalLiabilityAmount);
        const walletCreditPaise = commissionAmount - liabilityCreditPaise;

        const entries = [
            {
                code: 'PLATFORM_COMMISSION_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: commissionAmount,
                description: `Reverse company commission for cancelled/refunded cash booking ${booking.bookingNumber}`,
            },
        ];
        if (liabilityCreditPaise > 0) {
            entries.push({
                code: 'WORKER_COMMISSION_LIABILITY',
                ownerType: 'WORKER',
                ownerId: booking.workerId,
                direction: 'CREDIT',
                amountPaise: liabilityCreditPaise,
                description: `Reverse outstanding commission liability for booking ${booking.bookingNumber}`,
            });
        }
        if (walletCreditPaise > 0) {
            entries.push({
                code: 'WORKER_EARNINGS_AVAILABLE',
                ownerType: 'WORKER',
                ownerId: booking.workerId,
                direction: 'CREDIT',
                amountPaise: walletCreditPaise,
                description: `Refund deducted commission to worker wallet for booking ${booking.bookingNumber}`,
            });
        }

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'CASH_COMMISSION_REVERSAL',
            businessEvent: 'CASH_COMMISSION_REVERSAL',
            referenceType: 'LedgerTransaction',
            referenceId: originalTx._id,
            bookingId: booking._id,
            workerId: booking.workerId,
            customerId: booking.customerId,
            idempotencyKey: reversalIdempotencyKey,
            reversalOfTransactionId: originalTx._id,
            description: `Reversal of cash commission for booking ${booking.bookingNumber}. Reason: ${reason}`,
            entries,
            postedByType: actor?.role === 'ADMIN' ? 'ADMIN' : 'SYSTEM',
            postedById: actor?.userId || null,
            ...requestMeta,
        });

        if (!res.alreadyProcessed) {
            await LedgerTransaction.findByIdAndUpdate(originalTx._id, {
                status: 'REVERSED',
                reversedByTransactionId: res.transaction._id,
                reversedAt: new Date(),
            });
        }
        return { ...res, reversed: true, liabilityCreditedPaise: liabilityCreditPaise, walletCreditedPaise: walletCreditPaise };
    }

    /**
     * Post BOOKING_COMPLETION_ALLOCATION transaction.
     */
    static async postBookingCompletionAllocation(booking, actor, requestMeta = {}) {
        const snap = booking.pricingSnapshot;
        if (!snap) {
            const err = new Error('Booking pricing snapshot is missing.');
            err.statusCode = 400;
            err.errorCode = 'BOOKING_SNAPSHOT_MISSING';
            throw err;
        }

        const totalAmount = snap.customerTotalPaise || booking.totalAmount;
        const workerEarning = snap.workerEarningPaise || booking.workerEarning;
        const commissionAmount = snap.commissionAmountPaise || booking.commissionAmount;
        const platformFee = snap.platformFeeAmountPaise || booking.platformFee || 0;
        const taxAmount = snap.taxAmountPaise || booking.taxAmount || 0;
        const discountAmount = snap.discountAmountPaise || booking.discountAmount || 0;

        // Verify total formula debits vs credits
        const totalDebits = totalAmount + discountAmount;
        const totalCredits = workerEarning + commissionAmount + platformFee + taxAmount;

        if (totalDebits !== totalCredits) {
            await AuditLog.create({
                actor: actor?.userId || 'SYSTEM',
                action: 'FINANCIAL_SNAPSHOT_NOT_BALANCED',
                resourceType: 'Booking',
                resourceId: booking._id.toString(),
                beforeSnapshot: { totalDebits, totalCredits },
                afterSnapshot: { pricingSnapshot: snap },
                requestId: requestMeta.requestId,
            });
            const err = new Error(`Financial snapshot not balanced. Debits: ${totalDebits}, Credits: ${totalCredits}`);
            err.statusCode = 400;
            err.errorCode = 'FINANCIAL_SNAPSHOT_NOT_BALANCED';
            throw err;
        }

        const idempotencyKey = `BOOKING_COMPLETION_ALLOCATION:${booking._id}`;
        
        // Assemble balanced entries
        const entries = [
            {
                code: 'CUSTOMER_FUNDS_HELD',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: totalAmount,
                description: `Customer funds held release for booking ${booking.bookingNumber}`,
            }
        ];

        if (discountAmount > 0) {
            entries.push({
                code: 'PLATFORM_FUNDED_DISCOUNT_EXPENSE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: discountAmount,
                description: `Platform funded coupon discount for booking ${booking.bookingNumber}`,
            });
        }

        entries.push({
            code: 'WORKER_EARNINGS_PENDING',
            ownerType: 'WORKER',
            ownerId: booking.workerId,
            direction: 'CREDIT',
            amountPaise: workerEarning,
            description: `Worker pending earnings for booking ${booking.bookingNumber}`,
        });

        entries.push({
            code: 'PLATFORM_COMMISSION_REVENUE',
            ownerType: 'SYSTEM',
            direction: 'CREDIT',
            amountPaise: commissionAmount,
            description: `Platform commission revenue for booking ${booking.bookingNumber}`,
        });

        if (platformFee > 0) {
            entries.push({
                code: 'CUSTOMER_PLATFORM_FEE_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise: platformFee,
                description: `Platform customer fee revenue for booking ${booking.bookingNumber}`,
            });
        }

        if (taxAmount > 0) {
            entries.push({
                code: 'TAX_PAYABLE',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise: taxAmount,
                description: `Tax payable for booking ${booking.bookingNumber}`,
            });
        }

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'BOOKING_COMPLETION_ALLOCATION',
            businessEvent: 'BOOKING_COMPLETION_ALLOCATION',
            bookingId: booking._id,
            workerId: booking.workerId,
            customerId: booking.customerId,
            idempotencyKey,
            description: `Completion financial allocation for booking ${booking.bookingNumber}`,
            entries,
            ...requestMeta,
        });

        if (!res.alreadyProcessed) {
            // Update booking escrow status to RELEASE_PENDING
            await Booking.findByIdAndUpdate(booking._id, { escrowStatus: 'RELEASE_PENDING' });
        }

        // Backfill is mandatory for retries and for ledger allocations posted before
        // the WorkerEarning model existed. The bookingId and idempotencyKey
        // unique indexes prevent duplicate earning records.
        const holdHours = Math.max(0, Number(config.PAYMENT_SETTLEMENT_HOLD_HOURS ?? 0));
        const now = new Date();
        const availableAt = new Date(now.getTime() + holdHours * 60 * 60 * 1000);
        let workerEarningRecord = await WorkerEarning.findOne({ bookingId: booking._id });
        if (!workerEarningRecord) {
            const earningNumber = `ERN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
            try {
                workerEarningRecord = await WorkerEarning.create({
                    earningNumber,
                    workerId: booking.workerId,
                    bookingId: booking._id,
                    ledgerTransactionId: res.transaction._id,
                    amountPaise: workerEarning,
                    currency: 'INR',
                    status: 'PENDING',
                    earnedAt: now,
                    availableAt,
                    idempotencyKey: `WORKER_EARNING:${booking._id}`,
                });
            } catch (error) {
                if (error.code !== 11000) throw error;
                workerEarningRecord = await WorkerEarning.findOne({ bookingId: booking._id });
            }
        }

        const isRestrictedBooking =
            ['DISPUTED', 'CANCELLED', 'REFUNDED'].includes(booking.bookingStatus) ||
            booking.escrowStatus === 'FROZEN' ||
            Boolean(await DisputeCase.exists({
                bookingId: booking._id,
                status: { $in: ['OPEN', 'UNDER_REVIEW', 'EVIDENCE_REQUIRED', 'CUSTOMER_RESPONSE_REQUIRED', 'WORKER_RESPONSE_REQUIRED', 'RESOLUTION_PENDING'] },
            }));

        if (holdHours === 0 && !isRestrictedBooking && workerEarningRecord && workerEarningRecord.status === 'PENDING') {
            await LedgerPostingService.postSettlementRelease(workerEarningRecord, requestMeta);
            await Booking.findByIdAndUpdate(booking._id, { escrowStatus: 'RELEASED' });
            await LedgerPostingService.syncWorkerWallet(booking.workerId);
        }

        if (!res.alreadyProcessed) {
            // Create audit log
            await AuditLog.create({
                actor: actor?.userId || 'SYSTEM',
                action: 'LEDGER_COMPLETION_ALLOCATION_POSTED',
                resourceType: 'Booking',
                resourceId: booking._id.toString(),
                beforeSnapshot: { escrowStatus: 'HELD' },
                afterSnapshot: {
                    escrowStatus: holdHours === 0 && !isRestrictedBooking ? 'RELEASED' : 'RELEASE_PENDING',
                    workerEarningId: workerEarningRecord._id.toString(),
                },
                requestId: requestMeta.requestId,
            });

            if (holdHours > 0 || isRestrictedBooking) {
                await Notification.create({
                    recipientId: booking.workerId,
                    title: 'Pending Earning Credited',
                    message: `Booking ${booking.bookingNumber} is completed. Expected earning of ₹${(workerEarning / 100).toFixed(2)} is pending and will be available on ${availableAt.toLocaleString()}.`,
                    type: 'SUCCESS',
                    bookingId: booking._id,
                    idempotencyKey: `earning-pending-${booking._id}`,
                });
            }
        }

        return res;
    }

    /**
     * Post Settlement RELEASE transaction (PENDING to AVAILABLE).
     */
    static async postSettlementRelease(workerEarning, requestMeta = {}) {
        const idempotencyKey = `SETTLEMENT_RELEASE:${workerEarning._id}`;
        
        const entries = [
            {
                code: 'WORKER_EARNINGS_PENDING',
                ownerType: 'WORKER',
                ownerId: workerEarning.workerId,
                direction: 'DEBIT',
                amountPaise: workerEarning.amountPaise,
                description: `Release hold on pending earnings for earning ${workerEarning.earningNumber}`,
            },
            {
                code: 'WORKER_EARNINGS_AVAILABLE',
                ownerType: 'WORKER',
                ownerId: workerEarning.workerId,
                direction: 'CREDIT',
                amountPaise: workerEarning.amountPaise,
                description: `Add to available earnings for earning ${workerEarning.earningNumber}`,
            }
        ];

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'SETTLEMENT_HOLD_RELEASE',
            businessEvent: 'SETTLEMENT_HOLD_RELEASE',
            bookingId: workerEarning.bookingId,
            workerId: workerEarning.workerId,
            idempotencyKey,
            description: `Settlement release for earning ${workerEarning.earningNumber}`,
            entries,
            ...requestMeta,
        });

        if (!res.alreadyProcessed) {
            // Update WorkerEarning status
            await WorkerEarning.findByIdAndUpdate(workerEarning._id, {
                status: 'AVAILABLE',
                availableAt: new Date(),
            });

            // Automatically recover any outstanding company commission before payout
            await LedgerPostingService.recoverOutstandingCommission(
                workerEarning.workerId,
                `RELEASE:${workerEarning._id}`,
                requestMeta
            );

            // Notify worker
            await new Notification({
                recipientId: workerEarning.workerId,
                title: 'Earnings Available',
                message: `Your pending earning of ₹${(workerEarning.amountPaise / 100).toFixed(2)} is now available for withdrawal.`,
                type: 'SUCCESS',
            }).save();
        }

        return res;
    }

    /**
     * Post CORRECTIVE_REVERSAL transaction.
     */
    static async postReversal(originalTx, reason, actor, requestMeta = {}) {
        if (originalTx.status !== 'POSTED') {
            const err = new Error('Only POSTED transactions can be reversed.');
            err.statusCode = 400;
            err.errorCode = 'INVALID_TRANSACTION_STATUS';
            throw err;
        }

        // Prevent double reversals
        if (originalTx.reversedByTransactionId) {
            const err = new Error('This transaction has already been reversed.');
            err.statusCode = 400;
            err.errorCode = 'ALREADY_REVERSED';
            throw err;
        }

        const originalEntries = await LedgerEntry.find({ ledgerTransactionId: originalTx._id });
        const entries = [];

        // Build opposite direction entries
        for (const entry of originalEntries) {
            const account = await LedgerAccount.findById(entry.accountId);
            entries.push({
                code: account.code,
                ownerType: account.ownerType,
                ownerId: account.ownerId,
                direction: entry.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
                amountPaise: entry.amountPaise,
                description: `Reversal entry: ${entry.description}`,
            });
        }

        const idempotencyKey = `REVERSAL:${originalTx._id}`;

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'CORRECTIVE_REVERSAL',
            businessEvent: 'CORRECTIVE_REVERSAL',
            referenceType: 'LedgerTransaction',
            referenceId: originalTx._id,
            bookingId: originalTx.bookingId,
            workerId: originalTx.workerId,
            customerId: originalTx.customerId,
            idempotencyKey,
            description: `Reversal of transaction ${originalTx.transactionNumber}. Reason: ${reason}`,
            entries,
            postedByType: 'ADMIN',
            postedById: actor?.userId,
            ...requestMeta,
        });

        if (!res.alreadyProcessed) {
            // Update original transaction links
            await LedgerTransaction.findByIdAndUpdate(originalTx._id, {
                status: 'REVERSED',
                reversedByTransactionId: res.transaction._id,
                reversedAt: new Date(),
            });

            // If it was a completion allocation reversal, update WorkerEarning status
            if (originalTx.transactionType === 'BOOKING_COMPLETION_ALLOCATION') {
                const earning = await WorkerEarning.findOne({ bookingId: originalTx.bookingId });
                if (earning) {
                    await WorkerEarning.findByIdAndUpdate(earning._id, {
                        status: 'REVERSED',
                        reversedAt: new Date(),
                        reversalReason: reason,
                    });
                }
            }

            // Create Audit Log
            await AuditLog.create({
                actor: actor?.userId || 'SYSTEM',
                action: 'LEDGER_TRANSACTION_REVERSED',
                resourceType: 'LedgerTransaction',
                resourceId: originalTx._id.toString(),
                beforeSnapshot: { status: 'POSTED' },
                afterSnapshot: { status: 'REVERSED', reversalTransactionId: res.transaction._id.toString(), reason },
                requestId: requestMeta.requestId,
            });

            if (originalTx.workerId) {
                // Send notification to worker
                await new Notification({
                    recipientId: originalTx.workerId,
                    title: 'Financial Correction Notice',
                    message: `A financial correction was posted affecting transaction ${originalTx.transactionNumber}.`,
                    type: 'WARNING',
                }).save();
            }
        }

        return res;
    }

    /**
     * Rebuild and synchronize cached balance values in WorkerWallet from ledger entries.
     */
    static async syncWorkerWallet(workerId, session = null) {
        // Find worker's accounts
        const pendingAccount = await LedgerPostingService.resolveAccount('WORKER_EARNINGS_PENDING', 'WORKER', workerId, 'INR', session);
        const availableAccount = await LedgerPostingService.resolveAccount('WORKER_EARNINGS_AVAILABLE', 'WORKER', workerId, 'INR', session);
        const reservedAccount = await LedgerPostingService.resolveAccount('WORKER_PAYOUT_RESERVED', 'WORKER', workerId, 'INR', session);
        const frozenAccount = await LedgerPostingService.resolveAccount('WORKER_EARNINGS_FROZEN', 'WORKER', workerId, 'INR', session);
        const commissionLiabilityAccount = await LedgerPostingService.resolveAccount('WORKER_COMMISSION_LIABILITY', 'WORKER', workerId, 'INR', session);

        // Fetch cumulative total earned from pending account credits
        const pendingEarningEntries = await LedgerEntry.aggregate([
            { $match: { workerId: new mongoose.Types.ObjectId(workerId), accountId: pendingAccount._id, direction: 'CREDIT' } }
        ]).session(session);

        const totalEarned = pendingEarningEntries.reduce((sum, e) => sum + e.amountPaise, 0);

        // Compute total commission deducted from wallet via cash settlement or recovery
        const commissionTxIds = await LedgerTransaction.find({
            workerId,
            status: 'POSTED',
            transactionType: { $in: ['CASH_COMMISSION_SETTLEMENT', 'COMMISSION_LIABILITY_RECOVERY'] },
        }).distinct('_id').session(session);
        const commissionDebitEntries = commissionTxIds.length > 0
            ? await LedgerEntry.find({
                ledgerTransactionId: { $in: commissionTxIds },
                accountId: availableAccount._id,
                direction: 'DEBIT',
            }).session(session)
            : [];
        const totalCommissionDeducted = commissionDebitEntries.reduce((sum, e) => sum + e.amountPaise, 0);

        // Find or create WorkerWallet
        await WorkerWallet.findOneAndUpdate(
            { workerId },
            {
                pendingBalancePaise: Math.max(0, pendingAccount.cachedBalancePaise),
                availableBalancePaise: Math.max(0, availableAccount.cachedBalancePaise),
                reservedBalancePaise: Math.max(0, reservedAccount.cachedBalancePaise),
                frozenBalancePaise: Math.max(0, frozenAccount.cachedBalancePaise),
                outstandingCommissionPaise: Math.max(0, commissionLiabilityAccount.cachedBalancePaise),
                totalCommissionDeductedPaise: totalCommissionDeducted,
                totalEarnedPaise: totalEarned,
                lastReconciledAt: new Date(),
                reconciliationStatus: 'RECONCILED',
            },
            { upsert: true, new: true, session }
        );
    }

    /**
     * Post REFUND_APPROVED journal entry.
     */
    static async postRefundApproval(refund, requestMeta = {}) {
        const idempotencyKey = `REFUND_APPROVAL:${refund._id}`;
        const snap = refund.allocationSnapshot || {};

        const entries = [];
        const customerId = refund.customerId;
        const workerId = refund.workerId;

        // Debits
        if (snap.customerFundsHeldAlloc > 0) {
            entries.push({
                code: 'CUSTOMER_FUNDS_HELD',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: snap.customerFundsHeldAlloc,
                description: `Debit customer funds held for refund ${refund.refundNumber}`,
            });
        }
        if (snap.workerEarningsFrozenAlloc > 0) {
            entries.push({
                code: 'WORKER_EARNINGS_FROZEN',
                ownerType: 'WORKER',
                ownerId: workerId,
                direction: 'DEBIT',
                amountPaise: snap.workerEarningsFrozenAlloc,
                description: `Debit worker earnings frozen for refund ${refund.refundNumber}`,
            });
        }
        if (snap.workerEarningsPendingAlloc > 0) {
            entries.push({
                code: 'WORKER_EARNINGS_PENDING',
                ownerType: 'WORKER',
                ownerId: workerId,
                direction: 'DEBIT',
                amountPaise: snap.workerEarningsPendingAlloc,
                description: `Debit worker earnings pending for refund ${refund.refundNumber}`,
            });
        }
        if (snap.workerEarningsAvailableAlloc > 0) {
            entries.push({
                code: 'WORKER_EARNINGS_AVAILABLE',
                ownerType: 'WORKER',
                ownerId: workerId,
                direction: 'DEBIT',
                amountPaise: snap.workerEarningsAvailableAlloc,
                description: `Debit worker earnings available for refund ${refund.refundNumber}`,
            });
        }
        if (snap.platformCommissionRevenueAlloc > 0) {
            entries.push({
                code: 'PLATFORM_COMMISSION_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: snap.platformCommissionRevenueAlloc,
                description: `Debit platform commission revenue for refund ${refund.refundNumber}`,
            });
        }
        if (snap.customerPlatformFeeRevenueAlloc > 0) {
            entries.push({
                code: 'CUSTOMER_PLATFORM_FEE_REVENUE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: snap.customerPlatformFeeRevenueAlloc,
                description: `Debit platform fee revenue for refund ${refund.refundNumber}`,
            });
        }
        if (snap.taxPayableAlloc > 0) {
            entries.push({
                code: 'TAX_PAYABLE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: snap.taxPayableAlloc,
                description: `Debit tax payable for refund ${refund.refundNumber}`,
            });
        }
        if (snap.platformRefundExpenseAlloc > 0) {
            entries.push({
                code: 'PLATFORM_REFUND_EXPENSE',
                ownerType: 'SYSTEM',
                direction: 'DEBIT',
                amountPaise: snap.platformRefundExpenseAlloc,
                description: `Debit platform refund expense for refund ${refund.refundNumber}`,
            });
        }

        // Credit REFUND_PAYABLE (Liability)
        entries.push({
            code: 'REFUND_PAYABLE',
            ownerType: 'CUSTOMER',
            ownerId: customerId,
            direction: 'CREDIT',
            amountPaise: refund.approvedAmountPaise,
            description: `Credit refund payable to customer for refund ${refund.refundNumber}`,
        });

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'REFUND_APPROVED',
            businessEvent: 'REFUND_APPROVED',
            bookingId: refund.bookingId,
            customerId,
            workerId,
            idempotencyKey,
            description: `Refund approved for booking ${refund.bookingId}`,
            entries,
            ...requestMeta,
        });

        await LedgerPostingService.syncWorkerWallet(workerId);
        return res;
    }

    /**
     * Post REFUND_PROVIDER_PROCESSED journal entry.
     */
    static async postRefundProcessed(refund, requestMeta = {}) {
        const idempotencyKey = `REFUND_PROVIDER_PROCESSED:${refund.providerRefundId}`;
        const customerId = refund.customerId;
        const workerId = refund.workerId;

        const entries = [
            {
                code: 'REFUND_PAYABLE',
                ownerType: 'CUSTOMER',
                ownerId: customerId,
                direction: 'DEBIT',
                amountPaise: refund.approvedAmountPaise,
                description: `Debit refund payable for processed refund ${refund.refundNumber}`,
            },
            {
                code: 'PAYMENT_GATEWAY_CLEARING',
                ownerType: 'SYSTEM',
                direction: 'CREDIT',
                amountPaise: refund.approvedAmountPaise,
                description: `Credit payment gateway clearing for processed refund ${refund.refundNumber}`,
            }
        ];

        const res = await LedgerPostingService.postTransaction({
            transactionType: 'REFUND_PROCESSED',
            businessEvent: 'REFUND_PROVIDER_PROCESSED',
            bookingId: refund.bookingId,
            customerId,
            workerId,
            idempotencyKey,
            description: `Refund processed by payment gateway for booking ${refund.bookingId}`,
            entries,
            ...requestMeta,
        });

        await LedgerPostingService.syncWorkerWallet(workerId);
        return res;
    }
}

export default LedgerPostingService;
