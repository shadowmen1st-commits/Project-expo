import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/pages/BookingDetailsPage.jsx', import.meta.url), 'utf8');

assert.ok(source.includes('/start-otp/generate'));
assert.ok(source.includes('WORK_START_OTP:'));
assert.ok(source.includes('sessionStorage'));
assert.ok(source.includes('bookingData.startOtpEligible'));
assert.ok(source.includes('user?.role === \'CUSTOMER\''));
assert.ok(!source.includes('otpHash'));
assert.ok(!source.includes('startOtpHash'));

console.log('FRONTEND_OTP_VISIBILITY_PASS');
