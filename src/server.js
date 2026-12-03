//server.js

import dotenv from "dotenv";
import http from "http";
const {
  startNotificationScheduler,
  stopNotificationScheduler,
} = await import(
  "./services/notificationScheduler.service.js"
);

dotenv.config();

const { default: app } =
  await import("./app.js");

const { connectDB } =
  await import("./config/db.js");

const { initializeSocket } =
  await import("./sockets/index.js");

const { setLiveEventsIo } =
  await import("./services/liveEvents.service.js");

const {
  startLocationWakeService,
  stopLocationWakeService,
} = await import("./services/locationWake.service.js");

const {
  startMidnightShiftCloseService,
  stopMidnightShiftCloseService,
} = await import("./services/midnightShiftClose.service.js");

const PORT =
  process.env.PORT || 5000;

await connectDB();

const server =
  http.createServer(app);

const io =
  initializeSocket(server);

app.set("io", io);

setLiveEventsIo(io);


server.listen(
  PORT,
  "0.0.0.0",
  () => {
    console.log(
      `Server running on port ${PORT}`,
    );

    // Wake stale driver phones so live maps stay fresh.
    if (process.env.ENABLE_LOCATION_WAKE !== "false") {
      startLocationWakeService();
    }

    // Close every shift at Riyadh midnight (always on).
    startMidnightShiftCloseService();

    if (
      process.env.ENABLE_NOTIFICATION_SCHEDULER ===
      "true"
    ) {
      startNotificationScheduler();
    } else {
      console.log(
        "[REMINDER] Scheduler disabled",
      );
    }
  },
);


function shutdown(signal) {
  console.log(
    `[Server] ${signal} received`,
  );

  stopLocationWakeService();
  stopMidnightShiftCloseService();

  io.close(() => {
    server.close(() => {
      console.log(
        "[Server] Closed",
      );

      process.exit(0);
    });
  });
}

stopNotificationScheduler();

process.on(
  "SIGTERM",
  () =>
    shutdown(
      "SIGTERM",
    ),
);

process.on(
  "SIGINT",
  () =>
    shutdown(
      "SIGINT",
    ),
);