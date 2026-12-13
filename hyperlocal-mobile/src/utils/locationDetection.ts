export type LocationFailureKind = 'permission-denied' | 'timeout' | 'unavailable';
const configuredTimeout = Number(process.env.EXPO_PUBLIC_LOCATION_TIMEOUT_MS);
export const LOCATION_TIMEOUT_MS = Number.isFinite(configuredTimeout) && configuredTimeout > 0
  ? configuredTimeout
  : 12000;

export function isValidCoordinate(latitude?: number | null, longitude?: number | null): boolean {
  return latitude !== null &&
    latitude !== undefined &&
    longitude !== null &&
    longitude !== undefined &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;
}

export class LocationDetectionError extends Error {
  public readonly kind: LocationFailureKind;

  constructor(
    kind: LocationFailureKind,
    message: string
  ) {
    super(message);
    this.name = 'LocationDetectionError';
    this.kind = kind;
  }
}

export function classifyLocationError(error: unknown): LocationFailureKind {
  const candidate = error as { code?: number | string; message?: string; name?: string } | null;
  const code = candidate?.code;
  const message = candidate?.message || '';

  if (
    code === 1 ||
    code === 'PERMISSION_DENIED' ||
    /denied|permission/i.test(message)
  ) {
    return 'permission-denied';
  }
  if (code === 3 || code === 'TIMEOUT' || /timed?\s*out|timeout/i.test(message)) {
    return 'timeout';
  }
  return 'unavailable';
}

export function getLocationFailureMessage(kind: LocationFailureKind): string {
  if (kind === 'permission-denied') {
    return 'Your browser or device denied access to the current position. You can still select an address manually.';
  }
  if (kind === 'timeout') {
    return 'Location detection timed out. You can try again or select an address manually.';
  }
  return 'Your current position is unavailable. You can try again or select an address manually.';
}

export function getPositionWithTimeout<T>(
  getPosition: () => Promise<T>,
  timeoutMs: number
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new LocationDetectionError('timeout', 'Location request timed out.'));
    }, timeoutMs);

    Promise.resolve().then(getPosition).then(
      (position) => {
        clearTimeout(timer);
        resolve(position);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
