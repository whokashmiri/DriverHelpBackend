//services/idle.service.js

export const DEFAULT_IDLE_SETTINGS = { hours: 3, radiusMeters: 50 };

const LIMITS = {
  hours: { min: 0.25, max: 24 },
  radiusMeters: { min: 10, max: 5000 },
};

const EARTH_RADIUS_METERS = 6371000;

export function getIdleSettings(supervisor) {
  return {
    hours: supervisor?.idleAlert?.hours ?? DEFAULT_IDLE_SETTINGS.hours,
    radiusMeters:
      supervisor?.idleAlert?.radiusMeters ?? DEFAULT_IDLE_SETTINGS.radiusMeters,
  };
}

/*
 * Accepts hours, radiusMeters or both.
 */
export function parseIdleSettings(payload) {
  const settings = {};

  for (const [key, { min, max }] of Object.entries(LIMITS)) {
    const value = payload?.[key];

    if (value === undefined) continue;

    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    ) {
      const error = new Error(`${key} must be between ${min} and ${max}`);
      error.statusCode = 400;
      throw error;
    }

    settings[key] = value;
  }

  if (Object.keys(settings).length === 0) {
    const error = new Error("hours or radiusMeters is required");
    error.statusCode = 400;
    throw error;
  }

  return settings;
}

export function distanceMeters(a, b) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.latitude)) *
      Math.cos(toRadians(b.latitude)) *
      Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/*
 * True when the point is outside the radius around the reference point.
 * A jump smaller than the GPS error of the point itself is not movement.
 */
export function hasLeftAnchor(anchor, point, radiusMeters) {
  if (!anchor?.since) {
    return true;
  }

  return (
    distanceMeters(anchor, point) > Math.max(radiusMeters, point.accuracy ?? 0)
  );
}

/*
 * When the driver stopped moving, counted inside the active shift only.
 * Null while off shift or on a break; the count restarts after a break.
 */
export function getStationarySince(location, shift) {
  if (!location?.idleAnchor?.since || !shift || shift.isOnBreak) {
    return null;
  }

  const times = [location.idleAnchor.since, shift.startedAt];

  for (const item of shift.breaks ?? []) {
    if (item.endedAt) times.push(item.endedAt);
  }

  return new Date(
    Math.max(...times.map((time) => new Date(time).getTime())),
  ).toISOString();
}
