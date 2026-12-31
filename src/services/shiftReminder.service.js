import { User } from "../models/User.js";
import { DriverLocation } from "../models/DriverLocation.js";
import { DriverShift } from "../models/DriverShift.js";
import { NotificationReminder } from "../models/NotificationReminder.js";

import { getIdleSettings, getStationarySince } from "./idle.service.js";
import { sendPushToDriver } from "./push.service.js";

const RIYADH_TIME_ZONE = "Asia/Riyadh";
const RIYADH_OFFSET = "+03:00";

const FOURTEEN_HOURS_MS = 14 * 60 * 60 * 1000;

// const FOURTEEN_HOURS_MS =
//   5 * 60 * 1000;

function getRiyadhDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: RIYADH_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function getRiyadhDayBounds(dateKey) {
  const start = new Date(`${dateKey}T00:00:00${RIYADH_OFFSET}`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  return { start, end };
}

function hasPushTokens(driver) {
  return Array.isArray(driver?.pushTokens) && driver.pushTokens.length > 0;
}

async function createReminderOnce({
  driverId,
  type,
  referenceKey,
  shiftId = null,
}) {
  try {
    return await NotificationReminder.create({
      driver: driverId,
      type,
      referenceKey,
      shift: shiftId,
      status: "processing",
      attempts: 1,
      lastAttemptAt: new Date(),
      lockedUntil: new Date(Date.now() + 5 * 60 * 1000),
    });
  } catch (error) {
    if (error.code === 11000) {
      return null;
    }

    throw error;
  }
}

async function finishReminder(reminder, result) {
  const submitted = result.pushTickets.length > 0;

  await NotificationReminder.updateOne(
    { _id: reminder._id },
    {
      $set: {
        status: submitted ? "submitted" : "failed",

        submittedAt: submitted ? new Date() : null,

        pushTickets: result.pushTickets,
        pushTicketIds: result.pushTicketIds,

        lockedUntil: null,

        lastError: submitted ? null : "No push tickets were accepted",
      },
    },
  );

  return submitted;
}

async function failReminder(reminder, error) {
  await NotificationReminder.updateOne(
    { _id: reminder._id },
    {
      $set: {
        status: "failed",
        lockedUntil: null,
        lastError: String(error?.message || error).slice(0, 500),
      },
    },
  );
}

export async function processMorningReminders(now = new Date()) {
  const riyadh = getRiyadhDateTime(now);

  if (riyadh.hour !== 7) {
    return;
  }

  const { start, end } = getRiyadhDayBounds(riyadh.date);

  const drivers = User.find({
    role: "driver",
    isActive: true,
    "pushTokens.0": { $exists: true },
  }).select("+pushTokens");

  for await (const driver of drivers.cursor()) {
    try {
      if (!hasPushTokens(driver)) {
        continue;
      }

      const activeShift = await DriverShift.exists({
        driver: driver._id,
        status: "active",
      });

      if (activeShift) {
        continue;
      }

      const startedToday = await DriverShift.exists({
        driver: driver._id,
        startedAt: {
          $gte: start,
          $lt: end,
        },
      });

      if (startedToday) {
        continue;
      }

      const reminder = await createReminderOnce({
        driverId: driver._id,
        type: "shift_not_started",
        referenceKey: riyadh.date,
      });

      if (!reminder) {
        continue;
      }

      try {
        // Recheck immediately before send.
        const shiftExists = await DriverShift.exists({
          driver: driver._id,
          $or: [
            { status: "active" },
            {
              startedAt: {
                $gte: start,
                $lt: end,
              },
            },
          ],
        });

        if (shiftExists) {
          await failReminder(
            reminder,
            new Error("Skipped: driver has started a shift"),
          );
          continue;
        }

        const result = await sendPushToDriver({
          driver,
          title: "ابدأ مناوبتك",
          body: "صباح الخير! لم تبدأ مناوبتك بعد. يرجى بدء المناوبة.",
          data: {
            type: "shift_not_started",
            date: riyadh.date,
          },
        });

        await finishReminder(reminder, result);
      } catch (error) {
        await failReminder(reminder, error);
        console.error("[REMINDER] Morning send failed:", error);
      }
    } catch (error) {
      console.error(
        "[REMINDER] Morning driver error:",
        String(driver._id),
        error,
      );
    }
  }
}

export async function processOverdueReminders(now = new Date()) {
  const cutoff = new Date(now.getTime() - FOURTEEN_HOURS_MS);

  const shifts = DriverShift.find({
    status: "active",
    startedAt: { $lte: cutoff },
  });

  for await (const shift of shifts.cursor()) {
    try {
      const driver = await User.findOne({
        _id: shift.driver,
        role: "driver",
        isActive: true,
      }).select("+pushTokens");

      if (!driver || !hasPushTokens(driver)) {
        continue;
      }

      const reminder = await createReminderOnce({
        driverId: driver._id,
        type: "shift_overdue",
        referenceKey: String(shift._id),
        shiftId: shift._id,
      });

      if (!reminder) {
        continue;
      }

      try {
        // Recheck the exact shift.
        const stillActive = await DriverShift.exists({
          _id: shift._id,
          driver: driver._id,
          status: "active",
          startedAt: {
            $lte: cutoff,
          },
        });

        if (!stillActive) {
          await failReminder(
            reminder,
            new Error("Skipped: shift already ended"),
          );
          continue;
        }

        const result = await sendPushToDriver({
          driver,
          title: "Shift Reminder",
          body: "Your shift has been active for 14 hours. Please end your shift when you've finished working.",
          data: {
            type: "shift_overdue",
            shiftId: String(shift._id),
          },
        });

        const submitted = await finishReminder(reminder, result);

        if (submitted) {
          await DriverShift.updateOne(
            { _id: shift._id },
            {
              $set: {
                fourteenHourReminderSentAt: new Date(),
              },
            },
          );
        }
      } catch (error) {
        await failReminder(reminder, error);
        console.error("[REMINDER] Overdue send failed:", error);
      }
    } catch (error) {
      console.error(
        "[REMINDER] Overdue shift error:",
        String(shift._id),
        error,
      );
    }
  }
}

// Example: "3 ساعات و15 دقيقة"
function formatArabicDuration(ms) {
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  const format = (value, unit) =>
    new Intl.NumberFormat("ar-u-nu-latn", {
      style: "unit",
      unit,
      unitDisplay: "long",
    }).format(value);

  return [
    hours > 0 && format(hours, "hour"),
    (minutes > 0 || hours === 0) && format(minutes, "minute"),
  ]
    .filter(Boolean)
    .join(" و");
}

/*
 * Notifies the driver and the supervisor once per stop.
 * Uses the same rule as the "not moving" label on the live map.
 */
export async function processIdleReminders() {
  const shifts = await DriverShift.find({
    status: "active",
    isOnBreak: { $ne: true },
  })
    .select("driver supervisor startedAt isOnBreak breaks")
    .lean();

  if (shifts.length === 0) {
    return;
  }

  const [locations, supervisors] = await Promise.all([
    DriverLocation.find({ driver: { $in: shifts.map((s) => s.driver) } })
      .select("driver recordedAt idleAnchor")
      .lean(),
    User.find({ _id: { $in: shifts.map((s) => s.supervisor) } })
      .select("isActive idleAlert +pushTokens")
      .lean(),
  ]);

  const locationByDriver = new Map(
    locations.map((location) => [String(location.driver), location]),
  );
  const supervisorById = new Map(
    supervisors.map((supervisor) => [String(supervisor._id), supervisor]),
  );

  for (const shift of shifts) {
    try {
      const location = locationByDriver.get(String(shift.driver));
      const supervisor = supervisorById.get(String(shift.supervisor));
      const since = getStationarySince(location, shift);

      if (!since) {
        continue;
      }

      const idleMs =
        new Date(location.recordedAt).getTime() - new Date(since).getTime();

      if (idleMs < getIdleSettings(supervisor).hours * 60 * 60 * 1000) {
        continue;
      }

      const driver = await User.findOne({
        _id: shift.driver,
        isActive: true,
      }).select("name shortName +pushTokens");

      if (!driver) {
        continue;
      }

      const duration = formatArabicDuration(idleMs);
      const messages = [];

      if (hasPushTokens(driver)) {
        messages.push({
          driver,
          title: "أنت لا تتحرك",
          body: `لم تتحرك منذ فترة (${duration}). حاول أن تتحرك، فكل خطوة تقرّبك من هدفك. أنت قادر على ذلك! 💪`,
        });
      }

      // A supervisor who delivers only gets the driver message.
      if (
        supervisor?.isActive &&
        hasPushTokens(supervisor) &&
        String(supervisor._id) !== String(driver._id)
      ) {
        messages.push({
          driver: supervisor,
          title: "سائق لا يتحرك",
          body: `${driver.shortName || driver.name} لا يتحرك.\nمدة التوقف: ${duration}`,
        });
      }

      if (messages.length === 0) {
        continue;
      }

      const reminder = await createReminderOnce({
        driverId: driver._id,
        type: "driver_idle",
        referenceKey: `${shift._id}:${since}`,
        shiftId: shift._id,
      });

      if (!reminder) {
        continue;
      }

      // One failed recipient must not block the other.
      const results = await Promise.allSettled(
        messages.map((message) =>
          sendPushToDriver({
            ...message,
            data: {
              type: "driver_idle",
              driverId: String(driver._id),
              shiftId: String(shift._id),
            },
          }),
        ),
      );

      for (const result of results) {
        if (result.status === "rejected") {
          console.error("[REMINDER] Idle send failed:", result.reason);
        }
      }

      const sent = results
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      await finishReminder(reminder, {
        pushTickets: sent.flatMap((result) => result.pushTickets),
        pushTicketIds: sent.flatMap((result) => result.pushTicketIds),
      });
    } catch (error) {
      console.error("[REMINDER] Idle shift error:", String(shift._id), error);
    }
  }
}
