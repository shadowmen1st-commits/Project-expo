process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import {
    secureOtpHash,
    getActiveDurationSeconds,
    calculateWorkBill,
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

    const sixtyTen = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 70 * 60000));
    assert.equal(sixtyTen.overtimeMinutes, 5);
    assert.equal(sixtyTen.overtimeChargePaise, 2083);
    assert.equal(sixtyTen.finalChargePaise, 27083);

    const twoHours = calculateWorkBill(bookingAt(start), new Date(start.getTime() + 120 * 60000));
    assert.equal(twoHours.overtimeMinutes, 55);
    assert.equal(twoHours.overtimeChargePaise, 22917);
    assert.equal(twoHours.finalChargePaise, 47917);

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
    console.log('workTimer.test.js: PASS');
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
