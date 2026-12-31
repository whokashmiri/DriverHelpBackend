export function notFound(req, res, next) {
  const error = new Error(`Not found - ${req.originalUrl}`);
  res.status(404);
  next(error);
}

export function errorHandler(error, req, res, next) {
  let statusCode = res.statusCode === 200 ? 500 : res.statusCode;

  // Status attached to the error itself (services, location updates).
  if (
    statusCode === 500 &&
    Number.isInteger(error.statusCode) &&
    error.statusCode >= 400 &&
    error.statusCode <= 599
  ) {
    statusCode = error.statusCode;
  }

  // Upload validation (file too large, too many files, wrong type).
  if (
    statusCode === 500 &&
    (error.name === "MulterError" || error.isUploadValidation)
  ) {
    statusCode = 400;
  }
  res.status(statusCode).json({
    success: false,
    message: error.message || "Server error",
    stack: process.env.NODE_ENV === "production" ? undefined : error.stack,
  });
}
