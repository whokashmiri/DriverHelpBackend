import express from "express";

import {
  cancelOrder,
  completeOrderDelivery,
  createPickupOrder,
  deleteOrder,
  getActiveOrder,
  getMyOrders,
  getOrderById,
  getSupervisorActiveOrders,
  getSupervisorOrderCalendar,
  getSupervisorOrders,
  getSupervisorOrdersExport,
} from "../controllers/order.controller.js";

import { protect } from "../middleware/auth.middleware.js";

import { upload } from "../middleware/upload.middleware.js";

const router = express.Router();

router.use(protect);



router.post(
  "/pickup",
  upload.fields([
    {
      name: "pickupPhoto",
      maxCount: 1,
    },
  ]),
  createPickupOrder,
);


router.patch(
  "/:id/delivery",
  upload.fields([
    {
      name: "deliveryPhoto",
      maxCount: 1,
    },
  ]),
  completeOrderDelivery,
);

router.patch(
  "/:id/cancel",
  upload.fields([
    {
      name: "cancellationPhotos",
      maxCount: 5,
    },
  ]),
  cancelOrder,
);
router.get("/active",getActiveOrder,);
router.get("/my",getMyOrders,);
router.get("/supervisor/active",getSupervisorActiveOrders,);
router.get("/supervisor/history",getSupervisorOrders,);
router.get("/supervisor/calendar",getSupervisorOrderCalendar,);
router.get("/supervisor/export",getSupervisorOrdersExport,);
router.get("/:id",getOrderById,);
router.delete("/:id",deleteOrder,);

export default router;