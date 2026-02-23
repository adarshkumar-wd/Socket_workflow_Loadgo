# LoadGo Software Architecture

This project is a multi-component ride-hailing system designed for real-time trip management. It consists of two backend services (REST and Real-time) and two frontend applications (Driver and User).

## 🏗 System Architecture

The system is split into 4 distinct components to separate business logic from real-time communication needs.

```mermaid
graph TD
    classDef frontend fill:#eef2f7,stroke:#333,stroke-width:2px;
    classDef backend fill:#f9f9f9,stroke:#333,stroke-width:2px;

    UserApp["Frontend_UserWebApp<br/>(React @ 5173/5174)"]:::frontend
    DriverApp["Driver/WebAPp<br/>(React @ 5173/5174)"]:::frontend
    
    Backend1["Backend1 (Trip Logic)<br/>(Express @ 8000)"]:::backend
    Backend2["Backend2-realtime (Sockets)<br/>(Socket.IO @ 4000)"]:::backend

    %% Client Communication
    UserApp -- "REST (HTTP POST)" --> Backend1
    DriverApp -- "REST (HTTP POST)" --> Backend1
    
    UserApp -- "Sockets (ws)" --> Backend2
    DriverApp -- "Sockets (ws)" --> Backend2

    %% Server Internal Communication
    Backend1 -- "Internal Notify (HTTP POST)" --> Backend2
    Backend2 -- "Fetch Searching Trips (HTTP GET)" --> Backend1
```

---

## 📂 Folder Breakdown

### 1. [Backend1](file:///c:/Users/adars/Desktop/Loadgo_socket_flow_test/Backend1) (Business Logic)
- **Port**: `8000`
- **Role**: The "Source of Truth" for trip data.
- **Responsibilities**:
    - Managing the trip state machine (`SEARCHING` → `ACCEPTED` → `COMPLETED`).
    - Storing trip records (In-memory storage).
    - Triggering notifications via Backend2 whenever a state transition occurs.

### 2. [Backend2-realtime](file:///c:/Users/adars/Desktop/Loadgo_socket_flow_test/Backend2-realtime) (Socket & Real-time)
- **Port**: `4000`
- **Role**: Real-time event bus.
- **Responsibilities**:
    - Managing Socket.IO connections for both Users and Drivers.
    - Implementing room-based broadcasting (`trip_<id>`).
    - Maintaining the `onlineDrivers` registry to direct notifications.

### 3. [Frontend_UserWebApp](file:///c:/Users/adars/Desktop/Loadgo_socket_flow_test/Frontend_UserWebApp) (Passenger App)
- **Role**: User interface for booking rides.
- **Flow**: User creates a trip → Listens for `TRIP_ACCEPTED`.

### 4. [Driver/WebAPp](file:///c:/Users/adars/Desktop/Loadgo_socket_flow_test/Driver/WebAPp) (Service Provider App)
- **Role**: Interface for drivers to receive and manage rides.
- **Flow**: Driver receives `NEW_RIDE` → Accepts or Rejects → Completes Trip.

---

## 🔄 Core Trip Flow

1. **Ride Request**: User App calls `POST /create-trip` on **Backend1**. Backend1 notifies **Backend2**, which emits `NEW_RIDE` to all drivers.
2. **Matching**: Driver App calls `POST /accept-trip` on **Backend1**. Backend1 updates status and notifies **Backend2**. Backend2 emits `TRIP_ACCEPTED` to the specific trip room and `CLOSE_RIDE_REQ` to all other drivers.
3. **Execution**: The trip is active. Both parties are in a shared socket room for real-time updates.
4. **Completion**: Driver App calls `POST /complete-trip` on **Backend1**. Backend1 notifies **Backend2**, which emits `TRIP_COMPLETED` to the trip room.

---

## 🛡 Resilience & Edge Cases

### 1. Socket Reconnection & State Recovery
- **Persistence**: Both React apps use `localStorage` to persist `userId`, `driverId`, and the currently active `tripId`.
- **Rejuvenation**: On socket reconnection (e.g., after temporary signal loss):
    - Clients emit a `REGISTER_USER` or `REGISTER_DRIVER` event.
    - **Backend2** automatically re-joins the socket to its existing `trip_<id>` room based on the persisted `tripId`.
    - **Drivers** immediately receive a fresh list of all current `SEARCHING` trips from the backend, restoring their local queue.

### 2. Trip Cancellation Edge Cases
- **During Search (User Initiated)**: 
    - User clicks "Cancel Request" → Backend1 sets status to `CANCELLED BY USER`.
    - Backend2 broadcasts `TRIP_CLOSED_BY_USER` to **everyone**.
    - All drivers' apps immediately filter their local queues to remove this trip.
- **After Acceptance (User or Driver Initiated)**:
    - Initiating party calls `POST /cancel-trip` on Backend1.
    - Backend2 emits `TRIP_CANCELLED` to the specifically affected room.
    - Both parties are reset to the `IDLE` state. Backend1 then triggers a **rebroadcast** of other pending trips to keep waiting drivers updated.

### 3. Concurrency & Race Conditions (Double Accept)
- **Problem**: Two drivers might click "Accept Ride" at the same time.
- **Solution**: 
    - **Backend1** uses an atomic check. The first request to reach the server changes the status from `SEARCHING` to `ACCEPTED`.
    - Subsequent requests will fail with a `409 Conflict` error.
    - The losing driver's app receives this failure and gracefully clears the trip from their view.

---

## 🚀 Setup & Execution

Run all components concurrently:

```bash
# Terminal 1: REST API
cd Backend1 && npm run dev

# Terminal 2: Socket Server
cd Backend2-realtime && npm run dev

# Terminal 3: Driver App
cd Driver/WebAPp && npm run dev

# Terminal 4: User App
cd Frontend_UserWebApp && npm run dev
```
