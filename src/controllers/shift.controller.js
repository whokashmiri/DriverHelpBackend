
import { DriverShift } from "../models/DriverShift.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { emitShiftUpdate } from "../services/liveEvents.service.js";
import {
  getRiyadhDayEnd,
  isDifferentRiyadhDay,
} from "../services/midnightShiftClose.service.js";

import {
  notifySupervisorShiftStarted,
  notifySupervisorShiftEnded,
} from "../services/shiftNotification.service.js";

function canPerformDriverWork(user) {
  return (
    user?.canDeliverOrders === true &&
    (
      user?.role === "driver" ||
      user?.role === "supervisor"
    )
  );
}

function getShiftSupervisorId(user) {
  if (user.role === "driver") {
    return user.supervisor ?? null;
  }

  if (user.role === "supervisor") {
    return user._id;
  }

  return null;
}

/**
 * DRIVER
 * Start a new shift.
 */
export const startShift = asyncHandler(
  async (req, res) => {
    if (!canPerformDriverWork(req.user)) {
      res.status(403);

      throw new Error(
        "This user is not allowed to start a shift",
      );
    }

    const supervisorId =
      getShiftSupervisorId(req.user);

    if (!supervisorId) {
      res.status(400);

      throw new Error(
        "Unable to determine shift supervisor",
      );
    }

  
    const activeShift =
      await DriverShift.findOne({
        driver: req.user._id,
        status: "active",
      });

    if (activeShift) {
      res.status(409);

      throw new Error(
        "You already have an active shift",
      );
    }

    const shift =
      await DriverShift.create({
        driver: req.user._id,
        supervisor: supervisorId,
        startedAt: new Date(),
        status: "active",
      });

  
    // Live update for supervisor dashboard / map.
    emitShiftUpdate(shift);

    void notifySupervisorShiftStarted(shift).catch(
      (error) => {
        console.error(
          "[SHIFT PUSH] Start notification failed:",
          error,
        );
      },
    );

    res.status(201).json({
      success: true,
      message: "Shift started successfully",
      shift,
    });
  },
);

/**
 * DRIVER
 * Finish currently active shift.
 */
export const endShift = asyncHandler(
  async (req, res) => {
    if (!canPerformDriverWork(req.user)) {
      res.status(403);

      throw new Error(
        "This user is not allowed to end a shift",
      );
    }

    const shift =
      await DriverShift.findOne({
        driver: req.user._id,
        status: "active",
      });

    if (!shift) {
      res.status(404);

      throw new Error(
        "No active shift found",
      );
    }

    /*
     * A shift never runs past its own Riyadh day.
     * (It can still be open after midnight while an
     * overnight order was being finished.)
     */
    const now = new Date();

    const endedAt = isDifferentRiyadhDay(shift.startedAt, now)
      ? new Date(
          Math.max(
            getRiyadhDayEnd(shift.startedAt).getTime(),
            shift.startedAt.getTime(),
          ),
        )
      : now;

    const durationSeconds = Math.max(
      0,
      Math.floor(
        (
          endedAt.getTime() -
          shift.startedAt.getTime()
        ) / 1000,
      ),
    );

    shift.endedAt = endedAt;
    shift.durationSeconds = durationSeconds;
    shift.status = "completed";
    shift.endReason = "manual";

    await shift.save();

  
    // Live update for supervisor dashboard / map.
    emitShiftUpdate(shift);

    void notifySupervisorShiftEnded(shift).catch(
      (error) => {
        console.error(
          "[SHIFT PUSH] End notification failed:",
          error,
        );
      },
    );

    res.json({
      success: true,

      message: "Shift ended successfully",

      shift: {
        id: shift._id,

        startedAt: shift.startedAt,

        endedAt: shift.endedAt,

        durationSeconds: shift.durationSeconds,

        durationHours: Number(
          (
            shift.durationSeconds / 3600
          ).toFixed(2),
        ),

        status: shift.status,
      },
    });
  },
);

/**
 * DRIVER
 * Get currently active shift.
 */
export const getActiveShift = asyncHandler(
  async (req, res) => {
    const allUserShifts =
      await DriverShift.find({
        driver: req.user._id,
      })
        .sort({
          startedAt: -1,
        })
        .limit(5)
        .select(
          "_id driver supervisor status startedAt endedAt",
        )
        .lean();

    const shift =
      await DriverShift.findOne({
        driver: req.user._id,
        status: "active",
      }).sort({
        startedAt: -1,
      });

    res.json({
      success: true,
      shift,
    });
  },
);


export const getMyShifts = asyncHandler(
  async (req, res) => {
    const shifts =
      await DriverShift.find({
        driver: req.user._id,
      }).sort({
        startedAt: -1,
      });

    res.json({
      success: true,
      count: shifts.length,
      shifts,
    });
  },
);
