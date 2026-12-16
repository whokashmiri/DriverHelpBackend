import mongoose from "mongoose";

import { Issue, ISSUE_CATEGORIES } from "../models/Issue.js";
import { User } from "../models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { uploadBufferToCloudinary } from "../utils/uploadToCloudinary.js";

const MAX_ATTACHMENTS = 5;
const MAX_VOICE_NOTE_BYTES = 10 * 1024 * 1024;
const REPORTER_FIELDS = "name shortName iqamaId phone profilePicture role";

function getIssueSupervisorId(user) {
  if (user.role === "supervisor") {
    return user._id;
  }

  return user.supervisor ?? null;
}

export const createIssue = asyncHandler(async (req, res) => {
  if (req.user.isActive === false) {
    res.status(403);

    throw new Error("Inactive users cannot submit issues");
  }

  const category = String(req.body.category ?? "").trim();
  const description = String(req.body.description ?? "").trim();

  if (!ISSUE_CATEGORIES.includes(category)) {
    res.status(400);
    throw new Error("Invalid issue category");
  }

  const voiceFile = req.files?.voiceNote?.[0] ?? null;

  if (!description && !voiceFile) {
    res.status(400);
    throw new Error("Issue description or voice note is required");
  }

  if (voiceFile && voiceFile.size > MAX_VOICE_NOTE_BYTES) {
    res.status(400);
    throw new Error("Voice note must be smaller than 10 MB");
  }

  if (description.length > 2000) {
    res.status(400);
    throw new Error("Issue description must be at most 2000 characters");
  }

  const files = Array.isArray(req.files?.attachments)
    ? req.files.attachments
    : [];

  if (files.length > MAX_ATTACHMENTS) {
    res.status(400);

    throw new Error(`Maximum ${MAX_ATTACHMENTS} attachments are allowed`);
  }

  const attachments = [];

  for (const file of files) {
    const resourceType = file.mimetype.startsWith("video/") ? "video" : "image";

    const upload = await uploadBufferToCloudinary(
      file.buffer,
      "delivery-app/issues",
      resourceType,
    );

    attachments.push({
      url: upload.secure_url,
      publicId: upload.public_id,
      resourceType,
    });
  }

  let voiceNote = null;

  if (voiceFile) {
    // Cloudinary stores audio under the "video" resource type.
    const upload = await uploadBufferToCloudinary(
      voiceFile.buffer,
      "delivery-app/issues",
      "video",
    );

    voiceNote = {
      url: upload.secure_url,
      publicId: upload.public_id,
      duration: Number.isFinite(upload.duration) ? upload.duration : null,
    };
  }

  const issue = await Issue.create({
    reporter: req.user._id,
    supervisor: getIssueSupervisorId(req.user),
    category,
    description,
    attachments,
    voiceNote,
  });

  await issue.populate("reporter", REPORTER_FIELDS);

  res.status(201).json({
    success: true,
    message: "Issue submitted successfully",
    issue,
  });
});

export const getMyIssues = asyncHandler(async (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

  const issues = await Issue.find({
    reporter: req.user._id,
  })
    .sort({ createdAt: -1 })
    .limit(limit);

  res.json({
    success: true,
    count: issues.length,
    issues,
  });
});

/*
 * SUPERVISOR
 * GET /api/issues/supervisor
 *
 * Query:
 * category, driverId, from, to (ISO dates), page, limit
 */
export const getSupervisorIssues = asyncHandler(async (req, res) => {
  if (req.user.role !== "supervisor") {
    res.status(403);
    throw new Error("Only supervisors can view issues");
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));

  const { category, driverId, from, to } = req.query;

  const filter = {
    supervisor: req.user._id,
  };

  if (category && ISSUE_CATEGORIES.includes(category)) {
    filter.category = category;
  }

  if (driverId) {
    const requestedId = String(driverId);

    if (!mongoose.Types.ObjectId.isValid(requestedId)) {
      res.status(400);

      throw new Error("Invalid driverId");
    }

    if (requestedId !== req.user._id.toString()) {
      const managedDriver = await User.findOne({
        _id: requestedId,
        supervisor: req.user._id,
      }).select("_id");

      if (!managedDriver) {
        res.status(404);

        throw new Error("Driver not found");
      }
    }

    filter.reporter = requestedId;
  }

  if (from || to) {
    filter.createdAt = {};

    if (from) {
      const fromDate = new Date(from);

      if (!Number.isNaN(fromDate.getTime())) {
        filter.createdAt.$gte = fromDate;
      }
    }

    if (to) {
      const toDate = new Date(to);

      if (!Number.isNaN(toDate.getTime())) {
        filter.createdAt.$lte = toDate;
      }
    }

    if (Object.keys(filter.createdAt).length === 0) {
      delete filter.createdAt;
    }
  }

  const [issues, total] = await Promise.all([
    Issue.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("reporter", REPORTER_FIELDS),

    Issue.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  res.json({
    success: true,
    issues,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  });
});
