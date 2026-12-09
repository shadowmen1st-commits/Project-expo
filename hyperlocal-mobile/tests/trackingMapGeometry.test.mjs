import assert from 'node:assert/strict';
import { calculateStraightLineDistanceKm, getTrackingMapGeometry } from '../src/utils/trackingMapGeometry.ts';

const destination = { latitude: 13.02, longitude: 77.62 };
const firstWorkerPosition = { latitude: 12.97, longitude: 77.58 };
const nextWorkerPosition = { latitude: 12.99, longitude: 77.60 };

const firstFrame = getTrackingMapGeometry(firstWorkerPosition, destination, 320, 188);
const nextFrame = getTrackingMapGeometry(nextWorkerPosition, destination, 320, 188);

assert.notDeepEqual(nextFrame.worker, firstFrame.worker, 'worker marker moves when GPS coordinates change');
assert.notDeepEqual(nextFrame.route, firstFrame.route, 'connecting line updates with the changed GPS position');
assert.notEqual(
  calculateStraightLineDistanceKm(firstWorkerPosition, destination),
  calculateStraightLineDistanceKm(nextWorkerPosition, destination),
  'reported straight-line distance follows the latest GPS position'
);

assert.equal(
  getTrackingMapGeometry({ latitude: 91, longitude: 77 }, destination, 320, 188).route,
  null,
  'invalid GPS coordinates do not produce a route line'
);
assert.equal(
  calculateStraightLineDistanceKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }),
  111.19,
  'valid zero-valued coordinates are handled'
);

console.log('Tracking map geometry: GPS movement, route updates, and invalid-coordinate cases passed.');
