process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import {
    computeFinalCustomerSettlement,
    secureOtpHash,
    getActiveDurationSeconds,
    calculateWorkBill,
    getFinalBillingSnapshot,
} from '../src/services/WorkTimerService.js';

const bookingAt = (startedAt, extraSeconds = 0) => ({
    actualWorkStartedAt: startedAt,
    durationMinutes: 60,
    pricingType: 'HOURLY',
    workPauseResumeEvents: [],
    workPausedAt: null,
    pricingSnapshot: {
        hourlyRatePaise: 25000,
        baseAmountPaise: 25000,
    },
});

async function main() {
    const start = new Date('2026-01-01T10:00:00.000Z');

    assert.equal(secureOtpHash('123456'), secureOtpHash('123456'));
    assert.notEqual(secureOtpHash('123456'), secureOtpHash('654321'));
    assert.equal(getActiveDurationSeconds(bookingAt(start), new Date(start.getTime() + 65 * 60000)), 3900);
    assert.equal(getActiveDurationSeconds(bookingAt(start), new Date(start.getTime() + 66 * 60000)), 3960);

    const sixtyFive = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 65 * 60000));
    assert.equal(sixtyFive.overtimeMinutes, 0);
    assert.equal(sixtyFive.finalChargePaise, 25000);

    const sixtySix = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 66 * 60000));
    assert.equal(sixtySix.overtimeMinutes, 1);
    assert.equal(sixtySix.overtimeChargePaise, 417);
    assert.equal(sixtySix.finalChargePaise, 25417);

    const eighty = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 80 * 60000));
    assert.equal(eighty.overtimeMinutes, 15);
    assert.equal(eighty.overtimeChargePaise, 6250);
    assert.equal(eighty.finalChargePaise, 31250);

    const sixty = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 60 * 60000));
    assert.equal(sixty.finalChargePaise, 25000);
    assert.equal(sixty.overtimeMinutes, 0);

    const completedAt = new Date(start.getTime() + 2 * 60000);
    const completedBooking = {
        ...bookingAt(start),
        bookingStatus: 'COMPLETED',
        actualWorkCompletedAt: completedAt,
        activeWorkDurationSeconds: 2 * 60,
    };
    const completedBill = calculateWorkBill(completedBooking, new Date(completedAt.getTime() + 2 * 86400000));
    assert.equal(getActiveDurationSeconds(completedBooking, new Date(completedAt.getTime() + 2 * 86400000)), 2 * 60);
    assert.equal(completedBill.activeDurationSeconds, 2 * 60);
    assert.equal(completedBill.activeWorkingMinutes, 2);
    assert.equal(completedBill.finalChargePaise, 25000);
    assert.equal(completedBill.overtimeChargePaise, 0);

    const legacyCompletedBooking = {
        ...bookingAt(start),
        bookingStatus: 'COMPLETED',
        completedAt: new Date(start.getTime() + 48 * 60 * 60 * 1000),
        activeWorkDurationSeconds: 2 * 60,
    };
    assert.equal(
        getActiveDurationSeconds(legacyCompletedBooking, new Date(start.getTime() + 72 * 60 * 60 * 1000)),
        2 * 60
    );

    const screenshotBooking = {
        ...bookingAt(start),
        pricingSnapshot: { hourlyRatePaise: 10000, baseAmountPaise: 10000 },
    };
    const screenshotAt = new Date(start.getTime() + 2845 * 60000);
    const runawayEstimate = calculateWorkBill(screenshotBooking, screenshotAt);
    const frozenScreenshotBill = calculateWorkBill({
        ...screenshotBooking,
        bookingStatus: 'COMPLETED',
        actualWorkCompletedAt: new Date(start.getTime() + 2 * 60000),
    }, screenshotAt);
    assert.equal(runawayEstimate.activeWorkingMinutes, 2845);
    assert.equal(runawayEstimate.billableMinutes, 2840);
    assert.equal(runawayEstimate.overtimeChargePaise, 463334);
    assert.equal(runawayEstimate.finalChargePaise, 473334);
    assert.equal(frozenScreenshotBill.activeWorkingMinutes, 2);
    assert.equal(frozenScreenshotBill.finalChargePaise, 10000);

    const legacyCompletedSnapshot = getFinalBillingSnapshot({
        bookingStatus: 'COMPLETED',
        paymentStatus: 'PAID',
        pricingType: 'HOURLY',
        durationMinutes: 120,
        totalAmount: 64900,
        taxAmount: 9900,
        baseAmount: 50000,
        finalBillPaise: 50000,
        actualWorkStartedAt: start,
        actualWorkCompletedAt: completedAt,
        activeWorkDurationSeconds: 120,
        pricingSnapshot: { hourlyRatePaise: 25000 },
        overtimeBillBreakdown: {
            activeDurationSeconds: 120,
            activeWorkingMinutes: 2,
            reservedLotDurationMinutes: 120,
            billableMinutes: 60,
            baseChargePaise: 50000,
            overtimeChargePaise: 0,
            graceMinutes: 5,
            finalChargePaise: 50000,
            hourlyRatePaise: 25000,
        },
    });
    assert.equal(legacyCompletedSnapshot.finalTotalPaise, 64900);
    assert.equal(legacyCompletedSnapshot.additionalAmountDuePaise, 0);
    assert.equal(legacyCompletedSnapshot.billableDurationMinutes, 60);
    assert.equal(legacyCompletedSnapshot.additionalChargePaise, 0);

    const thirty = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 30 * 60000));
    assert.equal(thirty.billableMinutes, 60);
    assert.equal(thirty.finalChargePaise, 25000);

    const seventyFive = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 75 * 60000));
    assert.equal(seventyFive.billableMinutes, 70);
    assert.equal(seventyFive.finalChargePaise, 29167);

    const sixtyTen = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 70 * 60000));
    assert.equal(sixtyTen.overtimeMinutes, 5);
    assert.equal(sixtyTen.overtimeChargePaise, 2084);
    assert.equal(sixtyTen.finalChargePaise, 27084);

    const twoHours = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 120 * 60000));
    assert.equal(twoHours.overtimeMinutes, 55);
    assert.equal(twoHours.overtimeChargePaise, 22917);
    assert.equal(twoHours.finalChargePaise, 47917);

    const threeHours = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 180 * 60000));
    assert.equal(threeHours.billableMinutes, 175);
    assert.equal(threeHours.finalChargePaise, 72917);

    const threeHalfHours = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 210 * 60000));
    assert.equal(threeHalfHours.billableMinutes, 205);
    assert.equal(threeHalfHours.finalChargePaise, 85417);

    const fourHours = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 240 * 60000));
    assert.equal(fourHours.billableMinutes, 235);
    assert.equal(fourHours.finalChargePaise, 97917);

    const fixed = calculateWorkBill({
        ...bookingAt(start),
        pricingType: 'DAILY',
    }, new Date(start.getTime() + 120 * 60000));
    assert.equal(fixed.overtimeChargePaise, 0);
    assert.equal(fixed.finalChargePaise, 25000);

    const paused = {
        ...bookingAt(start),
        workPauseResumeEvents: [
            { pausedAt: new Date(start.getTime() + 10 * 60000), resumedAt: new Date(start.getTime() + 20 * 60000) },
        ],
    };
    assert.equal(
        getActiveDurationSeconds(paused, new Date(start.getTime() + 30 * 60000)),
        20 * 60
    );

    // Additional customer settlement regression tests (initial payment ₹177 = ₹100 base + ₹50 platform fee + ₹27 tax)
    const paidBooking = {
        pricingType: 'HOURLY',
        durationMinutes: 60,
        paymentStatus: 'PAID',
        baseAmount: 10000,
        platformFee: 5000,
        taxAmount: 2700,
        totalAmount: 17700,
        pricingSnapshot: { hourlyRatePaise: 10000, taxPercentage: 18 },
        actualWorkStartedAt: start,
    };

    for (const paymentStatus of ['PAID', 'CAPTURED']) {
        const settledBooking = { ...paidBooking, paymentStatus };
        for (const [minutes, expectedOvertimePaise, expectedTaxPaise, expectedDuePaise, expectedStatus] of [
            [60, 0, 0, 0, 'NOT_REQUIRED'],
            [65, 0, 0, 0, 'NOT_REQUIRED'],
            [90, 4167, 750, 4917, 'PENDING'],
            [120, 9167, 1650, 10817, 'PENDING'],
        ]) {
            const bill = calculateWorkBill(settledBooking, new Date(start.getTime() + minutes * 60000));
            const settlement = computeFinalCustomerSettlement(settledBooking, bill);
            assert.equal(settlement.overtimeChargePaise, expectedOvertimePaise, `${paymentStatus} ${minutes}m overtime`);
            assert.equal(settlement.incrementalTaxPaise, expectedTaxPaise, `${paymentStatus} ${minutes}m incremental tax`);
            assert.equal(settlement.additionalAmountDuePaise, expectedDuePaise, `${paymentStatus} ${minutes}m additional due`);
            assert.equal(settlement.finalCustomerTotalPaise, 17700 + expectedDuePaise, `${paymentStatus} ${minutes}m final total`);
            assert.equal(settlement.outstandingPaymentStatus, expectedStatus, `${paymentStatus} ${minutes}m status`);
        }
    }

    // DEV-only +30m timer simulation & reset test
    const simBooking = {
        pricingType: 'HOURLY',
        durationMinutes: 60,
        pricingSnapshot: { hourlyRatePaise: 10000 },
        actualWorkStartedAt: start,
        devSimulatedElapsedSeconds: 0,
    };
    const t40 = new Date(start.getTime() + 40 * 60000);
    assert.equal(getActiveDurationSeconds(simBooking, t40), 40 * 60);
    simBooking.devSimulatedElapsedSeconds = 30 * 60;
    assert.equal(getActiveDurationSeconds(simBooking, t40), 70 * 60);
    const simBill = calculateWorkBill(simBooking, t40);
    assert.equal(simBill.overtimeMinutes, 5);
    assert.equal(simBill.billableMinutes, 65);
    simBooking.devSimulatedElapsedSeconds = 0;
    assert.equal(getActiveDurationSeconds(simBooking, t40), 40 * 60);

    // Exact worker service charge table for 60, 61, 65, 66, 70, 90, 120, 121 minutes (LOT=60 and LOT=120)
    for (const lotMinutes of [60, 120]) {
        const lotBooking = {
            pricingType: 'HOURLY',
            durationMinutes: lotMinutes,
            pricingSnapshot: { hourlyRatePaise: 10000 },
            actualWorkStartedAt: start,
        };
        for (const [minutes, expectedChargePaise] of [
            [60, 10000],
            [61, 10000],
            [65, 10000],
            [66, 10167],
            [70, 10834],
            [90, 14167],
            [120, 19167],
            [121, 19334],
            [185, 30000],
        ]) {
            const bill = calculateWorkBill(lotBooking, new Date(start.getTime() + minutes * 60000));
            assert.equal(bill.finalChargePaise, expectedChargePaise, `LOT=${lotMinutes} ${minutes}m finalChargePaise`);
        }
    }

    console.log('workTimer.test.js: PASS');
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
