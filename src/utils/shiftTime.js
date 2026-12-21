// utils/shiftTime.js

function toMs(value) {
  return new Date(value).getTime();
}

function overlapMs(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(aStart, bStart);
  const end = Math.min(aEnd, bEnd);

  return end > start ? end - start : 0;
}

export function getShiftBreakOverlapSeconds(
  shift,
  shiftEnd,
  rangeStart,
  rangeEnd,
) {
  const breaks = Array.isArray(shift?.breaks) ? shift.breaks : [];

  if (breaks.length === 0 || !shiftEnd) {
    return 0;
  }

  const shiftStartMs = toMs(shift.startedAt);
  const shiftEndMs = toMs(shiftEnd);
  const windowStart = Math.max(shiftStartMs, toMs(rangeStart));
  const windowEnd = Math.min(shiftEndMs, toMs(rangeEnd));

  if (windowEnd <= windowStart) {
    return 0;
  }

  let totalMs = 0;

  for (const item of breaks) {
    if (!item?.startedAt) continue;

    const breakStart = toMs(item.startedAt);
    const breakEnd = item.endedAt ? toMs(item.endedAt) : shiftEndMs;

    totalMs += overlapMs(breakStart, breakEnd, windowStart, windowEnd);
  }

  return Math.floor(totalMs / 1000);
}

export function getShiftWorkedSeconds(shift, shiftEnd, rangeStart, rangeEnd) {
  if (!shift?.startedAt || !shiftEnd) {
    return 0;
  }

  const total = Math.floor(
    overlapMs(
      toMs(shift.startedAt),
      toMs(shiftEnd),
      toMs(rangeStart),
      toMs(rangeEnd),
    ) / 1000,
  );

  const onBreak = getShiftBreakOverlapSeconds(
    shift,
    shiftEnd,
    rangeStart,
    rangeEnd,
  );

  return Math.max(0, total - onBreak);
}

export function closeOpenBreak(shift, at) {
  const breaks = Array.isArray(shift.breaks) ? shift.breaks : [];
  const open = breaks.length > 0 ? breaks[breaks.length - 1] : null;

  if (open && !open.endedAt) {
    open.endedAt = new Date(Math.max(toMs(open.startedAt), toMs(at)));
  }

  shift.isOnBreak = false;
  shift.breakSeconds = getShiftBreakOverlapSeconds(
    shift,
    at,
    shift.startedAt,
    at,
  );
}

export function getCurrentBreakStartedAt(shift) {
  if (!shift?.isOnBreak) return null;

  const breaks = Array.isArray(shift.breaks) ? shift.breaks : [];
  const open = breaks.length > 0 ? breaks[breaks.length - 1] : null;

  return open && !open.endedAt ? open.startedAt : null;
}
