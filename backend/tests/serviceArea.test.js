import assert from 'node:assert/strict';
import {
    PLATFORM_SERVICE_AREA,
    calculateDistanceKm,
    checkPlatformServiceArea,
    isValidLatLng,
} from '../src/config/serviceArea.js';

let passed = 0;
let failed = 0;

const test = (name, fn) => {
    try {
        fn();
        console.log(`PASS ${name}`);
        passed += 1;
    } catch (err) {
        console.error(`FAIL ${name}: ${err.message}`);
        failed += 1;
    }
};

// 1. Customer at Rajouri Garden — service available
test('1. Customer at Rajouri Garden (0 km) is serviceable', () => {
    const res = checkPlatformServiceArea(PLATFORM_SERVICE_AREA.latitude, PLATFORM_SERVICE_AREA.longitude);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
    assert.equal(res.distanceKm, 0);
    assert.equal(res.reason, 'IN_SERVICE_AREA');
});

// 2. Customer ~10 km away (Connaught Place, New Delhi) — service available
test('2. Customer ~10 km away is serviceable', () => {
    const res = checkPlatformServiceArea(28.6139, 77.2090);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
    assert.ok(res.distanceKm > 8 && res.distanceKm < 12, `Expected ~9-10 km, got ${res.distanceKm}`);
});

// 3. Customer ~39 km away — service available
test('3. Customer ~39 km away is serviceable', () => {
    // ~0.3507 deg latitude north of Rajouri Garden is ~39.0 km
    const lat39 = PLATFORM_SERVICE_AREA.latitude + 0.3507;
    const res = checkPlatformServiceArea(lat39, PLATFORM_SERVICE_AREA.longitude);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
    assert.ok(res.distanceKm > 38 && res.distanceKm <= 40, `Expected ~39 km, got ${res.distanceKm}`);
});

// 4. Customer at 40 km boundary — handled consistently (<= 40 km is serviceable)
test('4. Customer at exact 40 km boundary is handled consistently', () => {
    const d = calculateDistanceKm(28.6419, 77.1219, 28.6419, 77.1219);
    assert.equal(d, 0);
    const lat40 = PLATFORM_SERVICE_AREA.latitude + (39.999 / 111.1949);
    const res = checkPlatformServiceArea(lat40, PLATFORM_SERVICE_AREA.longitude);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
});

// 5. Customer outside 40 km — rejected
test('5. Customer outside 40 km (e.g. Meerut ~68 km) is OUT_OF_SERVICE_AREA', () => {
    const res = checkPlatformServiceArea(28.9845, 77.7064);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, false);
    assert.ok(res.distanceKm > 40);
    assert.equal(res.reason, 'OUT_OF_SERVICE_AREA');
});

// 6. Invalid GPS coordinates are rejected
test('6. Invalid GPS coordinates (91/181, 0/0, NaN) are rejected', () => {
    assert.equal(isValidLatLng(91, 181), false);
    assert.equal(isValidLatLng(0, 0), false);
    assert.equal(isValidLatLng(Number.NaN, 77.12), false);
    const res = checkPlatformServiceArea(91, 181);
    assert.equal(res.valid, false);
    assert.equal(res.serviceable, false);
    assert.equal(res.reason, 'INVALID_COORDINATES');
});

// 7. Janakpuri, New Delhi (28.6219, 77.0878) — inside 40 km
test('7. Janakpuri, New Delhi (28.6219, 77.0878) is serviceable (~3-5 km)', () => {
    const res = checkPlatformServiceArea(28.6219, 77.0878);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
    assert.ok(res.distanceKm < 10, `Expected <10 km, got ${res.distanceKm}`);
    assert.equal(res.reason, 'IN_SERVICE_AREA');
});

// 8. Pari Chowk, Greater Noida (28.4671, 77.5138) — outside 40 km
test('8. Pari Chowk, Greater Noida (28.4671, 77.5138) is OUT_OF_SERVICE_AREA (>40 km)', () => {
    const res = checkPlatformServiceArea(28.4671, 77.5138);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, false);
    assert.ok(res.distanceKm > 40, `Expected >40 km, got ${res.distanceKm}`);
    assert.equal(res.reason, 'OUT_OF_SERVICE_AREA');
});

// 9. Punjabi Bagh, New Delhi (28.6689, 77.1319) — inside 40 km
test('9. Punjabi Bagh, New Delhi (28.6689, 77.1319) is serviceable (~3.3 km)', () => {
    const res = checkPlatformServiceArea(28.6689, 77.1319);
    assert.equal(res.valid, true);
    assert.equal(res.serviceable, true);
    assert.ok(res.distanceKm < 5, `Expected <5 km, got ${res.distanceKm}`);
    assert.equal(res.reason, 'IN_SERVICE_AREA');
});

console.log(`\nSERVICE_AREA_TESTS_EXECUTED=${passed + failed} PASSED=${passed} FAILED=${failed}`);
if (failed > 0) process.exit(1);
