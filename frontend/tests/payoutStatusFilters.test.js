import assert from 'node:assert/strict';
import {
    filterPayoutsByStatus,
    getPayoutStatusCounts,
    getPayoutStatusGroup,
} from '../src/utils/payoutStatusFilters.mjs';

const payouts = [
    { _id: '1', status: 'REQUESTED' },
    { _id: '2', status: 'UNDER_REVIEW' },
    { _id: '3', status: 'PENDING' },
    { _id: '4', status: 'APPROVED' },
    { _id: '5', status: 'RESERVED' },
    { _id: '6', status: 'PROCESSING' },
    { _id: '7', status: 'PROCESSED' },
    { _id: '8', status: 'REJECTED' },
];

assert.equal(getPayoutStatusGroup('REQUESTED'), 'PENDING');
assert.equal(getPayoutStatusGroup('UNDER_REVIEW'), 'PENDING');
assert.equal(getPayoutStatusGroup('PENDING'), 'PENDING');
assert.equal(getPayoutStatusGroup('APPROVED'), 'PROCESSING');
assert.equal(getPayoutStatusGroup('RESERVED'), 'PROCESSING');
assert.equal(getPayoutStatusGroup('PROCESSING'), 'PROCESSING');
assert.equal(getPayoutStatusGroup('PROCESSED'), 'COMPLETED');
assert.equal(getPayoutStatusGroup('REJECTED'), 'REJECTED');

assert.deepEqual(getPayoutStatusCounts(payouts), {
    PENDING: 3,
    PROCESSING: 3,
    COMPLETED: 1,
    REJECTED: 1,
});

assert.deepEqual(filterPayoutsByStatus(payouts, 'PENDING').map((payout) => payout._id), ['1', '2', '3']);
assert.deepEqual(filterPayoutsByStatus(payouts, 'PROCESSING').map((payout) => payout._id), ['4', '5', '6']);
assert.deepEqual(filterPayoutsByStatus(payouts, 'COMPLETED').map((payout) => payout._id), ['7']);
assert.deepEqual(filterPayoutsByStatus(payouts, 'REJECTED').map((payout) => payout._id), ['8']);

console.log('Payout status filter tests passed.');
