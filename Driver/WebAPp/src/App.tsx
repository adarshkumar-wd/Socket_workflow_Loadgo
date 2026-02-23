import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

// ─── Constants ────────────────────────────────────────────────────────────────

const SOCKET_URL = "http://localhost:4000";
const API_BASE = "http://localhost:8000";

// ─── Types ────────────────────────────────────────────────────────────────────

type TripId = number;

interface NewRidePayload {
  tripId: TripId;
  AFTER_COMPLETE?: boolean;
}

interface TripAcceptedPayload {
  tripId: TripId;
  driverId: number;
}

interface TripIdPayload {
  tripId: TripId;
}

// ─── LocalStorage Helpers ─────────────────────────────────────────────────────

const LS_DRIVER_ID = "driverId";
const LS_TRIP_ID = "tripId";
const LS_INCOMING_TRIPS = "incomingTripIds";

/** Read the persisted incoming trip queue. */
const getIncomingTrips = (): TripId[] =>
  JSON.parse(localStorage.getItem(LS_INCOMING_TRIPS) || "[]");

/** Persist the incoming trip queue. */
const setIncomingTrips = (ids: TripId[]): void =>
  localStorage.setItem(LS_INCOMING_TRIPS, JSON.stringify(ids));

/** Clear the incoming trip queue. */
const clearIncomingTrips = (): void =>
  localStorage.removeItem(LS_INCOMING_TRIPS);

// ─── API Helper ───────────────────────────────────────────────────────────────

/**
 * Fire-and-forget POST to the REST API server.
 * Returns the parsed JSON response (or throws on network error).
 */
const fetchApi = async <T = unknown>(
  path: string,
  body: Record<string, unknown>
): Promise<T> => {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json() as Promise<T>;
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = {
  root: {
    height: "100vh",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    background: "#eef2f7",
    fontFamily: "sans-serif",
  } as React.CSSProperties,

  card: {
    width: "350px",
    padding: "30px",
    background: "white",
    borderRadius: "12px",
    boxShadow: "0 10px 25px rgba(0,0,0,0.1)",
    textAlign: "center" as const,
  } as React.CSSProperties,

  timerText: {
    color: "red",
    fontWeight: "bold",
  } as React.CSSProperties,

  buttonRow: {
    display: "flex",
    gap: "10px",
  } as React.CSSProperties,

  btn: (bg: string): React.CSSProperties => ({
    marginTop: "15px",
    padding: "12px",
    width: "100%",
    borderRadius: "8px",
    border: "none",
    background: bg,
    color: "white",
    cursor: "pointer",
  }),
} as const;

// ─── Component ────────────────────────────────────────────────────────────────

function App() {
  const [driverId, setDriverId] = useState<TripId | null>(null);
  const [incomingTrip, setIncomingTrip] = useState<TripId | null>(null);
  const [activeTrip, setActiveTrip] = useState<TripId | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(30);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeTripRef = useRef<TripId | null>(null);
  const incomingTripRef = useRef<TripId | null>(null);

  // Keep refs in sync with state so socket event handlers see the latest values
  // without needing to be recreated on every render.
  useEffect(() => {
    activeTripRef.current = activeTrip;
  }, [activeTrip]);

  useEffect(() => {
    incomingTripRef.current = incomingTrip;
  }, [incomingTrip]);

  // ─── Interval helper ──────────────────────────────────────────────────────

  /** Clear the countdown interval if one is running. */
  const clearIntervalSafe = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  // ─── Initialization (runs once on mount) ──────────────────────────────────

  useEffect(() => {
    // Restore or generate a persistent driver ID
    let stored = localStorage.getItem(LS_DRIVER_ID);
    if (!stored) {
      stored = Math.floor(Math.random() * 100000).toString();
      localStorage.setItem(LS_DRIVER_ID, stored);
    }
    setDriverId(parseInt(stored));

    // Restore any pending incoming trips from a previous session
    const storedTrips = getIncomingTrips();
    if (storedTrips.length > 0) setIncomingTrip(storedTrips[0]);
  }, []);

  // ─── Socket connection (runs when driverId is first set) ──────────────────

  useEffect(() => {
    if (!driverId) return;

    const tripId = localStorage.getItem(LS_TRIP_ID);

    const s = io(SOCKET_URL, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });

    s.on("connect", () => {
      s.emit("REGISTER_DRIVER", {
        driverId,
        tripId: tripId ? parseInt(tripId) : null,
      });

      if (tripId) {
        setActiveTrip(parseInt(tripId));
      }
    });

    /** NEW_RIDE — server notifies the driver of an available trip. */
    s.on("NEW_RIDE", (data: NewRidePayload) => {
      const handleNewRide = () => {
        const incoming = getIncomingTrips();
        const activeTripId = localStorage.getItem(LS_TRIP_ID);

        if (!incoming.includes(data.tripId) && !activeTripId) {
          setIncomingTrips([...incoming, data.tripId]);
          if (!incomingTripRef.current) {
            setIncomingTrip(data.tripId);
          }
        }
      };

      // Delay slightly after a trip completion so state has time to settle.
      if (data?.AFTER_COMPLETE) {
        setTimeout(handleNewRide, 1500);
      } else {
        handleNewRide();
      }
    });

    /** TRIP_ACCEPTED — the driver who accepted the trip is confirmed. */
    s.on("TRIP_ACCEPTED", async (data: TripAcceptedPayload) => {
      if (data.driverId === driverId) {
        clearIntervalSafe();
        clearIncomingTrips();
        localStorage.setItem(LS_TRIP_ID, data.tripId.toString());
        setIncomingTrip(null);
        setActiveTrip(data.tripId);
      }
    });

    /** TRIP_CANCELLED — the active trip was cancelled (by driver or system). */
    s.on("TRIP_CANCELLED", (data: TripIdPayload) => {
      clearIntervalSafe();
      setIncomingTrip(null);
      setActiveTrip(null);
      const updated = getIncomingTrips().filter((id) => id !== data.tripId);
      setIncomingTrips(updated);
      localStorage.removeItem(LS_TRIP_ID);
    });

    /** TRIP_CLOSED_BY_USER — the user cancelled their own search request. */
    s.on("TRIP_CLOSED_BY_USER", (data: TripIdPayload) => {
      const incoming = getIncomingTrips();
      if (
        data.tripId === activeTripRef.current ||
        data.tripId === incomingTripRef.current ||
        incoming.includes(data.tripId)
      ) {
        const updated = incoming.filter((id) => id !== data.tripId);
        setIncomingTrips(updated);
        setIncomingTrip(updated.length > 0 ? updated[0] : null);
        localStorage.removeItem(LS_TRIP_ID);
      }
    });

    /** CLOSE_RIDE_REQ — another driver accepted, so clear this trip from the queue. */
    s.on("CLOSE_RIDE_REQ", (data: TripIdPayload) => {
      const updated = getIncomingTrips().filter((id) => id !== data.tripId);
      setIncomingTrips(updated);

      if (incomingTripRef.current === data.tripId) {
        clearIntervalSafe();
        setIncomingTrip(updated.length > 0 ? updated[0] : null);
      }
    });

    /** TRIP_COMPLETED — the active trip was completed. */
    s.on("TRIP_COMPLETED", (data: TripIdPayload) => {
      if (data.tripId === activeTripRef.current) {
        setActiveTrip(null);
        localStorage.removeItem(LS_TRIP_ID);
      }
    });

    return () => {
      s.disconnect();
    };
  }, [driverId]);

  // ─── Countdown timer (runs when a new incoming trip is shown) ─────────────

  useEffect(() => {
    if (!incomingTrip || activeTrip) return;

    setTimeLeft(30);
    clearIntervalSafe();

    intervalRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(intervalRef.current!);
          rotateTrip();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return clearIntervalSafe;
  }, [incomingTrip]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  /**
   * Accept the current incoming trip.
   * POSTs to `/accept-trip`; if the server responds with failure the trip is cleared.
   */
  const acceptTrip = async () => {
    if (!incomingTrip || !driverId) return;
    clearIntervalSafe();

    const data = await fetchApi<{ success: boolean }>("/accept-trip", {
      tripId: incomingTrip,
      driverId,
    });

    if (!data.success) {
      setIncomingTrip(null);
    }
  };

  /**
   * Cancel the currently active trip.
   * POSTs to `/cancel-trip`.
   */
  const cancelTrip = async () => {
    if (!activeTrip) return;
    clearIntervalSafe();
    localStorage.removeItem(LS_TRIP_ID);

    await fetchApi("/cancel-trip", { tripId: activeTrip });
  };

  /**
   * Reject (pass on) the current incoming trip and move to the next one.
   */
  const rejectTrip = () => {
    if (!incomingTrip || !driverId) return;
    rotateTrip();
  };

  /**
   * Rotate the incoming trip queue: move the current trip to the back and
   * display the next one. Uses a brief delay so the server-side reject-trip
   * flow can settle before we show the next trip.
   */
  const rotateTrip = () => {
    const currentTrip = incomingTripRef.current;
    if (!currentTrip) return;

    const currentTrips = getIncomingTrips();

    // If the current trip was already removed externally, just show the next one.
    if (!currentTrips.includes(currentTrip)) {
      setIncomingTrip(currentTrips[0] ?? null);
      return;
    }

    setIncomingTrip(null);

    setTimeout(() => {
      const latestTrips = getIncomingTrips();

      // If the current trip was removed while the timeout was pending, show next.
      if (!latestTrips.includes(currentTrip)) {
        setIncomingTrip(latestTrips[0] ?? null);
        return;
      }

      // Move current trip to the end of the queue (round-robin rotation).
      const rotated = [
        ...latestTrips.filter((id) => id !== currentTrip),
        currentTrip,
      ];
      setIncomingTrips(rotated);
      setIncomingTrip(rotated[0] ?? null);
    }, 3000);
  };

  /**
   * Mark the active trip as complete.
   * POSTs to `/complete-trip`.
   */
  const completeRide = async () => {
    if (!activeTrip) return;
    clearIntervalSafe();
    localStorage.removeItem(LS_TRIP_ID);

    await fetchApi("/complete-trip", { tripId: activeTrip });
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div style={styles.root}>
      <div style={styles.card}>
        <h2>Driver Web App</h2>
        <p>Driver ID: {driverId}</p>

        {incomingTrip && !activeTrip && (
          <>
            <p>Incoming Trip: {incomingTrip}</p>
            <p style={styles.timerText}>Time Left: {timeLeft}s</p>
            <div style={styles.buttonRow}>
              <button onClick={acceptTrip} style={styles.btn("#28a745")}>
                Accept Ride
              </button>
              <button onClick={rejectTrip} style={styles.btn("#e11238")}>
                Cancel Ride
              </button>
            </div>
          </>
        )}

        {activeTrip && (
          <>
            <p>Active Trip: {activeTrip}</p>
            <button onClick={cancelTrip} style={styles.btn("#dc3545")}>
              Cancel Ride
            </button>
            <button onClick={completeRide} style={styles.btn("#59dc35")}>
              Complete Ride
            </button>
          </>
        )}

        {!incomingTrip && !activeTrip && <p>Waiting for rides...</p>}
      </div>
    </div>
  );
}

export default App;
