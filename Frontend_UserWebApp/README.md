# Frontend — User Web App

> **Stack**: React 19 · TypeScript · Vite · Socket.IO-client  
> **Role**: Passenger-side UI for the LoadGo ride-booking flow.

---

## Table of Contents

1. [Overview](#overview)
2. [Project Structure](#project-structure)
3. [Getting Started](#getting-started)
4. [Architecture & Data Flow](#architecture--data-flow)
5. [LocalStorage Schema](#localstorage-schema)
6. [Socket.IO — Listeners & Emitters](#socketio--listeners--emitters)
7. [REST API Calls](#rest-api-calls)
8. [Component Reference](#component-reference)
9. [Environment URLs](#environment-urls)

---

## Overview

This is the **user-facing web application** in the LoadGo multi-party ride-booking system. A user can:

- **Book a trip** – creates a trip on the backend and starts searching for a driver.
- **Wait for acceptance** – the app listens for a real-time socket event when a driver accepts.
- **Cancel a searching trip** – close a trip that hasn't been accepted yet.
- **Cancel an accepted ride** – cancel after a driver has matched.

The app maintains state across page refreshes via `localStorage` and reconnects automatically to the Socket.IO server.

---

## Project Structure

```
src/
├── App.tsx          # Root component — all state, socket hooks, API calls
├── App.css          # Component-level styles (currently minimal)
├── main.tsx         # React DOM entry point
└── index.css        # Global reset / base styles
```

---

## Getting Started

```bash
# Install dependencies
npm install

# Start development server (http://localhost:5173)
npm run dev

# Type-check + production build
npm run build
```

> **Required services**: the Socket.IO server (`localhost:4000`) and the REST API server (`localhost:8000`) must be running before starting the app.

---

## Architecture & Data Flow

```
┌──────────────────────────────────────────────────────┐
│                   User Web App (React)               │
│                                                      │
│  localStorage ──► userId (persisted random ID)       │
│  localStorage ──► tripId  (set on book/accept)       │
│  localStorage ──► tripStatus (IDLE|SEARCHING|ACCEPTED│
│                                                      │
│  useEffect[userId] ─► Socket.IO connection           │
│    │                                                 │
│    ├─ emit  REGISTER_USER  (on connect / book trip)  │
│    ├─ listen TRIP_ACCEPTED                           │
│    ├─ listen TRIP_CANCELLED                          │
│    └─ listen TRIP_COMPLETED                          │
│                                                      │
│  bookTrip()            ─► POST /create-trip          │
│  cancelRequestedTrip() ─► POST /close-trip           │
│  cancelTrip()          ─► POST /cancel-trip          │
└──────────────────────────────────────────────────────┘
         │  Socket.IO (ws)              │  HTTP (fetch)
         ▼                             ▼
  localhost:4000              localhost:8000
  (Socket server)             (REST API server)
```

### Status State Machine

```
          bookTrip()
  IDLE ──────────────► SEARCHING
   ▲                      │
   │  cancelRequestedTrip()│
   │◄─────────────────────┘
   │
   │  TRIP_ACCEPTED (socket)
   │◄──── SEARCHING ──────────────► ACCEPTED
   │                                    │
   │  TRIP_CANCELLED (socket)           │
   │  TRIP_COMPLETED (socket)  cancelTrip()
   └────────────────────────────────────┘
```

---

## LocalStorage Schema

| Key          | Type     | Description                                         |
|--------------|----------|-----------------------------------------------------|
| `userId`     | `string` | Randomly generated integer ID; persists forever     |
| `tripId`     | `string` | ID of the active trip; removed on cancel/complete   |
| `tripStatus` | `string` | One of `IDLE`, `SEARCHING`, `ACCEPTED`              |

All three keys are rehydrated on mount so the UI survives a page refresh.

---

## Socket.IO — Listeners & Emitters

### Connection

| Property              | Value                   |
|-----------------------|-------------------------|
| Server URL            | `http://localhost:4000` |
| Reconnection          | `true`                  |
| Reconnection Attempts | `Infinity`              |
| Reconnection Delay    | `1000 ms`               |

The socket is created once when `userId` is resolved and torn down when the component unmounts.

---

### Emitted Events

#### `REGISTER_USER`

Emitted on every (re)connect **and** immediately after booking a trip to associate
the socket connection with a specific user/trip on the server.

```ts
socket.emit("REGISTER_USER", {
  userId: number,   // The current user's ID
  tripId: number | null,  // Active trip ID, or null if no trip
});
```

**Trigger points:**
- On `connect` event (including auto-reconnects)
- After a successful `POST /create-trip` response

---

### Listened Events

#### `TRIP_ACCEPTED`

Fired by the server when a driver accepts the user's trip request.

```ts
socket.on("TRIP_ACCEPTED", (data: { tripId: number }) => { ... })
```

| Action | Detail |
|--------|--------|
| Sets `tripId` | Saves `data.tripId` to `localStorage` |
| Sets `tripStatus` | `"ACCEPTED"` |
| Updates UI state | `status → "ACCEPTED"` |

---

#### `TRIP_CANCELLED`

Fired by the server when the driver or an admin cancels the trip.

```ts
socket.on("TRIP_CANCELLED", () => { ... })
```

| Action | Detail |
|--------|--------|
| Removes `tripId` | Clears from `localStorage` |
| Sets `tripStatus` | `"IDLE"` |
| Updates UI state | `status → "IDLE"` |

---

#### `TRIP_COMPLETED`

Fired by the server when the trip finishes successfully.

```ts
socket.on("TRIP_COMPLETED", () => { ... })
```

| Action | Detail |
|--------|--------|
| Removes `tripId` | Clears from `localStorage` |
| Sets `tripStatus` | `"IDLE"` |
| Updates UI state | `status → "IDLE"` |

---

## REST API Calls

All endpoints are called with `Content-Type: application/json` and `method: POST`.

### `POST /create-trip`

**URL**: `http://localhost:8000/create-trip`  
**Trigger**: User clicks **Book Trip** button.  
**Purpose**: Creates a new trip record on the backend and returns its ID.

**Request body:**
```json
{
  "userId": 12345
}
```

**Response body:**
```json
{
  "tripId": 67890
}
```

**Side effects (on success):**
- Saves `tripId` to `localStorage`
- Sets `tripStatus` to `"SEARCHING"` in `localStorage`
- Updates React state: `status → "SEARCHING"`
- Emits `REGISTER_USER` on the socket with the new `tripId`

---

### `POST /close-trip`

**URL**: `http://localhost:8000/close-trip`  
**Trigger**: User clicks **Cancel Request** (while status is `SEARCHING`).  
**Purpose**: Closes/removes a trip that hasn't been accepted by a driver yet.

**Request body:**
```json
{
  "tripId": 67890
}
```

**Response:** (none consumed by the UI)

**Side effects (on success):**
- Removes `tripId` from `localStorage`
- Sets `tripStatus` to `"IDLE"`
- Updates React state: `status → "IDLE"`

---

### `POST /cancel-trip`

**URL**: `http://localhost:8000/cancel-trip`  
**Trigger**: User clicks **Cancel Ride** (while status is `ACCEPTED`).  
**Purpose**: Cancels a trip that has already been accepted by a driver.

**Request body:**
```json
{
  "tripId": 67890
}
```

**Response:** (none consumed by the UI)

**Side effects (on success):**
- Removes `tripId` from `localStorage`
- Sets `tripStatus` to `"IDLE"`
- Updates React state: `status → "IDLE"`

---

## Component Reference

### `<App />`

The single root component. It manages all application logic.

| Hook / Function         | Purpose |
|-------------------------|---------|
| `useState(userId)`      | Persistent user identity resolved from `localStorage` |
| `useState(status)`      | Current trip status (`IDLE` \| `SEARCHING` \| `ACCEPTED`) |
| `useRef(socketRef)`     | Stable reference to the Socket.IO instance (avoids re-renders) |
| `useEffect[mount]`      | Resolve/generate `userId` from `localStorage` |
| `useEffect[mount]`      | Rehydrate `tripStatus` from `localStorage` |
| `useEffect[userId]`     | Create socket connection, register all socket event listeners |
| `bookTrip()`            | POST `/create-trip`, update state + emit `REGISTER_USER` |
| `cancelRequestedTrip()` | POST `/close-trip`, reset trip state |
| `cancelTrip()`          | POST `/cancel-trip`, reset trip state |
| `resetTrip()`           | Shared helper: clear `tripId`/`tripStatus` from storage + set `status → IDLE` |
| `storage` (module-level)| Typed `localStorage` helper object — avoids repeated cast/parse boilerplate |

---

## Environment URLs

| Service          | Default URL              | Configurable via |
|------------------|--------------------------|------------------|
| Socket.IO server | `http://localhost:4000`  | `SOCKET_URL` constant in `App.tsx` |
| REST API server  | `http://localhost:8000`  | `API_URL` constant in `App.tsx`    |

> **Tip**: For production, move `SOCKET_URL` and `API_URL` to Vite environment variables (`.env`):
> ```env
> VITE_SOCKET_URL=https://ws.your-domain.com
> VITE_API_URL=https://api.your-domain.com
> ```
> Then reference them as `import.meta.env.VITE_SOCKET_URL` in the source.
