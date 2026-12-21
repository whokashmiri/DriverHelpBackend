//services/liveEvents.service.js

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

  ioInstance.to(`supervisor:${String(supervisorId)}`).emit(event, payload);
}

import { getCurrentBreakStartedAt } from "../utils/shiftTime.js";

export function emitShiftUpdate(shift) {
  if (!shift) {
    return;
  }

  const payload = {
    driverId: String(shift.driver),
    shiftId: String(shift._id),
    isWorking: shift.status === "active",
    isOnBreak: shift.status === "active" && shift.isOnBreak === true,
    breakStartedAt:
      shift.status === "active" ? getCurrentBreakStartedAt(shift) : null,
    startedAt: shift.startedAt ?? null,
    endedAt: shift.endedAt ?? null,
    endReason: shift.endReason ?? null,
  };

  emitToSupervisor(shift.supervisor, "driver:shift:update", payload);

  if (ioInstance) {
    ioInstance.to(`user:${String(shift.driver)}`).emit("shift:update", payload);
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
    deliveryTime: order.deliveryTime ?? null,
  });
}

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
