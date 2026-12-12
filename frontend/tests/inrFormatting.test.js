import assert from 'node:assert/strict';
import { formatInrFromPaise, formatInrFromRupees, getBookingAmountBreakdown } from '../src/utils/formatters.js';

assert.equal(formatInrFromPaise(45000), '450');
assert.equal(formatInrFromPaise(135000), '1,350');
assert.equal(formatInrFromPaise(100), '1');
assert.equal(formatInrFromRupees(450), '450');
assert.equal(formatInrFromRupees('1350'), '1,350');
assert.equal(formatInrFromRupees(450.5), '450.50');

const breakdown = getBookingAmountBreakdown({
    pricingSnapshot: {
        baseAmountPaise: 50000,
        platformFeeAmountPaise: 5000,
        taxAmountPaise: 9900,
        discountAmountPaise: 0,
        customerTotalPaise: 64900,
        commissionAmountPaise: 5000,
        workerEarningPaise: 45000,
    },
});
assert.equal(breakdown.customerTotalPaise, 64900);
assert.equal(breakdown.platformFeePaise, 5000);
assert.equal(breakdown.taxAmountPaise, 9900);
assert.equal(breakdown.commissionAmountPaise, 5000);
assert.equal(breakdown.workerPayoutPaise, 45000);
assert.equal(breakdown.differencePaise, 14900);
assert.equal(breakdown.formulaValid, true);
assert.equal(formatInrFromPaise(breakdown.differencePaise), '149');

console.log('INR formatting tests passed.');
