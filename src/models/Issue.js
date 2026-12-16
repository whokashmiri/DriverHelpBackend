import mongoose from "mongoose";

export const ISSUE_CATEGORIES = ["accident", "fine", "home", "other"];

const attachmentSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
    },

    publicId: {
      type: String,
      required: true,
    },

    resourceType: {
      type: String,
      enum: ["image", "video"],
      required: true,
    },
  },
  {
    _id: false,
  },
);

const voiceNoteSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
    },

    publicId: {
      type: String,
      required: true,
    },

    // Seconds
    duration: {
      type: Number,
      default: null,
    },
  },
  {
    _id: false,
  },
);

const issueSchema = new mongoose.Schema(
  {
    reporter: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LogisticsUser",
      required: true,
      index: true,
    },

    supervisor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LogisticsUser",
      default: null,
      index: true,
    },

    category: {
      type: String,
      enum: ISSUE_CATEGORIES,
      required: true,
      index: true,
    },

    // May be empty when a voice note is attached.
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },

    attachments: {
      type: [attachmentSchema],
      default: [],
    },

    voiceNote: {
      type: voiceNoteSchema,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

issueSchema.index({
  supervisor: 1,
  createdAt: -1,
});

issueSchema.index({
  reporter: 1,
  createdAt: -1,
});

export const Issue =
  mongoose.models.Issue || mongoose.model("Issue", issueSchema);
