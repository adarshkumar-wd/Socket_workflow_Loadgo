# Backend1 — Trip API Server

REST API server (Express.js) that manages trip lifecycle and communicates with a Socket/Notification server running on **`http://localhost:4000`**.

- **Base URL:** `http://localhost:8000`
- **Content-Type:** `application/json`
- **Start:** `npm run dev`

---

## Trip Status Flow

```
SEARCHING ──────────► ACCEPTED ──────────► COMPLETED
    │                    │
    │ (close-trip)       │ (cancel-trip)
    ▼                    ▼
CANCELLED BY USER    CANCELLED
```

---

## Endpoints

### 1. `POST /create-trip`

Creates a new trip for a user and notifies available drivers.

**Request Body**

| Field    | Type   | Required | Description          |
|----------|--------|----------|----------------------|
| `userId` | string | ✅ Yes   | ID of the passenger  |

**Example Request**
```json
{
  "userId": "user_123"
}
```

**Example Response** `201 Created`
```json
{
  "success": true,
  "tripId": 47291
}
```

**Internal API Call**
```
POST http://localhost:4000/notify-new-trip
Body: { "tripId": 47291 }
```

---

### 2. `POST /accept-trip`

A driver accepts a trip that is currently in `SEARCHING` status.

**Request Body**

| Field      | Type             | Required | Description           |
|------------|------------------|----------|-----------------------|
| `tripId`   | number           | ✅ Yes   | ID of the trip        |
| `driverId` | string           | ✅ Yes   | ID of the driver      |

**Example Request**
```json
{
  "tripId": 47291,
  "driverId": "driver_456"
}
```

**Example Response** `200 OK`
```json
{
  "success": true,
  "tripId": 47291
}
```

**Error Responses**

| Status | Condition                               |
|--------|-----------------------------------------|
| `400`  | `tripId` or `driverId` missing          |
| `404`  | Trip not found                          |
| `409`  | Trip is not in `SEARCHING` status       |

**Internal API Call**
```
POST http://localhost:4000/notify-trip-accepted
Body: { "tripId": 47291, "driverId": "driver_456" }
```

---

### 3. `POST /reject-trip`

A driver rejects/passes on a trip. The driver's ID is recorded to avoid re-notification.

**Request Body**

| Field      | Type   | Required | Description       |
|------------|--------|----------|-------------------|
| `tripId`   | number | ✅ Yes   | ID of the trip    |
| `driverId` | string | ✅ Yes   | ID of the driver  |

**Example Request**
```json
{
  "tripId": 47291,
  "driverId": "driver_789"
}
```

**Example Response** `200 OK`
```json
{
  "success": true
}
```

**Error Responses**

| Status | Condition                      |
|--------|--------------------------------|
| `400`  | `tripId` or `driverId` missing |
| `404`  | Trip not found                 |

> No external notification is sent for a rejection.

---

### 4. `POST /cancel-trip`

Cancels a trip that is currently in `ACCEPTED` status (driver or system initiated). Also re-broadcasts any other trips still in `SEARCHING` state.

**Request Body**

| Field    | Type   | Required | Description    |
|----------|--------|----------|----------------|
| `tripId` | number | ✅ Yes   | ID of the trip |

**Example Request**
```json
{
  "tripId": 47291
}
```

**Example Response** `200 OK`
```json
{
  "success": true
}
```

**Error Responses**

| Status | Condition                          |
|--------|------------------------------------|
| `400`  | `tripId` missing                   |
| `404`  | Trip not found                     |
| `409`  | Trip is not in `ACCEPTED` status   |

**Internal API Calls**
```
POST http://localhost:4000/notify-trip-cancelled
Body: { "tripId": 47291 }

# For each remaining SEARCHING trip:
POST http://localhost:4000/notify-new-trip
Body: { "tripId": <searchingTripId>, "AFTER_COMPLETE": true }
```

---

### 5. `POST /close-trip`

Closes (user-cancelled) a trip that is currently in `SEARCHING` status before any driver accepts it.

**Request Body**

| Field    | Type   | Required | Description    |
|----------|--------|----------|----------------|
| `tripId` | number | ✅ Yes   | ID of the trip |

**Example Request**
```json
{
  "tripId": 47291
}
```

**Example Response** `200 OK`
```json
{
  "success": true
}
```

**Error Responses**

| Status | Condition                           |
|--------|-------------------------------------|
| `400`  | `tripId` missing                    |
| `404`  | Trip not found                      |
| `409`  | Trip is not in `SEARCHING` status   |

**Internal API Call**
```
POST http://localhost:4000/notify-trip-closed
Body: { "tripId": 47291 }
```

---

### 6. `POST /complete-trip`

Marks a trip as `COMPLETED`. Also re-broadcasts any other trips still in `SEARCHING` state.

**Request Body**

| Field    | Type   | Required | Description    |
|----------|--------|----------|----------------|
| `tripId` | number | ✅ Yes   | ID of the trip |

**Example Request**
```json
{
  "tripId": 47291
}
```

**Example Response** `200 OK`
```json
{
  "success": true
}
```

**Error Responses**

| Status | Condition        |
|--------|------------------|
| `400`  | `tripId` missing |
| `404`  | Trip not found   |

**Internal API Calls**
```
POST http://localhost:4000/notify-trip-completed
Body: { "tripId": 47291 }

# For each remaining SEARCHING trip:
POST http://localhost:4000/notify-new-trip
Body: { "tripId": <searchingTripId>, "AFTER_COMPLETE": true }
```

---

### 7. `GET /searching-trips`

Returns an array of all trips currently in `SEARCHING` status.

**Request Body** — None required.

**Example Response** `200 OK`
```json
[
  {
    "id": 47291,
    "userId": "user_123",
    "status": "SEARCHING",
    "driverId": null,
    "canceledBy": []
  },
  {
    "id": 83012,
    "userId": "user_456",
    "status": "SEARCHING",
    "driverId": null,
    "canceledBy": ["driver_789"]
  }
]
```

> Returns an empty array `[]` when no trips are searching.

---

### 8. `POST /get-user-active-trip`

Returns the active (non-SEARCHING) trip for a given user, if one exists.

**Request Body**

| Field    | Type   | Required | Description   |
|----------|--------|----------|---------------|
| `userId` | string | ✅ Yes   | ID of the user |

**Example Request**
```json
{
  "userId": "user_123"
}
```

**Example Response** `200 OK` — Trip found
```json
{
  "id": 47291,
  "userId": "user_123",
  "status": "ACCEPTED",
  "driverId": "driver_456",
  "canceledBy": []
}
```

**Example Response** `200 OK` — No active trip
```json
null
```

**Error Responses**

| Status | Condition        |
|--------|------------------|
| `400`  | `userId` missing |

---

## Internal Notification API Reference

All calls go to the Socket Server at `http://localhost:4000`.

| Endpoint                    | Triggered By         | Payload                                         |
|-----------------------------|----------------------|-------------------------------------------------|
| `POST /notify-new-trip`     | create-trip, cancel-trip (rebroadcast), complete-trip (rebroadcast) | `{ tripId, AFTER_COMPLETE? }` |
| `POST /notify-trip-accepted`| accept-trip          | `{ tripId, driverId }`                          |
| `POST /notify-trip-cancelled` | cancel-trip        | `{ tripId }`                                    |
| `POST /notify-trip-closed`  | close-trip           | `{ tripId }`                                    |
| `POST /notify-trip-completed` | complete-trip      | `{ tripId }`                                    |

---

## Trip Object Schema

```json
{
  "id":         47291,
  "userId":     "user_123",
  "status":     "SEARCHING | ACCEPTED | CANCELLED | CANCELLED BY USER | COMPLETED",
  "driverId":   "driver_456 | null",
  "canceledBy": ["driver_789"]
}
```

---

## Running Locally

```bash
# Install dependencies
npm install

# Start with hot-reload
npm run dev
```

> Make sure the Socket Server (`Backend2` / port 4000) is also running before starting this server.
