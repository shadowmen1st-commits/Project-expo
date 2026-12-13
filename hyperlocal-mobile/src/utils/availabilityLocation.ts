export function buildAvailabilityLocationKey(location: {
  latitude: number | null;
  longitude: number | null;
  city: string;
  state: string;
  postalCode: string;
}): string {
  return [
    location.latitude ?? '',
    location.longitude ?? '',
    location.city.trim(),
    location.state.trim(),
    location.postalCode.trim(),
  ].join('|');
}
