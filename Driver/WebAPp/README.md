# Driver WebApp — Documentation

A **React + TypeScript + Socket.IO** frontend that gives ride-hailing drivers a real-time trip management interface.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Tech Stack](#tech-stack)
3. [App State & Refs](#app-state--refs)
4. [LocalStorage Keys](#localstorage-keys)
5. [Socket.IO Event Listeners](#socketio-event-listeners)
6. [REST API Calls](#rest-api-calls)
7. [Setup & Running](#setup--running)

---

## Architecture Overview

```
┌─────────────────────────────────────────────┐
│            Driver WebApp (React)            │
│               localhost:5173                │
│                                             │
│  • Displays incoming / active trips         │
│  • Issues REST calls to accept/cancel trips │
│  • Listens to real-time socket events       │
└────────────┬───────────────┬────────────────┘
             │   HTTP POST   │  Socket.IO
             ▼               ▼
┌────────────────┐   ┌───────────────────────┐
│  REST API      │   │  Realtime Socket       │
│  Backend1      │◄──│  Backend2-realtime     │
│  :8000         │   │  :4000                 │
│                │   │                        │
│  Trip CRUD     │   │  Event broadcast       │
│  State machine │   │  Driver room mgmt      │
└────────────────┘   └───────────────────────┘
```

**Flow summary:**

1. Driver app opens → generates / restores a `driverId` from `localStorage`.
2. A Socket.IO connection is established with **Backend2** (`localhost:4000`).
3. On connect, the driver emits `REGISTER_DRIVER` so the server tracks the socket.
4. The server immediately pushes any active `SEARCHING` trips via `NEW_RIDE`.
5. The driver can **Accept**, **Reject**, **Cancel**, or **Complete** a trip via REST calls to **Backend1** (`localhost:8000`).
6. Backend1 notifies Backend2 via internal HTTP, which then broadcasts Socket.IO events to all relevant drivers/rooms.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| UI Framework | React 19 |
| Language | TypeScript 5 |
| Build Tool | Vite 7 |
| Real-time | Socket.IO Client 4 |
| Persistence | `localStorage` (browser) |
| Styling | Inline styles (plain CSS objects) |

---

## App State & Refs

### `useState` Values

| State | Type | Description |
|-------|------|-------------|
| `driverId` | `number \| null` | The driver's unique identifier. Generated once and persisted to `localStorage`. |
| `socket` | `Socket \| null` | The active Socket.IO client instance. |
| `incomingTrip` | `number \| null` | The trip ID currently shown to the driver for accept/reject. |
| `activeTrip` | `number \| null` | The trip ID the driver has accepted and is actively on. |
| `timeLeft` | `number` | Seconds remaining on the accept countdown timer (starts at 30). |

### `useRef` Values

| Ref | Type | Purpose |
|-----|------|---------|
| `intervalRef` | `ReturnType<typeof setInterval> \| null` | Holds the handle to the countdown `setInterval` so it can be cleared from anywhere (including inside socket callbacks which close over stale state). |
| `activeTripRef` | `number \| null` | Mirror of `activeTrip` state that socket handlers can read without being re-registered. |
| `incomingTripRef` | `number \| null` | Mirror of `incomingTrip` state for the same reason. |

> **Why refs?** Socket.IO event handlers are registered once (inside `useEffect([driverId])`). They close over the initial state values. Without refs they would always see `null`. The refs are synced to state via dedicated `useEffect` hooks so handlers always read fresh values.

---

## LocalStorage Keys

| Key | Type | Description |
|-----|------|-------------|
| `driverId` | `string` (number) | Persistent driver ID. Auto-generated on first load, reused across sessions. |
| `tripId` | `string` (number) | The currently active (accepted) trip. Written on accept, removed on cancel/complete. |
| `incomingTripIds` | `string` (JSON array of numbers) | Queue of trip IDs currently pending review by the driver. Enables multi-trip queuing and session restore. |

---

## Socket.IO Event Listeners

The app connects to **`ws://localhost:4000`** and registers the following **server → client** event listeners.

### Client → Server (emitted once on connect)

| Event | Payload | Description |
|-------|---------|-------------|
| `REGISTER_DRIVER` | `{ driverId: number, tripId: number \| null }` | Registers the driver's socket with the server. If `tripId` is provided, the server joins the driver to that trip's room to receive trip-specific events. |

---

### Server → Client (incoming listeners)

#### `NEW_RIDE`

```ts
{ tripId: number; AFTER_COMPLETE?: boolean }
```

Fired when a new trip becomes available for the driver to accept.

- If `AFTER_COMPLETE` is `true`, handling is delayed by **1500 ms** to allow state to settle after a trip completion/rebroadcast.
- The trip ID is added to the local `incomingTripIds` queue only if it is not already present and the driver has no active trip.
- The first trip in the queue is shown to the driver.

---

#### `TRIP_ACCEPTED`

```ts
{ tripId: number; driverId: number }
```

Fired when a trip is accepted. The driver checks if `data.driverId === driverId` (their own ID):

- **If it is me:** clears the timer, removes the incoming queue from `localStorage`, sets `activeTrip`, and writes `tripId` to `localStorage`.
- **If it is another driver:** no action (but `CLOSE_RIDE_REQ` will handle the UI update).

---

#### `TRIP_CANCELLED`

```ts
{ tripId: number }
```

Fired when an accepted trip is cancelled (by the driver).

- Clears the countdown timer.
- Resets both `incomingTrip` and `activeTrip` to `null`.
- Removes the trip from the local queue and `localStorage`.

---

#### `TRIP_CLOSED_BY_USER`

```ts
{ tripId: number }
```

Fired (broadcast to all) when a user cancels their own search before a driver accepted.

- Checks if the trip matches `activeTrip`, `incomingTrip`, or anything in the queue.
- If matched: removes it from the queue, advances `incomingTrip` to the next queued trip (if any), and removes `tripId` from `localStorage`.

---

#### `CLOSE_RIDE_REQ`

```ts
{ tripId: number }
```

Fired (broadcast to all) when another driver accepts a trip — signals every other driver to remove that trip from their queue.

- Removes the trip ID from the local `incomingTripIds` queue.
- If that trip was the one currently on-screen (`incomingTripRef.current === data.tripId`): clears the timer and advances to the next queued trip.

---

#### `TRIP_COMPLETED`

```ts
{ tripId: number }
```

Fired to the trip room when a trip is marked complete.

- Only acted on if `data.tripId === activeTripRef.current` (guards against stale room membership).
- Clears `activeTrip` state and removes `tripId` from `localStorage`.

---

## REST API Calls

All calls target **`http://localhost:8000`** (Backend1 REST API).

### `POST /accept-trip`

Attempt to claim a `SEARCHING` trip.

**Request body:**
```json
{ "tripId": 12345, "driverId": 67890 }
```

**Response:**
```json
{ "success": true, "tripId": 12345 }
```
or (if already taken):
```json
{ "success": false, "message": "Trip is already in status: ACCEPTED" }
```

**App behaviour:** If `success` is `false`, `incomingTrip` is cleared so the driver can move on to the next one.

---

### `POST /cancel-trip`

Cancel an accepted (active) trip.

**Request body:**
```json
{ "tripId": 12345 }
```

**Response:**
```json
{ "success": true }
```

**App behaviour:** Called when the driver taps **Cancel Ride** on an active trip. `localStorage.tripId` is removed before the request fires. The server broadcasts `TRIP_CANCELLED` and re-broadcasts any still-searching trips.

---

### `POST /complete-trip`

Mark an active trip as completed.

**Request body:**
```json
{ "tripId": 12345 }
```

**Response:**
```json
{ "success": true }
```

**App behaviour:** Called when the driver taps **Complete Ride**. `localStorage.tripId` is removed before the request fires. The server broadcasts `TRIP_COMPLETED` (to the trip room) and re-broadcasts any still-searching trips.

---

## Setup & Running

### Prerequisites

- Node.js ≥ 18
- All three components must run concurrently.

### 1 — Start the REST API (Backend1)

```bash
cd Backend1
npm install
node index.js
# → API Server running on http://localhost:8000
```

### 2 — Start the Realtime Socket Server (Backend2-realtime)

```bash
cd Backend2-realtime
npm install
node index.js
# → Realtime Server running on port 4000
```

### 3 — Start the Driver WebApp

```bash
cd Driver/WebAPp
npm install
npm run dev
# → http://localhost:5173
```

### Building for Production

```bash
cd Driver/WebAPp
npm run build
```

The compiled output lands in `Driver/WebAPp/dist/`.
