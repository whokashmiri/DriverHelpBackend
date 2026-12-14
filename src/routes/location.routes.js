
import express from "express";

import {
  getDriverLocation,
  getMyDriversLocations,
  getMyLocation,
  updateMyLocation,
} from "../controllers/location.controller.js";

import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();
router.use(protect);
router.post("/me", updateMyLocation);
router.get("/me", getMyLocation);
router.get("/drivers", getMyDriversLocations);
router.get("/drivers/:driverId", getDriverLocation);

export default router;
