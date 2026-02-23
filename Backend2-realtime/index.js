const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const axios = require("axios");

// ─── Constants ───────────────────────────────────────────────────────────────

const PORT = 4000;
const BACKEND_BASE_URL = "http://localhost:8000";

const EVENTS = {
  // Socket → Client
  NEW_RIDE: "NEW_RIDE",
  TRIP_ACCEPTED: "TRIP_ACCEPTED",
  TRIP_CANCELLED: "TRIP_CANCELLED",
  TRIP_CLOSED_BY_USER: "TRIP_CLOSED_BY_USER",
  TRIP_COMPLETED: "TRIP_COMPLETED",
  CLOSE_RIDE_REQ: "CLOSE_RIDE_REQ",

  // Client → Socket
  REGISTER_USER: "REGISTER_USER",
  REGISTER_DRIVER: "REGISTER_DRIVER",
};

// ─── App Setup ────────────────────────────────────────────────────────────────

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: "*" },
});

// ─── In-memory State ─────────────────────────────────────────────────────────

/** @type {Record<string, string>} driverId -> socketId */
const onlineDrivers = {};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Get the canonical Socket.IO room name for a trip.
 * @param {string|number} tripId
 * @returns {string}
 */
const tripRoom = (tripId) => `trip_${tripId}`;

/**
 * Join a driver's socket to a trip room if both exist.
 * @param {string} driverId
 * @param {string|number} tripId
 */
const joinDriverToTripRoom = (driverId, tripId) => {
  const socketId = onlineDrivers[driverId];
  if (!socketId) return;
  const driverSocket = io.sockets.sockets.get(socketId);
  if (driverSocket) {
    driverSocket.join(tripRoom(tripId));
  }
};

/**
 * Broadcast a NEW_RIDE event to all currently online drivers.
 * @param {string|number} tripId
 * @param {boolean} afterComplete
 */
const broadcastNewRideToAllDrivers = (tripId, afterComplete = false) => {
  Object.values(onlineDrivers).forEach((socketId) => {
    io.to(socketId).emit(EVENTS.NEW_RIDE, {
      tripId,
      AFTER_COMPLETE: afterComplete,
    });
  });
};

/**
 * Standard success response helper.
 * @param {import('express').Response} res
 */
const sendOk = (res) => res.json({ ok: true });

// ─── Socket Handlers ──────────────────────────────────────────────────────────

io.on("connection", (socket) => {
  socket.on(EVENTS.REGISTER_USER, ({ userId, tripId }) => {
    socket.join(tripRoom(tripId));
  });

  socket.on(EVENTS.REGISTER_DRIVER, async ({ driverId, tripId }) => {
    onlineDrivers[driverId] = socket.id;

    if (tripId) {
      socket.join(tripRoom(tripId));
    }

    try {
      const { data: searchingTrips } = await axios.get(
        `${BACKEND_BASE_URL}/searching-trips`
      );

      searchingTrips.forEach((trip) => {
        socket.emit(EVENTS.NEW_RIDE, { tripId: trip.id });
      });
    } catch (err) {
      console.error(`[REGISTER_DRIVER] Failed to fetch searching trips:`, err.message);
    }
  });

  // Clean up driver entry when the socket disconnects to prevent memory leaks
  socket.on("disconnect", () => {
    const driverId = Object.keys(onlineDrivers).find(
      (id) => onlineDrivers[id] === socket.id
    );
    if (driverId) {
      delete onlineDrivers[driverId];
    }
  });
});

// ─── REST Endpoints ───────────────────────────────────────────────────────────

app.post("/notify-new-trip", (req, res) => {
  const { tripId, AFTER_COMPLETE } = req.body;
  broadcastNewRideToAllDrivers(tripId, AFTER_COMPLETE || false);
  sendOk(res);
});

app.post("/notify-trip-accepted", (req, res) => {
  const { tripId, driverId } = req.body;

  joinDriverToTripRoom(driverId, tripId);

  io.to(tripRoom(tripId)).emit(EVENTS.TRIP_ACCEPTED, { tripId, driverId });
  io.emit(EVENTS.CLOSE_RIDE_REQ, { driverId, tripId });

  sendOk(res);
});

app.post("/notify-trip-cancelled", (req, res) => {
  io.to(tripRoom(req.body.tripId)).emit(EVENTS.TRIP_CANCELLED, {
    tripId: req.body.tripId,
  });
  sendOk(res);
});

app.post("/notify-trip-closed", (req, res) => {
  io.emit(EVENTS.TRIP_CLOSED_BY_USER, { tripId: req.body.tripId });
  sendOk(res);
});

app.post("/notify-trip-completed", (req, res) => {
  const { tripId } = req.body;
  io.to(tripRoom(tripId)).emit(EVENTS.TRIP_COMPLETED, { tripId });
  sendOk(res);
});

// ─── Start Server ─────────────────────────────────────────────────────────────

server.listen(PORT, () => {
  console.log(`Realtime Server running on port ${PORT}`);
});
