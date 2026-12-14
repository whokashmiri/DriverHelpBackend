//app.js

import cors from "cors";
import express from "express";
import morgan from "morgan";

import authRoutes from "./routes/auth.routes.js";
import orderRoutes from "./routes/order.routes.js";
import driverRoutes from "./routes/driver.routes.js";
import shiftRoutes from "./routes/shift.routes.js";
import locationRoutes from "./routes/location.routes.js";
import statsRoutes from "./routes/stats.routes.js";
import appVersionRoutes from "./routes/appVersion.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import issueRoutes from "./routes/issue.routes.js";

import {
  errorHandler,
  notFound,
} from "./middleware/error.middleware.js";

const app = express();

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "*",
    credentials: true,
  })
);

app.use(
  express.json({
    limit: "1mb",
  })
);

app.use(
  express.urlencoded({
    extended: true,
  })
);

if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}

/**
 * Health check
 */
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "Delivery backend is running",
  });
});

app.use((req, res, next) => {
  // console.log("[HTTP]", {
  //   method: req.method,
  //   url: req.originalUrl,
  //   contentType: req.headers["content-type"],
  //   contentLength: req.headers["content-length"],
  //   authorization: Boolean(req.headers.authorization),
  // });

  next();
});

/*
 * API data is live (counts, shifts, orders).
 * Never let the phone's HTTP layer (e.g. iOS
 * NSURLCache) or a proxy serve a stale copy,
 * otherwise real-time refetches show old numbers.
 */
app.set("etag", false);

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

app.use("/api/app", appVersionRoutes);

/**
 * API routes
 */
app.use(
  "/api/auth",
  authRoutes
);

app.use(
  "/api/orders",
  orderRoutes
);

app.use(
  "/api/drivers",
  driverRoutes
);

app.use(
  "/api/shifts",
  shiftRoutes
);

app.use(
  "/api/locations",
  locationRoutes
);

app.use(
  "/api/stats",
  statsRoutes
);

app.use(
  "/api/notifications",
  notificationRoutes
);

app.use(
  "/api/issues",
  issueRoutes
);

/**
 * 404 handler
 */
app.use(notFound);

/**
 * Global error handler
 */
app.use(errorHandler);

export default app;