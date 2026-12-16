import multer from "multer";

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function fileFilter(req, file, cb) {
  if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
    cb(
      new Error("Only JPEG, PNG, WEBP, HEIC and HEIF images are allowed"),
      false,
    );

    return;
  }

  cb(null, true);
}

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/3gpp",
  "video/webm",
  "video/x-matroska",
]);

const ALLOWED_AUDIO_TYPES = new Set([
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/mpeg",
  "audio/webm",
]);

/*
 * Issue reports accept images and short videos,
 * plus one audio file in the "voiceNote" field.
 */
export const issueUpload = multer({
  storage,

  fileFilter(req, file, cb) {
    if (file.fieldname === "voiceNote") {
      if (ALLOWED_AUDIO_TYPES.has(file.mimetype)) {
        cb(null, true);
        return;
      }
      const audioError = new Error(
        "Voice note must be an audio file (M4A, AAC, MP3, WEBM)",
      );
      audioError.isUploadValidation = true;
      cb(audioError, false);
      return;
    }

    if (
      ALLOWED_IMAGE_TYPES.has(file.mimetype) ||
      ALLOWED_VIDEO_TYPES.has(file.mimetype)
    ) {
      cb(null, true);
      return;
    }
    const error = new Error(
      "Only images (JPEG, PNG, WEBP, HEIC) and videos (MP4, MOV, 3GP, WEBM) are allowed",
    );
    error.isUploadValidation = true;
    cb(error, false);
  },

  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 6,
  },
});

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
});
