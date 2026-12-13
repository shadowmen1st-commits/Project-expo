const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('worker booking actions attach stored access token explicitly', () => {
  const bookingsPath = path.resolve(__dirname, '../src/app/(worker)/bookings.tsx');
  const source = fs.readFileSync(bookingsPath, 'utf8');

  assert.match(source, /getAuthenticatedHeaders/);
  assert.match(source, /\/bookings\/\$\{bookingId\}\/work-status/);
  assert.match(source, /\/bookings\/\$\{bookingId\}\/complete-work/);
  assert.match(source, /\/bookings\/\$\{bookingId\}\/pause-work/);
  assert.match(source, /\/bookings\/\$\{bookingId\}\/resume-work/);
  assert.match(source, /onPress=\{\(\) => completeWork\(bookingId\)\}/);
  assert.doesNotMatch(source, /onPress=\{\(\) => handleBookingAction\(bookingId, 'request-completion'\)\}/);
});

test('auth storage writes tokens to SecureStore and AsyncStorage fallback', () => {
  const storagePath = path.resolve(__dirname, '../src/utils/storage.ts');
  const source = fs.readFileSync(storagePath, 'utf8');

  assert.match(source, /SecureStore\.setItemAsync/);
  assert.match(source, /AsyncStorage\.setItem/);
  assert.match(source, /SecureStore\.getItemAsync/);
  assert.match(source, /AsyncStorage\.getItem/);
});
