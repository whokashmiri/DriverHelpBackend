//services/midnightShiftClose.service.js

/*
 * MIDNIGHT SHIFT CLOSE
 *
 * Every shift belongs to one Riyadh calendar day.
 *
 * At Riyadh midnight every active shift that started
 * on a previous day is closed with
 *   endedAt = 23:59:59 of the day the shift started.
 *
 * Exception: if the driver still has an order that was
 * picked up BEFORE that midnight and is not finished yet,
 * the shift stays open. As soon as the last such order is
 * delivered / cancelled, closeShiftIfPastMidnight() closes
 * it with the same 23:59:59 end time, and the driver can
 * start a fresh shift for the new day.
 *
 * Orders crossing midnight get their deliveryTime capped
 * to 23:59:59 of the pickup day (see order.controller.js).
 */

import { DateTime } from "luxon";

import { DriverShift } from "../models/DriverShift.js";
import { Order } from "../models/Order.js";
import { emitShiftUpdate } from "./liveEvents.service.js";

export const TIME_ZONE = "Asia/Riyadh";

const CHECK_INTERVAL_MS = 30 * 1000;

let intervalId = null;
let running = false;

/*
 * 23:59:59.000 (Riyadh) of the calendar day containing `date`.
 */
export function getRiyadhDayEnd(date) {
  return DateTime.fromJSDate(new Date(date))
    .setZone(TIME_ZONE)
    .set({ hour: 23, minute: 59, second: 59, millisecond: 0 })
    .toUTC()
    .toJSDate();
}

/*
 * 00:00:00.000 (Riyadh) of the day AFTER the day containing `date`,
 * i.e. the midnight at which a shift started on that day must close.
 */
function getNextRiyadhMidnight(date) {
  return DateTime.fromJSDate(new Date(date))
    .setZone(TIME_ZONE)
    .startOf("day")
    .plus({ days: 1 })
    .toUTC()
    .toJSDate();
}

function getRiyadhTodayStart() {
  return DateTime.now()
    .setZone(TIME_ZONE)
    .startOf("day")
    .toUTC()
    .toJSDate();
}

/*
 * True when two dates fall on different Riyadh calendar days.
 */
export function isDifferentRiyadhDay(a, b) {
  const dayA = DateTime.fromJSDate(new Date(a)).setZone(TIME_ZONE);
  const dayB = DateTime.fromJSDate(new Date(b)).setZone(TIME_ZONE);

  return !dayA.hasSame(dayB, "day");
}

/*
 * Close one shift at 23:59:59 of its start day, unless the
 * driver still has an order picked up before that midnight.
 *
 * Returns the completed shift, or null when nothing changed.
 */
async function closeShiftAtMidnight(shift) {
  const midnight = getNextRiyadhMidnight(shift.startedAt);

  // Shift is still inside its own day.
  if (Date.now() < midnight.getTime()) {
    return null;
  }

  const openOvernightOrder = await Order.exists({
    rider: shift.driver,
    status: "picked_up",
    pickupTime: { $lt: midnight },
  });

  if (openOvernightOrder) {
    return null;
  }

  const startedAt = shift.startedAt;

  // Never end before the start (shift started at 23:59:59.x).
  const endedAt = new Date(
    Math.max(getRiyadhDayEnd(startedAt).getTime(), startedAt.getTime()),
  );

  const durationSeconds = Math.max(
    0,
    Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000),
  );

  /*
   * Conditional update: a manual End Shift or another
   * server instance may have closed it in the meantime.
   */
  const completed = await DriverShift.findOneAndUpdate(
    {
      _id: shift._id,
      status: "active",
    },
    {
      $set: {
        endedAt,
        durationSeconds,
        status: "completed",
        endReason: "midnight",
      },
    },
    {
      new: true,
      runValidators: true,
    },
  );

  if (!completed) {
    return null;
  }

  console.log("[MidnightClose] Shift closed:", {
    shiftId: completed._id.toString(),
    driverId: completed.driver.toString(),
    endedAt: completed.endedAt.toISOString(),
    durationSeconds: completed.durationSeconds,
  });

  emitShiftUpdate(completed);

  return completed;
}

/*
 * Called after a driver delivers / cancels an order.
 *
 * If their active shift started on a previous Riyadh day
 * and no pre-midnight order is left open, close it now.
 */
export async function closeShiftIfPastMidnight(driverId) {
  if (!driverId) {
    return null;
  }

  try {
    const shift = await DriverShift.findOne({
      driver: driverId,
      status: "active",
      startedAt: { $lt: getRiyadhTodayStart() },
    });

    if (!shift) {
      return null;
    }

    return await closeShiftAtMidnight(shift);
  } catch (error) {
    console.error("[MidnightClose] Driver close failed:", driverId, error);
    return null;
  }
}

/*
 * Close every active shift that started before today (Riyadh).
 */
export async function closeExpiredShifts() {
  if (running) {
    return;
  }

  running = true;

  try {
    const shifts = await DriverShift.find({
      status: "active",
      startedAt: { $lt: getRiyadhTodayStart() },
    });

    for (const shift of shifts) {
      try {
        await closeShiftAtMidnight(shift);
      } catch (error) {
        console.error(
          "[MidnightClose] Failed for shift:",
          shift._id.toString(),
          error,
        );
      }
    }
  } catch (error) {
    console.error("[MidnightClose] Cycle failed:", error);
  } finally {
    running = false;
  }
}

export function startMidnightShiftCloseService() {
  if (intervalId) {
    return;
  }

  console.log("[MidnightClose] Service started");

  // Catch up immediately (e.g. server was down at midnight).
  void closeExpiredShifts();

  intervalId = setInterval(() => {
    void closeExpiredShifts();
  }, CHECK_INTERVAL_MS);
}

export function stopMidnightShiftCloseService() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
