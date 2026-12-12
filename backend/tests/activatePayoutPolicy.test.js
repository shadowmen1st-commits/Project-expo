import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPolicyPlan, REPOSITORY_PROPOSED_POLICY } from '../scripts/activatePayoutPolicy.js';

test('existing effective active policy requires no write', () => {
    const plan = buildPolicyPlan([{
        _id: 'existing',
        isActive: true,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        ...REPOSITORY_PROPOSED_POLICY,
    }], new Date('2026-12-11T00:00:00.000Z'));
    assert.equal(plan.action, 'NONE_EXISTING_EFFECTIVE_POLICY');
});

test('multiple effective active policies abort activation', () => {
    const plan = buildPolicyPlan([
        { _id: 'one', isActive: true, effectiveFrom: new Date('2026-01-01') },
        { _id: 'two', isActive: true, effectiveFrom: new Date('2026-01-02') },
    ], new Date('2026-12-11T00:00:00.000Z'));
    assert.equal(plan.action, 'ABORT_MULTIPLE_EFFECTIVE_POLICIES');
});

test('exact inactive repository policy is activated instead of overwritten', () => {
    const plan = buildPolicyPlan([{
        _id: 'inactive',
        isActive: false,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        minimumPayoutPaise: 10000,
        maximumPayoutPaise: 500000,
        dailyPayoutLimitPaise: 200000,
        monthlyPayoutLimitPaise: 1000000,
        maximumDailyRequests: 3,
    }], new Date('2026-12-11T00:00:00.000Z'));
    assert.equal(plan.action, 'ACTIVATE_EXISTING_EXACT_POLICY');
});

test('missing policy produces create proposal', () => {
    const plan = buildPolicyPlan([], new Date('2026-12-11T00:00:00.000Z'));
    assert.equal(plan.action, 'CREATE_PROPOSED_POLICY');
});
