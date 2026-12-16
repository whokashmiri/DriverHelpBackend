import express from "express";

import {
  createIssue,
  getMyIssues,
  getSupervisorIssues,
} from "../controllers/issue.controller.js";

import { protect } from "../middleware/auth.middleware.js";

import { issueUpload } from "../middleware/upload.middleware.js";

const router = express.Router();

router.use(protect);

router.post(
  "/",
  issueUpload.fields([
    {
      name: "attachments",
      maxCount: 5,
    },
    {
      name: "voiceNote",
      maxCount: 1,
    },
  ]),
  createIssue,
);

router.get("/my", getMyIssues);

router.get("/supervisor", getSupervisorIssues);

export default router;
