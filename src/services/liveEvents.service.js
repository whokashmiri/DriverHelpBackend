//services/liveEvents.service.js

/*
 * Real-time events for supervisor screens.
 *
 * Supervisors join the room `supervisor:<id>`
 * (see sockets/index.js). Drivers join `user:<id>`.
 *
 * Events:
 * - driver:shift:update  { driverId, isWorking, shiftId, startedAt, endedAt, endReason }
 * - shift:update (to driver `user:<id>`) same payload as above
 * - driver:order:update  { driverId, orderId, status }
 * - driver:location:request (to driver) { reason }
 */

let ioInstance = null;

export function setLiveEventsIo(io) {
  ioInstance = io;
}

export function getLiveEventsIo() {
  return ioInstance;
}

function emitToSupervisor(supervisorId, event, payload) {
  if (!ioInstance || !supervisorId) {
    return;
  }

  ioInstance
    .to(`supervisor:${String(supervisorId)}`)
    .emit(event, payload);
}

export function emitShiftUpdate(shift) {
  if (!shift) {
    return;
  }

  const payload = {
    driverId: String(shift.driver),
    shiftId: String(shift._id),
    isWorking: shift.status === "active",
    startedAt: shift.startedAt ?? null,
    endedAt: shift.endedAt ?? null,
    endReason: shift.endReason ?? null,
  };

  emitToSupervisor(shift.supervisor, "driver:shift:update", payload);

  /*
   * The driver's own app must also learn about
   * server-side changes (e.g. midnight auto-close)
   * so it can stop the timer / tracking and allow
   * starting a new shift.
   */
  if (ioInstance) {
    ioInstance
      .to(`user:${String(shift.driver)}`)
      .emit("shift:update", payload);
  }
}

export function emitOrderUpdate(order) {
  if (!order) {
    return;
  }

  const riderId =
    typeof order.rider === "object" && order.rider?._id
      ? order.rider._id
      : order.rider;

  emitToSupervisor(order.supervisor, "driver:order:update", {
    driverId: String(riderId),
    orderId: String(order._id),
    status: order.status,
    pickupTime: order.pickupTime ?? null,
    // Already capped to 23:59:59 of the pickup day for overnight orders.
    deliveryTime: order.deliveryTime ?? null,
  });
}

/*
 * Ask a connected driver app to send a GPS fix now.
 * Returns true if the driver has a live socket.
 */
export async function requestDriverLocation(driverId, reason = "stale") {
  if (!ioInstance || !driverId) {
    return false;
  }

  const room = `user:${String(driverId)}`;

  const sockets = await ioInstance.in(room).fetchSockets();

  if (sockets.length === 0) {
    return false;
  }

  ioInstance.to(room).emit("driver:location:request", { reason });

  return true;
}
