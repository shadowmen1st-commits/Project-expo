import assert from 'node:assert/strict';
import { formatInrFromPaise, formatInrFromRupees } from '../src/utils/formatters.js';

assert.equal(formatInrFromPaise(45000), '450');
assert.equal(formatInrFromPaise(135000), '1,350');
assert.equal(formatInrFromPaise(100), '1');
assert.equal(formatInrFromRupees(450), '450');
assert.equal(formatInrFromRupees('1350'), '1,350');
assert.equal(formatInrFromRupees(450.5), '450.50');

console.log('INR formatting tests passed.');
