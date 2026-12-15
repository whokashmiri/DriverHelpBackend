import mongoose from "mongoose";
import { emitOrderUpdate } from "../services/liveEvents.service.js";
import { DateTime } from "luxon";
import { Order } from "../models/Order.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { uploadBufferToCloudinary } from "../utils/uploadToCloudinary.js";
import { getNextOrderId } from "../services/orderSequence.service.js";
import { User } from "../models/User.js";
import {
  closeShiftIfPastMidnight,
  getRiyadhDayEnd,
  isDifferentRiyadhDay,
} from "../services/midnightShiftClose.service.js";

import {
  notifyOrderStatusChange,
} from "../services/orderNotification.service.js";
const TIME_ZONE = "Asia/Riyadh";


function canDeliverOrders(
  user,
) {
  return (
    user?.isActive === true &&
    user?.canDeliverOrders === true &&
    (
      user?.role ===
        "driver" ||
      user?.role ===
        "supervisor"
    )
  );
}

function getOrderSupervisorId(
  user,
) {
  /*
   * Normal driver:
   * order belongs to assigned supervisor.
   */
  if (
    user.role ===
    "driver"
  ) {
    return (
      user.supervisor ??
      null
    );
  }

  /*
   * Supervisor working in
   * driver mode:
   * supervisor owns their
   * own delivery order.
   */
  if (
    user.role ===
    "supervisor"
  ) {
    return user._id;
  }

  return null;
}

const CANCELLATION_REASONS = [
  "customer_unavailable",
  "wrong_address",
  "vehicle_issue",
  "order_issue",
  "emergency",
  "other",
];

function parseDate(value, fieldName) {
  if (!value) return new Date();

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    const error = new Error(`${fieldName} must be a valid date`);
    error.statusCode = 400;
    throw error;
  }

  return date;
}

async function resolveSupervisorOrderRider(
  req,
  driverId,
) {
  if (
    !driverId
  ) {
    const error =
      new Error(
        "driverId is required",
      );

    error.statusCode =
      400;

    throw error;
  }

  const requestedDriverId =
    String(
      driverId,
    ).trim();

  if (
    !mongoose.Types.ObjectId.isValid(
      requestedDriverId,
    )
  ) {
    const error =
      new Error(
        "Invalid driverId",
      );

    error.statusCode =
      400;

    throw error;
  }

  const supervisorId =
    req.user._id.toString();

  const isSupervisorSelf =
    requestedDriverId ===
    supervisorId;

  /*
   * Supervisor viewing their
   * own delivery orders.
   */
  if (
    isSupervisorSelf
  ) {
    if (
      req.user
        .canDeliverOrders !==
      true
    ) {
      const error =
        new Error(
          "Supervisor is not allowed to perform driver work",
        );

      error.statusCode =
        403;

      throw error;
    }

    return {
      riderId:
        req.user._id,

      isSupervisorSelf:
        true,
    };
  }

  /*
   * Normal managed driver.
   */
  const managedDriver =
    await User.findOne({
      _id:
        requestedDriverId,

      role:
        "driver",

      supervisor:
        req.user._id,
    }).select(
      "_id",
    );

  if (
    !managedDriver
  ) {
    const error =
      new Error(
        "Driver not found",
      );

    error.statusCode =
      404;

    throw error;
  }

  return {
    riderId:
      managedDriver._id,

    isSupervisorSelf:
      false,
  };
}

function getRiyadhTodayRange() {
  const now =
    DateTime.now().setZone(
      TIME_ZONE
    );

  const start = now
    .startOf("day")
    .toUTC()
    .toJSDate();

  const end = now
    .endOf("day")
    .toUTC()
    .toJSDate();

  return {
    start,
    end,
  };
}
function getFile(
  files,
  fieldName,
) {
  const file =
    files?.[fieldName]?.[0];

  if (!file) {
    const error = new Error(
      `${fieldName} is required`,
    );

    error.statusCode = 400;

    throw error;
  }

  if (
    !file.buffer ||
    file.buffer.length === 0
  ) {
    const error = new Error(
      `${fieldName} is empty`,
    );

    error.statusCode = 400;

    throw error;
  }

  if (
    !file.mimetype?.startsWith(
      "image/",
    )
  ) {
    const error = new Error(
      `${fieldName} must be an image`,
    );

    error.statusCode = 400;

    throw error;
  }

  return file;
}

function getImageFiles(
  files,
  fieldName
) {
  const imageFiles =
    files?.[fieldName] ?? [];

  if (!Array.isArray(imageFiles)) {
    return [];
  }

  for (const file of imageFiles) {
    if (
      !file.buffer ||
      file.buffer.length === 0
    ) {
      const error =
        new Error(
          `${fieldName} contains an empty file`
        );

      error.statusCode = 400;

      throw error;
    }

    if (
      !file.mimetype?.startsWith(
        "image/"
      )
    ) {
      const error =
        new Error(
          `${fieldName} must contain images only`
        );

      error.statusCode = 400;

      throw error;
    }
  }

  return imageFiles;
}

/**
 * DRIVER
 * Step 1:
 * Driver takes pickup photo and creates the order.
 */
export const createPickupOrder =
  asyncHandler(
    async (req, res) => {
   if (
  !canDeliverOrders(
    req.user,
  )
) {
  res.status(403);

  throw new Error(
    "This user is not allowed to create delivery orders",
  );
}

const supervisorId =
  getOrderSupervisorId(
    req.user,
  );

if (!supervisorId) {
  res.status(400);

  throw new Error(
    "Unable to determine order supervisor",
  );
}

      const pickupFile =
        getFile(
          req.files,
          "pickupPhoto"
        );

      const pickupTime =
        parseDate(
          req.body.pickupTime,
          "pickupTime"
        );

      /*
       * A driver may hold multiple active
       * (picked_up) deliveries at once.
       * Each one is completed / cancelled
       * individually by its id.
       */

      // console.log(
      //   "[Pickup] file received",
      //   {
      //     fieldname:
      //       pickupFile.fieldname,

      //     mimetype:
      //       pickupFile.mimetype,

      //     size:
      //       pickupFile.size,

      //     bufferSize:
      //       pickupFile.buffer
      //         ?.length,
      //   }
      // );

      const pickupUpload =
        await uploadBufferToCloudinary(
          pickupFile.buffer,
          "delivery-app/pickup"
        );

      if (
        !pickupUpload?.secure_url ||
        !pickupUpload?.public_id
      ) {
        throw new Error(
          "Pickup image upload failed"
        );
      }

      /*
       * Generate permanent unique order ID.
       *
       * Example:
       * 100001
       * 100002
       * 100003
       */
      const orderId =
        await getNextOrderId();

      const order =
        await Order.create({
          orderId,

          rider:
            req.user._id,

          supervisor:
            supervisorId,

          pickupPhoto: {
            url:
              pickupUpload.secure_url,

            publicId:
              pickupUpload.public_id,

            takenAt:
              pickupTime,
          },

          pickupTime,

          status:
            "picked_up",

          notes:
            req.body.notes?.trim() ||
            "",
        });

      emitOrderUpdate(order);

      res.status(201).json({
        success: true,

        message:
          "Pickup order created",

        order,
      });
    }
  );

/**
 * DRIVER
 * Step 2:
 * Driver takes delivery photo and completes the order.
 */
export const completeOrderDelivery =
  asyncHandler(
    async (req, res) => {
    if (
  !canDeliverOrders(
    req.user,
  )
) {
  res.status(403);

  throw new Error(
    "This user is not allowed to complete delivery orders",
  );
}

      const deliveryFile =
        getFile(
          req.files,
          "deliveryPhoto",
        );

      const deliveryTime =
        parseDate(
          req.body.deliveryTime,
          "deliveryTime",
        );

      const order =
        await Order.findOne({
          _id: req.params.id,

          rider:
            req.user._id,

          status:
            "picked_up",
        });

      if (!order) {
        res.status(404);

        throw new Error(
          "Active order not found",
        );
      }

      if (
        deliveryTime.getTime() <
        order.pickupTime.getTime()
      ) {
        res.status(400);

        throw new Error(
          "deliveryTime cannot be before pickupTime",
        );
      }


      const deliveryUpload =
        await uploadBufferToCloudinary(
          deliveryFile.buffer,
          "delivery-app/delivery",
        );

      if (
        !deliveryUpload
          ?.secure_url ||
        !deliveryUpload
          ?.public_id
      ) {
        throw new Error(
          "Delivery image upload failed",
        );
      }

      /*
       * An order belongs to its pickup day.
       *
       * If delivery happens after Riyadh midnight
       * (picked up 23:50, delivered 00:30), the
       * delivery is recorded at 23:59:59 of the
       * pickup day. The real time is kept in
       * actualDeliveryTime for audit.
       */
      const crossedMidnight =
        isDifferentRiyadhDay(
          order.pickupTime,
          deliveryTime,
        );

      const effectiveDeliveryTime =
        crossedMidnight
          ? new Date(
              Math.max(
                getRiyadhDayEnd(
                  order.pickupTime,
                ).getTime(),
                order.pickupTime.getTime(),
              ),
            )
          : deliveryTime;

      order.deliveryPhoto = {
        url:
          deliveryUpload
            .secure_url,

        publicId:
          deliveryUpload
            .public_id,

        takenAt:
          effectiveDeliveryTime,
      };

      order.deliveryTime =
        effectiveDeliveryTime;

      order.actualDeliveryTime =
        crossedMidnight
          ? deliveryTime
          : null;

      order.durationSeconds =
        Math.max(
          0,
          Math.floor(
            (
              effectiveDeliveryTime.getTime() -
              order.pickupTime.getTime()
            ) / 1000,
          ),
        );

      order.status = "delivered";

      await order.save();

      /*
       * If this was the last order picked up before
       * midnight, the driver's previous-day shift is
       * closed now so they can start today's shift.
       */
      await closeShiftIfPastMidnight(
        order.rider,
      );

// Notify driver and supervisor after successful save.
void notifyOrderStatusChange(order).catch((error) => {
  console.error(
    "[ORDER PUSH] Delivery notification failed:",
    error,
  );
});

emitOrderUpdate(order);

res.json({
  success: true,
  message: "Order delivered successfully",
  order,
});
    },
  );



  /**
 * DRIVER
 * Cancel current picked-up order.
 */
export const cancelOrder =
  asyncHandler(
    async (req, res) => {
     if (
  !canDeliverOrders(
    req.user,
  )
) {
  res.status(403);

  throw new Error(
    "This user is not allowed to cancel delivery orders",
  );
}

      const cancellationReason =
        req.body
          .cancellationReason
          ?.trim();

      const cancellationNotes =
        req.body
          .cancellationNotes
          ?.trim() || "";

      if (
        !cancellationReason
      ) {
        res.status(400);

        throw new Error(
          "Cancellation reason is required"
        );
      }

      if (
        !CANCELLATION_REASONS.includes(
          cancellationReason
        )
      ) {
        res.status(400);

        throw new Error(
          "Invalid cancellation reason"
        );
      }

      /*
       * If the driver selects "other",
       * require an explanation.
       */
      if (
        cancellationReason ===
          "other" &&
        !cancellationNotes
      ) {
        res.status(400);

        throw new Error(
          "Cancellation notes are required when reason is other"
        );
      }

      const order =
        await Order.findOne({
          _id:
            req.params.id,

          rider:
            req.user._id,

          status:
            "picked_up",
        });

      if (!order) {
        res.status(404);

        throw new Error(
          "Active order not found"
        );
      }

      const cancelledAt =
        parseDate(
          req.body.cancelledAt,
          "cancelledAt"
        );

      if (
        cancelledAt.getTime() <
        order.pickupTime.getTime()
      ) {
        res.status(400);

        throw new Error(
          "cancelledAt cannot be before pickupTime"
        );
      }

      const cancellationFiles =
        getImageFiles(
          req.files,
          "cancellationPhotos"
        );

      /*
       * Optional safety limit.
       */
      if (
        cancellationFiles.length >
        5
      ) {
        res.status(400);

        throw new Error(
          "Maximum 5 cancellation photos are allowed"
        );
      }

      const cancellationPhotos =
        [];

      for (
        const file of
        cancellationFiles
      ) {
        const upload =
          await uploadBufferToCloudinary(
            file.buffer,
            "delivery-app/cancellations"
          );

        if (
          !upload?.secure_url ||
          !upload?.public_id
        ) {
          throw new Error(
            "Cancellation image upload failed"
          );
        }

        cancellationPhotos.push({
          url:
            upload.secure_url,

          publicId:
            upload.public_id,

          takenAt:
            cancelledAt,
        });
      }

      order.status =
        "cancelled";

      order.cancelledAt =
        cancelledAt;

      order.cancellationReason =
        cancellationReason;

      order.cancellationNotes =
        cancellationNotes;

      order.cancellationPhotos =
        cancellationPhotos;

      /*
       * Do not set delivery information
       * for cancelled orders.
       */
      order.deliveryTime =
        null;

      order.deliveryPhoto =
        null;

      /*
       * Duration until cancellation.
       */
      order.durationSeconds =
        Math.max(
          0,
          Math.floor(
            (
              cancelledAt.getTime() -
              order.pickupTime.getTime()
            ) / 1000
          )
        );

     await order.save();

// Last pre-midnight order finished: close the previous-day shift.
await closeShiftIfPastMidnight(order.rider);

// Notify driver and supervisor after cancellation.
void notifyOrderStatusChange(order).catch((error) => {
  console.error(
    "[ORDER PUSH] Cancellation notification failed:",
    error,
  );
});

emitOrderUpdate(order);

res.json({
  success: true,
  message: "Order cancelled successfully",
  order,
});
    }
  );
export const getMyOrders = asyncHandler(
  async (req, res) => {
    const orders = await Order.find({
      rider: req.user._id,
    })
      .sort({ createdAt: -1 })
      .populate(
        "rider",
        "name iqamaId"
      );

    res.json({
      success: true,
      count: orders.length,
      orders,
    });
  }
);


export const getSupervisorOrders =
  asyncHandler(
    async (req, res) => {
      if (
        req.user.role !==
        "supervisor"
      ) {
        res.status(403);

        throw new Error(
          "Only supervisors can view driver orders",
        );
      }

      const page =
        Math.max(
          1,
          Number(
            req.query.page,
          ) || 1,
        );

      const limit =
        Math.min(
          50,
          Math.max(
            1,
            Number(
              req.query.limit,
            ) || 10,
          ),
        );

      const skip =
        (page - 1) *
        limit;

      const {
        driverId,
        status,
        from,
        to,
      } = req.query;

      const filter = {
        supervisor:
          req.user._id,
      };

      /*
       * DRIVER FILTER
       *
       * Allow:
       * 1. Managed driver
       * 2. Supervisor themselves
       *    when canDeliverOrders === true
       */
      if (driverId) {
        const requestedDriverId =
          String(driverId);

        const supervisorId =
          req.user._id.toString();

        const isSupervisorSelf =
          requestedDriverId ===
          supervisorId;

        if (isSupervisorSelf) {
          if (
            req.user
              .canDeliverOrders !==
            true
          ) {
            res.status(403);

            throw new Error(
              "Supervisor is not allowed to perform driver work",
            );
          }

          filter.rider =
            req.user._id;
        } else {
          const managedDriver =
            await User.findOne({
              _id:
                requestedDriverId,

              role:
                "driver",

              supervisor:
                req.user._id,
            }).select("_id");

          if (!managedDriver) {
            res.status(404);

            throw new Error(
              "Driver not found",
            );
          }

          filter.rider =
            managedDriver._id;
        }
      }

      /*
       * STATUS FILTER
       */
      if (
        status &&
        [
          "picked_up",
          "delivered",
          "cancelled",
        ].includes(status)
      ) {
        filter.status =
          status;
      }

      /*
       * DATE FILTER
       *
       * Dates interpreted
       * in Asia/Riyadh.
       */
      if (from || to) {
        filter.createdAt =
          {};

        if (from) {
          const fromDate =
            DateTime.fromISO(
              from,
              {
                zone:
                  TIME_ZONE,
              },
            )
              .startOf(
                "day",
              )
              .toUTC()
              .toJSDate();

          if (
            Number.isNaN(
              fromDate.getTime(),
            )
          ) {
            res.status(400);

            throw new Error(
              "Invalid from date",
            );
          }

          filter.createdAt.$gte =
            fromDate;
        }

        if (to) {
          const toDate =
            DateTime.fromISO(
              to,
              {
                zone:
                  TIME_ZONE,
              },
            )
              .endOf(
                "day",
              )
              .toUTC()
              .toJSDate();

          if (
            Number.isNaN(
              toDate.getTime(),
            )
          ) {
            res.status(400);

            throw new Error(
              "Invalid to date",
            );
          }

          filter.createdAt.$lte =
            toDate;
        }
      }

      const [
        orders,
        total,
      ] =
        await Promise.all([
          Order.find(
            filter,
          )
            .sort({
              createdAt: -1,
            })
            .skip(skip)
            .limit(limit)
            .populate(
              "rider",
              "name iqamaId phone isActive vehicleType role canDeliverOrders",
            )
            .lean(),

          Order.countDocuments(
            filter,
          ),
        ]);

      const totalPages =
        Math.max(
          1,
          Math.ceil(
            total /
              limit,
          ),
        );

      res.json({
        success:
          true,

        pagination: {
          page,
          limit,
          total,
          totalPages,

          hasNextPage:
            page <
            totalPages,

          hasPreviousPage:
            page >
            1,
        },

        filters: {
          driverId:
            driverId ||
            null,

          status:
            status ||
            null,

          from:
            from ||
            null,

          to:
            to ||
            null,
        },

        orders,
      });
    },
  );




  /**
 * SUPERVISOR
 *
 * Get monthly order counts
 * for one driver's calendar.
 *
 * Example:
 *
 * GET
 * /orders/supervisor/calendar
 * ?driverId=...
 * &month=2026-10
 *
 * Returns:
 *
 * {
 *   days: {
 *     "2026-10-01": 5,
 *     "2026-10-02": 12
 *   }
 * }
 */
export const getSupervisorOrderCalendar =
  asyncHandler(
    async (
      req,
      res,
    ) => {
      if (
        req.user.role !==
        "supervisor"
      ) {
        res.status(
          403,
        );

        throw new Error(
          "Only supervisors can view driver order calendars",
        );
      }

      const {
        driverId,
        month,
      } = req.query;

      /*
       * DRIVER
       */
      const {
        riderId,
      } =
        await resolveSupervisorOrderRider(
          req,
          driverId,
        );

      /*
       * MONTH
       *
       * Required format:
       * YYYY-MM
       */
      const normalizedMonth =
        typeof month ===
        "string"
          ? month.trim()
          : "";

      if (
        !/^\d{4}-\d{2}$/.test(
          normalizedMonth,
        )
      ) {
        res.status(
          400,
        );

        throw new Error(
          "month must be in YYYY-MM format",
        );
      }

      /*
       * Parse month in Riyadh,
       * not device/server timezone.
       */
      const monthStart =
        DateTime.fromFormat(
          normalizedMonth,
          "yyyy-MM",
          {
            zone:
              TIME_ZONE,
          },
        ).startOf(
          "month",
        );

      if (
        !monthStart.isValid
      ) {
        res.status(
          400,
        );

        throw new Error(
          "Invalid month",
        );
      }

      const monthEnd =
        monthStart.endOf(
          "month",
        );

      /*
       * Convert Riyadh month
       * boundaries to UTC for
       * MongoDB.
       */
      const start =
        monthStart
          .toUTC()
          .toJSDate();

      const end =
        monthEnd
          .toUTC()
          .toJSDate();

      /*
       * Important:
       *
       * History already filters
       * orders using createdAt.
       *
       * Calendar uses createdAt
       * too so both features
       * always agree.
       */
      const orderCounts =
        await Order.aggregate([
          {
            $match: {
              supervisor:
                req.user._id,

              rider:
                riderId,

              createdAt: {
                $gte:
                  start,

                $lte:
                  end,
              },
            },
          },

          /*
           * Convert every order
           * timestamp into a
           * Riyadh calendar date.
           */
          {
            $group: {
              _id: {
                $dateToString: {
                  format:
                    "%Y-%m-%d",

                  date:
                    "$createdAt",

                  timezone:
                    TIME_ZONE,
                },
              },

              totalOrders: {
                $sum: 1,
              },

              delivered: {
                $sum: {
                  $cond: [
                    {
                      $eq: [
                        "$status",
                        "delivered",
                      ],
                    },

                    1,

                    0,
                  ],
                },
              },

              cancelled: {
                $sum: {
                  $cond: [
                    {
                      $eq: [
                        "$status",
                        "cancelled",
                      ],
                    },

                    1,

                    0,
                  ],
                },
              },

              active: {
                $sum: {
                  $cond: [
                    {
                      $eq: [
                        "$status",
                        "picked_up",
                      ],
                    },

                    1,

                    0,
                  ],
                },
              },
            },
          },

          {
            $sort: {
              _id: 1,
            },
          },
        ]);

      /*
       * Calendar's main requirement:
       *
       * date => total orders.
       */
      const days = {};

      /*
       * Optional richer data.
       *
       * Useful later if we want:
       *
       * delivered: 8
       * cancelled: 2
       */
      const dayStats =
        {};

      /*
       * First fill every date
       * with zero.
       */
      let cursor =
        monthStart.startOf(
          "day",
        );

      while (
        cursor <=
        monthEnd
      ) {
        const date =
          cursor.toFormat(
            "yyyy-MM-dd",
          );

        days[date] =
          0;

        dayStats[date] =
          {
            total:
              0,

            delivered:
              0,

            cancelled:
              0,

            active:
              0,
          };

        cursor =
          cursor.plus({
            days: 1,
          });
      }

      /*
       * Replace zero values
       * with actual aggregates.
       */
      for (
        const item of
        orderCounts
      ) {
        days[item._id] =
          item.totalOrders;

        dayStats[item._id] =
          {
            total:
              item.totalOrders,

            delivered:
              item.delivered,

            cancelled:
              item.cancelled,

            active:
              item.active,
          };
      }

      res.json({
        success:
          true,

        timezone:
          TIME_ZONE,

        driverId:
          String(
            driverId,
          ),

        month:
          normalizedMonth,

        range: {
          start,
          end,
        },

        days,

        dayStats,
      });
    },
  );

/**
 * DRIVER
 * Get current active order.
 */
export const getActiveOrder = asyncHandler(
  async (req, res) => {
    const orders = await Order.find({
      rider: req.user._id,
      status: "picked_up",
    })
      .sort({ pickupTime: -1, createdAt: -1 })
      .populate(
        "rider",
        "name iqamaId"
      );

    res.json({
      success: true,

      // All active deliveries (newest first).
      orders,

      // Kept for older app builds that expect one order.
      order: orders[0] ?? null,
    });
  }
);

/**
 * DRIVER
 * Get one of driver's own orders.
 */
export const getOrderById = asyncHandler(
  async (req, res) => {
    const order = await Order.findOne({
      _id: req.params.id,
      rider: req.user._id,
    }).populate(
      "rider",
      "name iqamaId"
    );

    if (!order) {
      res.status(404);
      throw new Error("Order not found");
    }

    res.json({
      success: true,
      order,
    });
  }
);

/**
 * DRIVER
 * Delete driver's own order.
 *
 * You may later want to remove this entirely
 * and allow deletion only for supervisors/admins.
 */
export const deleteOrder = asyncHandler(
  async (req, res) => {
    const order = await Order.findOneAndDelete({
      _id: req.params.id,
      rider: req.user._id,
    });

    if (!order) {
      res.status(404);
      throw new Error("Order not found");
    }

    res.json({
      success: true,
      message: "Order deleted",
    });
  }
);


export const getSupervisorActiveOrders = asyncHandler(
  async (req, res) => {
    if (req.user.role !== "supervisor") {
      res.status(403);

      throw new Error(
        "Only supervisors can view active driver orders",
      );
    }

  

const orders =
  await Order.find({
    supervisor:
      req.user._id,

    status:
      "picked_up",
  })
    .sort({
      pickupTime: -1,
    })
    .populate(
      "rider",
      "name iqamaId phone isActive  vehicleType",
    );;

    res.json({
      success: true,

      count: orders.length,

      orders,
    });
  },
);


/*
 * SUPERVISOR ORDER EXPORT
 *
 * GET /orders/supervisor/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Every order of the supervisor's team created in the
 * range (Asia/Riyadh days, both ends included), without
 * pagination, for the detailed Excel report. Only the
 * fields the report needs are returned.
 */
const ORDER_EXPORT_MAX_DAYS = 366;
const ORDER_EXPORT_MAX_ORDERS = 50000;

export const getSupervisorOrdersExport =
  asyncHandler(
    async (req, res) => {
      if (
        req.user.role !==
        "supervisor"
      ) {
        res.status(403);

        throw new Error(
          "Only supervisors can export orders",
        );
      }

      const { from, to } = req.query;

      if (!from || !to) {
        res.status(400);

        throw new Error(
          "from and to dates are required",
        );
      }

      const start = DateTime.fromISO(String(from), {
        zone: TIME_ZONE,
      }).startOf("day");

      const end = DateTime.fromISO(String(to), {
        zone: TIME_ZONE,
      }).endOf("day");

      if (!start.isValid || !end.isValid) {
        res.status(400);

        throw new Error(
          "from and to must be valid ISO dates",
        );
      }

      if (end < start) {
        res.status(400);

        throw new Error(
          "to date cannot be before from date",
        );
      }

      if (end.diff(start, "days").days > ORDER_EXPORT_MAX_DAYS) {
        res.status(400);

        throw new Error(
          `The export range cannot exceed ${ORDER_EXPORT_MAX_DAYS} days`,
        );
      }

      const orders =
        await Order.find({
          supervisor: req.user._id,

          createdAt: {
            $gte: start.toUTC().toJSDate(),
            $lte: end.toUTC().toJSDate(),
          },
        })
          .sort({ createdAt: 1 })
          .limit(ORDER_EXPORT_MAX_ORDERS + 1)
          .select(
            "orderId rider status pickupTime deliveryTime actualDeliveryTime durationSeconds pickupPhoto.url deliveryPhoto.url cancellationReason cancellationNotes cancellationPhotos.url cancelledAt notes createdAt",
          )
          .populate(
            "rider",
            "name shortName vehicleType",
          )
          .lean();

      const truncated =
        orders.length > ORDER_EXPORT_MAX_ORDERS;

      res.json({
        success: true,
        timezone: TIME_ZONE,
        range: { from, to },
        total: Math.min(orders.length, ORDER_EXPORT_MAX_ORDERS),
        truncated,
        orders: truncated
          ? orders.slice(0, ORDER_EXPORT_MAX_ORDERS)
          : orders,
      });
    },
  );
