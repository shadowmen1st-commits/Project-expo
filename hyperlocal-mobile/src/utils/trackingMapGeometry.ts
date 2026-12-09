export interface TrackingCoordinate {
  latitude: number;
  longitude: number;
}

export interface TrackingMapPoint {
  x: number;
  y: number;
}

export interface TrackingRouteSegment {
  start: TrackingMapPoint;
  end: TrackingMapPoint;
  length: number;
  angleDegrees: number;
}

export interface TrackingMapGeometry {
  worker: TrackingMapPoint | null;
  destination: TrackingMapPoint | null;
  route: TrackingRouteSegment | null;
}

export function isValidCoordinate(latitude?: number | null, longitude?: number | null): boolean {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) {
    return false;
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return false;
  }
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

export function calculateStraightLineDistanceKm(
  worker: TrackingCoordinate | null,
  destination: TrackingCoordinate | null
): number | null {
  if (
    !worker ||
    !destination ||
    !isValidCoordinate(worker.latitude, worker.longitude) ||
    !isValidCoordinate(destination.latitude, destination.longitude)
  ) {
    return null;
  }

  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(destination.latitude - worker.latitude);
  const longitudeDelta = radians(destination.longitude - worker.longitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(worker.latitude)) *
      Math.cos(radians(destination.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const centralAngle = 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
  return Number((6371 * centralAngle).toFixed(2));
}

export function getTrackingMapGeometry(
  worker: TrackingCoordinate | null,
  destination: TrackingCoordinate | null,
  width: number,
  height: number,
  padding = 44
): TrackingMapGeometry {
  const validWorker =
    worker && isValidCoordinate(worker.latitude, worker.longitude) ? worker : null;
  const validDestination =
    destination && isValidCoordinate(destination.latitude, destination.longitude) ? destination : null;

  if (width <= 0 || height <= 0 || (!validWorker && !validDestination)) {
    return { worker: null, destination: null, route: null };
  }

  const inset = Math.min(padding, width / 2, height / 2);
  const destinationPoint = validDestination
    ? { x: width - inset, y: height / 2 }
    : null;
  let workerPoint: TrackingMapPoint | null = null;
  if (validWorker) {
    if (destinationPoint && validDestination) {
      const latitudeDelta = validWorker.latitude - validDestination.latitude;
      const longitudeDelta =
        ((validWorker.longitude - validDestination.longitude + 540) % 360) - 180;
      const meanLatitudeRadians =
        ((validWorker.latitude + validDestination.latitude) / 2) * (Math.PI / 180);
      const pixelsPerKilometer = 24;
      const deltaX =
        longitudeDelta * 111.32 * Math.cos(meanLatitudeRadians) * pixelsPerKilometer;
      const deltaY = latitudeDelta * 111.32 * pixelsPerKilometer;

      workerPoint = {
        x: Math.max(inset, Math.min(width - inset, destinationPoint.x + deltaX)),
        y: Math.max(inset, Math.min(height - inset, destinationPoint.y - deltaY)),
      };
    } else {
      workerPoint = { x: width / 2, y: height / 2 };
    }
  }
  if (!workerPoint || !destinationPoint) {
    return { worker: workerPoint, destination: destinationPoint, route: null };
  }

  const deltaX = destinationPoint.x - workerPoint.x;
  const deltaY = destinationPoint.y - workerPoint.y;
  return {
    worker: workerPoint,
    destination: destinationPoint,
    route: {
      start: workerPoint,
      end: destinationPoint,
      length: Math.hypot(deltaX, deltaY),
      angleDegrees: (Math.atan2(deltaY, deltaX) * 180) / Math.PI,
    },
  };
}
