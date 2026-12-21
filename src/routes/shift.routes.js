import express from "express";

import {
  startShift,
  endShift,
  getActiveShift,
  getMyShifts,
  startBreak,
  endBreak,
} from "../controllers/shift.controller.js";

import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.post("/start", startShift);
router.post("/end", endShift);
router.post("/break/start", startBreak);
router.post("/break/end", endBreak);
router.get("/active", getActiveShift);
router.get("/my", getMyShifts);

export default router;
