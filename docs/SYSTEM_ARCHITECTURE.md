# System Architecture — Shared Table Ledger (Mess Management System)

This document provides a comprehensive technical breakdown of the **Shared Table Ledger** Mess Management System after its modernization and migration to a high-performance **C++17/C++20 Drogon backend** while preserving the existing modern **React + TypeScript frontend**.

---

## 1. High-Level System Architecture

The application adopts a **Decoupled Client-Server Architecture** featuring an offline-capable Progressive Web Application (PWA) client communicating via a RESTful JSON API with a high-throughput, non-blocking asynchronous C++ backend backed by a relational PostgreSQL database.

```mermaid
flowchart TD
    subgraph Client["Presentation Layer (Client)"]
        UI["React 18 + TypeScript SPA"]
        Router["TanStack Router"]
        Query["TanStack Query (Month-Keyed Cache)"]
        Offline["Offline Engine (IndexedDB & Local Storage)"]
        APIClient["src/lib/api-client.ts (Drogon REST Client)"]
    end

    subgraph Backend["C++ Drogon Backend Engine (backend-cpp/)"]
        HTTP["Drogon Event-Driven HTTP Server (epoll / IOCP)"]
        Filters["Middleware Filters (AuthFilter & CorsFilter)"]
        
        subgraph Controllers["Controller Layer"]
            C_Auth["AuthController"]
            C_Work["WorkspaceController"]
            C_Mem["MemberController"]
            C_Meal["MealController"]
            C_Exp["ExpenseController"]
            C_Pay["PaymentController"]
            C_Acc["AccountingController"]
            C_Notif["NotificationController"]
            C_Rep["ReportController"]
            C_Set["SettingsController"]
        end

        subgraph Services["Domain & Core Service Layer"]
            S_Acc["AccountingEngine (Pure C++ Core Math)"]
            S_Dom["DomainServices (Meals, Expenses, Members)"]
            S_Auth["AuthService (Argon2/PBKDF2/SHA-256 + HS256 JWT)"]
            S_Work["WorkspaceService (Payload Aggregation)"]
        end

        subgraph Repositories["Data Access Layer"]
            Repo_DB["DatabaseManager (Connection Pool & Migrations)"]
            Repo_Mem["In-Memory & JSON Disk Snapshot Cache"]
        end
    end

    subgraph Database["Persistence Layer"]
        PG[(PostgreSQL 14+ Relational Database)]
    end

    UI --> Router
    Router --> Query
    Query --> Offline
    Query --> APIClient
    APIClient -- "REST HTTP / JSON (Port 8080)" --> HTTP
    HTTP --> Filters
    Filters --> Controllers
    Controllers --> Services
    Services --> S_Acc
    Services --> Repositories
    Repositories --> PG
    Repositories --> Repo_Mem
```

---

## 2. Layered Architecture Breakdown

### 2.1 Presentation Layer (Frontend)
- **Framework & Language:** React 18, TypeScript 5+, Vite.
- **Routing:** TanStack Router (File-based route tree with strict typed parameters and nested layout boundaries).
- **State & Server Cache:** TanStack Query (`@tanstack/react-query`). Each workspace month has an isolated cache key `["workspace", messId, month]`.
- **UI Components & Styling:** Tailwind CSS, Radix UI primitives (`shadcn/ui`), Lucide icons, Sonner toast notifications.
- **Client Fallback & Resilience:** `src/lib/api-client.ts` serves as the single point of entry to the C++ server. If the backend is unreachable or the device is offline, client operations seamlessly leverage local persistence, preserving 100% application usability.

### 2.2 HTTP & Routing Layer (C++ Drogon Framework)
- **Engine:** Drogon C++ Web Framework utilizing non-blocking, event-driven reactive I/O (based on `trantor`).
- **Threads:** Multi-threaded worker pool sized to host CPU cores (`std::thread::hardware_concurrency()`).
- **Middleware Pipeline:**
  1. `CorsFilter`: Enforces Origin checks, handles `OPTIONS` preflight, configures headers (`Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`).
  2. `AuthFilter`: Inspects `Authorization: Bearer <token>` and `X-Guest-Token`. Parses and verifies HMAC-SHA256 JWT signatures and token expiration timestamps before forwarding requests to handlers.

### 2.3 Controller Layer (`backend-cpp/controllers/`)
Controllers inherit from `drogon::HttpController` and define explicit REST routing paths with parameter validation and HTTP method bindings:
- `AuthController`: User registration, admin login, password hashing, and secure guest session generation.
- `WorkspaceController`: Aggregates the month's complete mess ledger (mess details, members, meals, expenses, payments, notifications, and balance summary).
- `MemberController`: Member CRUD operations, status management (`active`, `inactive`, `left`), and leaving dates.
- `MealController`: Daily meal recording (breakfast, lunch, dinner), atomic bulk month updates, duplicate protection.
- `ExpenseController`: Shared mess expenditures categorization (food, grocery, utilities, household items) with payer attribution.
- `PaymentController`: Member deposits, advance payments, and admin payment status approval.
- `AccountingController`: On-demand calculation of meal rates, individual shares, net balances, and month summaries.
- `NotificationController`: Member-specific alerts, mess announcements, read receipts, and deduplication.
- `ReportController`: RFC-4180 CSV spreadsheet export with formula injection prevention (`=`, `@`, `+`, `-`).
- `SettingsController`: Mess configuration, currency symbols, and invite code regeneration.

### 2.4 Service & Business Logic Layer (`backend-cpp/services/`)
- **`AccountingEngine`:** The definitive mathematical source of truth. Written in modern C++ with floating-point tolerance handling:
  - Total Food Expenses: $\sum \text{expenses where category} \in \{\text{Food}, \text{Grocery}, \text{Bazaar}\}$
  - Total Household Expenses: $\sum \text{expenses where category} \in \{\text{Utilities}, \text{Rent}, \text{Household}, \dots\}$
  - Total Meals: $\sum (\text{breakfast} \times 0.5 + \text{lunch} \times 1.0 + \text{dinner} \times 1.0)$
  - Meal Rate: $\frac{\text{Total Food Expenses}}{\text{Total Meals}}$ (or $0.00$ if total meals equals zero)
  - Household Cost per Member: $\frac{\text{Total Household Expenses}}{\text{Count of Eligible Members}}$
  - Member Balance: $\text{Total Payments} - (\text{Member Meals} \times \text{Meal Rate} + \text{Household Share})$
- **`AuthService`:** Password verification via cryptographic salting and hashing, JWT creation with HMAC-SHA256, and random high-entropy guest invite codes.
- **`WorkspaceService`:** Multi-entity transactional assembly of complete workspace state.
- **`DomainServices`:** High-level validation, entity relationships, and operational rules.

### 2.5 Persistence Layer (`backend-cpp/repositories/`)
- **`DatabaseManager`:** Thread-safe singleton managing the PostgreSQL connection pool.
- **Hybrid Storage Strategy:**
  - In production mode, communicates with PostgreSQL using parameterized prepared statements.
  - In standalone/offline demonstration mode, maintains an in-memory lock-guarded snapshot with atomic JSON disk persistence to `backend-cpp/data/store.json`.
  - Automatic migration runner executing schema migrations from `backend-cpp/migrations/` sequentially on startup.

---

## 3. Data Flow Diagrams

### 3.1 Authentication & Workspace Ingestion Flow

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Mess Admin
    participant React as React Frontend
    participant Filter as Drogon AuthFilter
    participant Ctrl as WorkspaceController
    participant Svc as WorkspaceService
    participant DB as PostgreSQL Database

    Admin->>React: Enters credentials on /auth
    React->>Filter: POST /api/auth/login {email, password}
    Filter->>Ctrl: Forward login request
    Ctrl->>Svc: Validate credentials & Hash
    Svc-->>Ctrl: Returns User Details + JWT (HS256)
    Ctrl-->>React: HTTP 200 {token, messId, user, role}
    React->>React: Store JWT in memory / session storage

    Admin->>React: Navigates to /dashboard
    React->>Filter: GET /api/workspace?month=2026-11 (Bearer Token)
    Filter->>Filter: Verify JWT signature & expiration
    Filter->>Ctrl: Authenticated Request (messId, userId, role)
    Ctrl->>Svc: getWorkspace(messId, month)
    Svc->>DB: Query Mess, Members, Meals, Expenses, Payments
    DB-->>Svc: Entity result sets
    Svc->>Svc: Run AccountingEngine::calculateSummary()
    Svc-->>Ctrl: WorkspacePayload JSON
    Ctrl-->>React: HTTP 200 OK (Full Workspace State)
    React->>React: Update TanStack Query Cache & Render UI
```

### 3.2 Daily Meal Recording & Real-Time Calculation Flow

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Mess Admin
    participant Client as React Client
    participant MealCtrl as MealController
    participant Engine as AccountingEngine
    participant DB as PostgreSQL Database

    Admin->>Client: Enters daily meals on /meals
    Client->>MealCtrl: POST /api/meals/batch {date, meals: [{memberId, b, l, d}]}
    MealCtrl->>MealCtrl: Validate count bounds (0 <= meal <= 10)
    MealCtrl->>DB: Upsert meal records for date & messId
    DB-->>MealCtrl: Success
    MealCtrl->>Engine: Recompute Month Summary & Member Balances
    Engine-->>MealCtrl: Updated AccountingSummary
    MealCtrl-->>Client: HTTP 200 {success: true, summary: {...}}
    Client->>Client: Invalidate ["workspace"] query & refresh cards
```

---

## 4. Security Architecture

### 4.1 Token-Based Authentication
- **Admin & Member Auth:** Stateless JSON Web Tokens (JWT) signed using HMAC-SHA256 (`HS256`).
- **Guest Access:** High-entropy 64-character tokens created upon validating a 6-digit invite code. Tokens have an expiration timestamp (`expires_at`, default 48 hours).
- **Zero Client Trust:** All endpoints verify caller identity, mess membership, and administrative role on the server before mutating data.

### 4.2 SQL Injection & Parameter Tampering Defense
- All database operations in `DatabaseManager` use parameterized queries (`$1, $2, ...` or prepared statements).
- Client-provided identifiers (`messId`, `owner_id`, `role`) in request bodies are ignored in favor of the identity extracted from the verified JWT payload.

### 4.3 Safe Reporting (CSV Formula Injection Protection)
In accordance with OWASP security guidelines, when exporting financial ledgers to CSV (`/api/reports/export-csv`), all cell values starting with `=, +, -, @, \t, \r` are prepended with an apostrophe (`'`) by `backend-cpp/utils/CsvHelper.cpp` to prevent formula execution in spreadsheet software like Microsoft Excel and Google Sheets.

---

## 5. Summary of Architectural Benefits

1. **Massive Performance Gain:** Drogon utilizes an asynchronous non-blocking event loop capable of servicing hundreds of thousands of requests per second with negligible memory footprint.
2. **Deterministic Business Logic:** Core accounting calculations are written in strongly-typed, memory-safe C++ with strict assertions and zero floating-point discrepancies.
3. **Seamless Backward Compatibility:** The React frontend requires zero visual changes; existing routes, layouts, animations, and PWA capabilities remain intact.
4. **Resilient Dual-Mode Execution:** The system functions both as an enterprise client-server setup with PostgreSQL and as an offline-first local application.
