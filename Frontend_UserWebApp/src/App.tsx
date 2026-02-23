import { useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

// ─── Constants ───────────────────────────────────────────────────────────────

const SOCKET_URL = "http://localhost:4000";
const API_URL = "http://localhost:8000";

// ─── LocalStorage helpers ─────────────────────────────────────────────────────

const storage = {
  getUserId: (): number | null => {
    const v = localStorage.getItem("userId");
    return v ? parseInt(v) : null;
  },
  setUserId: (id: number) => localStorage.setItem("userId", id.toString()),

  getTripId: (): number | null => {
    const v = localStorage.getItem("tripId");
    return v ? parseInt(v) : null;
  },
  setTripId: (id: number) => localStorage.setItem("tripId", id.toString()),
  removeTripId: () => localStorage.removeItem("tripId"),

  getTripStatus: () =>
    (localStorage.getItem("tripStatus") as TripStatus) ?? "IDLE",
  setTripStatus: (s: TripStatus) => localStorage.setItem("tripStatus", s),
};

// ─── Types ────────────────────────────────────────────────────────────────────

type TripStatus = "IDLE" | "SEARCHING" | "ACCEPTED";

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = {
  page: {
    height: "100vh",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    background: "#f4f6f8",
    fontFamily: "sans-serif",
  } as React.CSSProperties,

  card: {
    width: "350px",
    padding: "30px",
    background: "white",
    borderRadius: "12px",
    boxShadow: "0 10px 25px rgba(0,0,0,0.1)",
    textAlign: "center",
  } as React.CSSProperties,

  btnBase: {
    padding: "12px",
    width: "100%",
    borderRadius: "8px",
    border: "none",
    color: "white",
    cursor: "pointer",
  } as React.CSSProperties,

  btnBlue: { background: "#007bff" } as React.CSSProperties,
  btnRed: { background: "#dc3545", marginTop: "15px" } as React.CSSProperties,
  infoText: { marginTop: "20px" } as React.CSSProperties,
} satisfies Record<string, React.CSSProperties>;

// ─── Component ────────────────────────────────────────────────────────────────

function App() {
  const [userId, setUserId] = useState<number | null>(null);
  const [status, setStatus] = useState<TripStatus>("IDLE");

  /**
   * Keep a stable ref to the socket so event handlers always have the latest
   * instance without re-creating the connection on every render.
   */
  const socketRef = useRef<Socket | null>(null);

  // ── Initialise / rehydrate userId from localStorage ──────────────────────
  useEffect(() => {
    let id = storage.getUserId();
    if (!id) {
      id = Math.floor(Math.random() * 100_000);
      storage.setUserId(id);
    }
    setUserId(id);
  }, []);

  // ── Rehydrate trip status from localStorage on mount ─────────────────────
  useEffect(() => {
    setStatus(storage.getTripStatus());
  }, []);

  // ── Socket lifecycle ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!userId) return;

    const socket = io(SOCKET_URL, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
    });

    socketRef.current = socket;

    /** Re-register after every (re)connect so the server maps this userId. */
    socket.on("connect", () => {
      socket.emit("REGISTER_USER", {
        userId,
        tripId: storage.getTripId(),
      });
    });

    /** Driver accepted the trip. */
    socket.on("TRIP_ACCEPTED", (data: { tripId: number }) => {
      storage.setTripId(data.tripId);
      storage.setTripStatus("ACCEPTED");
      setStatus("ACCEPTED");
    });

    /** Driver or admin cancelled the trip. */
    socket.on("TRIP_CANCELLED", () => {
      resetTrip();
    });

    /** Trip finished normally. */
    socket.on("TRIP_COMPLETED", () => {
      resetTrip();
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Shared helpers ─────────────────────────────────────────────────────────

  /** Clear trip state both in localStorage and component state. */
  const resetTrip = () => {
    storage.removeTripId();
    storage.setTripStatus("IDLE");
    setStatus("IDLE");
  };

  // ─── API actions ─────────────────────────────────────────────────────────────

  const bookTrip = async () => {
    if (!userId) return;

    const res = await fetch(`${API_URL}/create-trip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });

    const data: { tripId: number } = await res.json();

    storage.setTripId(data.tripId);
    storage.setTripStatus("SEARCHING");
    setStatus("SEARCHING");

    // Inform the server of the new trip so it can start matching.
    socketRef.current?.emit("REGISTER_USER", {
      userId,
      tripId: data.tripId,
    });
  };

  /** Cancel a trip that is still in SEARCHING state (before driver accepted). */
  const cancelRequestedTrip = async () => {
    const tripId = storage.getTripId();
    if (!tripId) return;

    await fetch(`${API_URL}/close-trip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tripId }),
    });

    resetTrip();
  };

  /** Cancel a trip that has already been accepted by a driver. */
  const cancelTrip = async () => {
    const tripId = storage.getTripId();
    if (!tripId) return;

    await fetch(`${API_URL}/cancel-trip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tripId }),
    });

    resetTrip();
  };

  // ─── Render ───────────────────────────────────────────────────────────────────

  const tripId = storage.getTripId();

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        <h2>User Web App</h2>

        {(status === "IDLE") && (
          <button
            onClick={bookTrip}
            style={{ ...styles.btnBase, ...styles.btnBlue }}
          >
            Book Trip
          </button>
        )}

        {status === "SEARCHING" && (
          <>
            <p style={styles.infoText}>Searching for driver...</p>
            <button
              onClick={cancelRequestedTrip}
              style={{ ...styles.btnBase, ...styles.btnRed }}
            >
              Cancel Request
            </button>
          </>
        )}

        {status === "ACCEPTED" && tripId && (
          <>
            <p style={styles.infoText}>Trip Accepted: {tripId}</p>
            <button
              onClick={cancelTrip}
              style={{ ...styles.btnBase, ...styles.btnRed }}
            >
              Cancel Ride
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default App;
