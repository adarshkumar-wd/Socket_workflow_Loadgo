const express = require("express");
const cors = require("cors");
const axios = require("axios");

// ─── App Setup ────────────────────────────────────────────────────────────────

const app = express();
const PORT = 8000;
const SOCKET_SERVER_URL = "http://localhost:4000";

app.use(cors());
app.use(express.json());

// ─── In-Memory Trip Store ─────────────────────────────────────────────────────

/**
 * @type {Record<number, { id: number, userId: string, status: string, driverId: string | null, canceledBy: string[] }>}
 */
let trips = {};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Send a notification to the Socket/Notification server.
 * Wraps axios so errors don't crash the primary request.
 * @param {string} path - The notification endpoint (e.g. "/notify-new-trip")
 * @param {object} payload - JSON body to send
 */
async function notify(path, payload) {
  try {
    await axios.post(`${SOCKET_SERVER_URL}${path}`, payload);
  } catch (err) {
    console.error(`[notify] Failed to POST ${path}:`, err.message);
  }
}

/**
 * Re-broadcast all trips that are still in SEARCHING status.
 * Called after a trip is cancelled or completed so waiting drivers stay updated.
 */
async function rebroadcastSearchingTrips() {
  const searchingTrips = Object.values(trips).filter(
    (trip) => trip.status === "SEARCHING"
  );

  await Promise.all(
    searchingTrips.map((trip) =>
      notify("/notify-new-trip", { tripId: trip.id, AFTER_COMPLETE: true })
    )
  );
}

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * POST /create-trip
 * Creates a new trip for a user and notifies drivers.
 */
app.post("/create-trip", async (req, res) => {
  const { userId } = req.body;

  if (!userId) {
    return res.status(400).json({ success: false, message: "userId is required" });
  }

  const tripId = Math.floor(Math.random() * 100000);

  trips[tripId] = {
    id: tripId,
    userId,
    status: "SEARCHING",
    driverId: null,
    canceledBy: [],
  };

  console.log("[create-trip] New trip created:", trips[tripId]);

  await notify("/notify-new-trip", { tripId });

  return res.status(201).json({ success: true, tripId });
});

/**
 * POST /accept-trip
 * Marks a SEARCHING trip as ACCEPTED by a driver.
 */
app.post("/accept-trip", async (req, res) => {
  const { tripId, driverId } = req.body;

  if (!tripId || !driverId) {
    return res.status(400).json({ success: false, message: "tripId and driverId are required" });
  }

  const trip = trips[tripId];

  if (!trip) {
    return res.status(404).json({ success: false, message: "Trip not found" });
  }

  if (trip.status !== "SEARCHING") {
    return res.status(409).json({ success: false, message: `Trip is already in status: ${trip.status}` });
  }

  trip.status = "ACCEPTED";
  trip.driverId = driverId;

  console.log("[accept-trip] Trip accepted:", { tripId, driverId });

  await notify("/notify-trip-accepted", { tripId, driverId });

  return res.json({ success: true, tripId });
});

/**
 * POST /reject-trip
 * A driver rejects/passes on a trip. Records the driver so they aren't re-notified.
 */
app.post("/reject-trip", async (req, res) => {
  const { tripId, driverId } = req.body;

  if (!tripId || !driverId) {
    return res.status(400).json({ success: false, message: "tripId and driverId are required" });
  }

  const trip = trips[tripId];

  if (!trip) {
    return res.status(404).json({ success: false, message: "Trip not found" });
  }

  if (!trip.canceledBy.includes(driverId)) {
    trip.canceledBy.push(driverId);
  }

  console.log("[reject-trip] Driver", driverId, "rejected trip", tripId);

  return res.json({ success: true });
});

/**
 * POST /cancel-trip
 * Cancels an ACCEPTED trip. Re-broadcasts any remaining SEARCHING trips afterward.
 */
app.post("/cancel-trip", async (req, res) => {
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ success: false, message: "tripId is required" });
  }

  const trip = trips[tripId];

  if (!trip) {
    return res.status(404).json({ success: false, message: "Trip not found" });
  }

  if (trip.status !== "ACCEPTED") {
    return res.status(409).json({ success: false, message: `Trip cannot be cancelled from status: ${trip.status}` });
  }

  trip.status = "CANCELLED";

  console.log("[cancel-trip] Trip cancelled:", tripId);

  await notify("/notify-trip-cancelled", { tripId });
  await rebroadcastSearchingTrips();

  return res.json({ success: true });
});

/**
 * POST /close-trip
 * Closes (user-cancelled) a SEARCHING trip.
 */
app.post("/close-trip", async (req, res) => {
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ success: false, message: "tripId is required" });
  }

  const trip = trips[tripId];

  if (!trip) {
    return res.status(404).json({ success: false, message: "Trip not found" });
  }

  if (trip.status !== "SEARCHING") {
    return res.status(409).json({ success: false, message: `Trip cannot be closed from status: ${trip.status}` });
  }

  trip.status = "CANCELLED BY USER";

  console.log("[close-trip] Trip closed by user:", tripId);

  await notify("/notify-trip-closed", { tripId });

  return res.json({ success: true });
});

/**
 * POST /complete-trip
 * Marks a trip as COMPLETED and re-broadcasts any remaining SEARCHING trips.
 */
app.post("/complete-trip", async (req, res) => {
  const { tripId } = req.body;

  if (!tripId) {
    return res.status(400).json({ success: false, message: "tripId is required" });
  }

  const trip = trips[tripId];

  if (!trip) {
    return res.status(404).json({ success: false, message: "Trip not found" });
  }

  trip.status = "COMPLETED";

  console.log("[complete-trip] Trip completed:", tripId);

  await notify("/notify-trip-completed", { tripId });
  await rebroadcastSearchingTrips();

  return res.json({ success: true });
});

/**
 * GET /searching-trips
 * Returns all trips currently in SEARCHING status.
 */
app.get("/searching-trips", (req, res) => {
  const searchingTrips = Object.values(trips).filter(
    (trip) => trip.status === "SEARCHING"
  );

  return res.json(searchingTrips);
});

/**
 * POST /get-user-active-trip
 * Returns the most recent non-SEARCHING (active) trip for a user.
 */
app.post("/get-user-active-trip", (req, res) => {
  const { userId } = req.body;

  if (!userId) {
    return res.status(400).json({ success: false, message: "userId is required" });
  }

  const activeTrip = Object.values(trips).find(
    (trip) => trip.userId === userId && trip.status !== "SEARCHING"
  );

  console.log("[get-user-active-trip] User:", userId, "| Active trip:", activeTrip ?? "none");

  return res.json(activeTrip || null);
});

// ─── Start Server ─────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[server] API Server running on http://localhost:${PORT}`);
});