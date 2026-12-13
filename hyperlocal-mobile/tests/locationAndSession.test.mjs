import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyLocationError,
  getPositionWithTimeout,
  isValidCoordinate,
} from '../src/utils/locationDetection.ts';
import { buildAvailabilityLocationKey } from '../src/utils/availabilityLocation.ts';
import {
  getOAuthCallbackTokens,
  isTerminalAuthenticationFailure,
} from '../src/utils/authSession.ts';

test('granted permission can still yield a browser position denial', () => {
  assert.equal(classifyLocationError({ code: 1, message: 'User denied Geolocation' }), 'permission-denied');
});

test('a granted GPS position resolves in one attempt', async () => {
  let attempts = 0;
  const position = { latitude: 28.6139, longitude: 77.209 };
  const resolvedPosition = await getPositionWithTimeout(async () => {
    attempts += 1;
    return position;
  }, 100);
  assert.deepEqual(resolvedPosition, position);
  assert.equal(attempts, 1);
});

test('an explicit permission denial is not treated as a GPS timeout', () => {
  assert.equal(classifyLocationError({ code: 'PERMISSION_DENIED' }), 'permission-denied');
});

test('location timeout is bounded and distinguishable from unavailable position', async () => {
  await assert.rejects(
    getPositionWithTimeout(() => new Promise(() => {}), 10),
    (error) => classifyLocationError(error) === 'timeout'
  );
  assert.equal(classifyLocationError({ code: 2, message: 'Position unavailable' }), 'unavailable');
});

test('manual address coordinates must be present and within geographic bounds', () => {
  assert.equal(isValidCoordinate(28.6139, 77.209), true);
  assert.equal(isValidCoordinate(null, null), false);
  assert.equal(isValidCoordinate(91, 77.209), false);
});

test('availability location key changes after a manual location is selected', () => {
  const noCoordinates = buildAvailabilityLocationKey({
    latitude: null,
    longitude: null,
    city: 'New Delhi',
    state: 'Delhi',
    postalCode: '110001',
  });
  const selectedAddress = buildAvailabilityLocationKey({
    latitude: 28.6139,
    longitude: 77.209,
    city: 'New Delhi',
    state: 'Delhi',
    postalCode: '110001',
  });
  assert.notEqual(selectedAddress, noCoordinates);
});

test('OAuth callback returns both tokens for persisted session restoration', () => {
  assert.deepEqual(
    getOAuthCallbackTokens({ token: 'access-token', refreshToken: 'refresh-token' }),
    { accessToken: 'access-token', refreshToken: 'refresh-token' }
  );
});

test('only unauthorized refresh responses invalidate stored session tokens', () => {
  assert.equal(isTerminalAuthenticationFailure(401), true);
  assert.equal(isTerminalAuthenticationFailure(403), true);
  assert.equal(isTerminalAuthenticationFailure(undefined), false);
  assert.equal(isTerminalAuthenticationFailure(503), false);
});
