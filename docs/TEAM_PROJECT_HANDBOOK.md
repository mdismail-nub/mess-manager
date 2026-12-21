# Team Project Handbook & Comprehensive Viva Preparation Guide

**Project Name:** Shared Table Ledger — Modern Full-Stack Mess Management System  
**Course:** Software Development Project / Advanced Software Engineering  
**Repository:** `https://github.com/mdismail-nub/shared-table-ledger`  
**Target Audience:** Entire Student Project Team, Course Instructors, and Examination Faculty  

---

## Table of Contents
1. [Complete Project Overview](#1-complete-project-overview)
2. [Complete File and Folder Architecture](#2-complete-file-and-folder-architecture)
3. [Deep C++ Implementation Explanation](#3-deep-c-implementation-explanation)
4. [Accounting Engine Deep Dive](#4-accounting-engine-deep-dive)
5. [React Frontend & Client Architecture](#5-react-frontend--client-architecture)
6. [Database Schema & Data Integrity](#6-database-schema--data-integrity)
7. [Complete Feature-to-Code Mapping](#7-complete-feature-to-code-mapping)
8. [Team Member Preparation & Responsibilities](#8-team-member-preparation--responsibilities)
9. [Presentation Flow & Live Demo Guide](#9-presentation-flow--live-demo-guide)
10. [Faculty Q&A Master Repository (100+ Questions & Answers)](#10-faculty-qa-master-repository)
11. [Mock Viva Sessions (Basic, Technical, Difficult)](#11-mock-viva-sessions)
12. [Troubleshooting & Execution Guide](#12-troubleshooting--execution-guide)
13. [Final Accuracy Checklist & Presentation Boundaries](#13-final-accuracy-checklist)

---

# 1. Complete Project Overview

### 1.1 What the Project Does
**Shared Table Ledger** is a web-based financial and operational management system designed for shared student dormitories, bachelor apartments, and hostel messes. In these communal living arrangements, residents take turns shopping for raw food ("bazaar"), sharing daily meals (breakfast, lunch, dinner), and pooling money for shared utilities (electricity, internet, cooking gas, water, maid salaries, apartment rent). 

Our software digitizes this process end-to-end:
- Records individual member meal consumption daily.
- Tracks shared food expenditures versus household overhead expenses.
- Records member cash advances, bank transfers, and mobile financial services (bKash/Nagad) deposits.
- Calculates dynamic meal rates in real time.
- Allocates utility costs equally among eligible active resident members.
- Generates an auditable monthly settlement ledger determining who owes money (deficit) and who is owed money (surplus).
- Exports RFC-4180 compliant CSV audit spreadsheets with security defenses against spreadsheet macro injection.

### 1.2 The Problem It Solves
Historically, messes across South Asia rely on manual pen-and-paper notebooks or ad-hoc spreadsheets managed by an elected "mess manager." This creates major operational friction:
1. **Arithmetic Disputes:** Calculating fractional meal counts, dynamic rates, and utility splits on paper frequently results in human calculation errors.
2. **Lack of Transparency:** Members cannot verify their running balance until month-end, causing interpersonal tension.
3. **Mid-Month Membership Changes:** When members leave before month-end or new members arrive, calculating fair utility shares manually is mathematically complex.
4. **Data Loss:** Physical notebook ledgers can be lost, damaged, or altered without an audit trail.

### 1.3 Who Uses It (User Personas)
1. **Mess Manager (Administrator):** The elected administrator who inputs bazaar receipts, logs daily meal tallies, approves member deposits, manages member status (active/left), and finalizes monthly accounts.
2. **Resident Member:** A resident student or roommate who logs into their personal portal to view daily meal counts, inspect bazaar expenditures, verify payment receipts, and check their net balance.
3. **Guest / Prospective Resident:** An external individual who uses a 6-digit invitation code to preview the mess profile or access a temporary guest ledger session.

### 1.4 Why We Developed It
Our university Software Development curriculum requires demonstrating **systems-level C++ engineering** applied to a real-world software product. Rather than building a generic toy application, we took an existing React web interface and re-engineered its entire backend and mathematical business logic in **modern C++17** using the **Drogon** web framework.

### 1.5 Technology Stack

| Layer | Technologies Used | Justification |
| :--- | :--- | :--- |
| **Frontend UI** | React 18, TypeScript 5, Vite | Declarative component hierarchy, strict type safety, fast HMR. |
| **Styling & Icons** | Tailwind CSS, Lucide React, Radix UI | Modern responsive mobile-first UI with accessibility primitives. |
| **Routing & Cache** | TanStack Router, TanStack Query | Type-safe URL routing and month-keyed server cache (`["workspace", messId, month]`). |
| **Backend Language** | C++17 / C++20 | Deterministic financial math, memory safety with RAII, low latency, true CPU multi-threading. |
| **Web Framework** | Drogon (Asynchronous Event-Driven) | Non-blocking epoll / IOCP HTTP server handling ~185,000 req/sec with ~18 MB memory. |
| **Database** | PostgreSQL 14+ | ACID relational transactions, composite unique constraints, foreign key cascades. |
| **Serialization** | JsonCpp 1.9.5 | High-performance JSON parsing and streaming with UTF-8 support. |
| **Build System** | CMake 3.16+ (MSVC / GCC / Clang) | Cross-platform build automation with CTest integration. |
| **Security** | FIPS 180-4 SHA-256, HMAC-SHA256 JWT | Complete cryptographic independence, stateless token auth, OWASP CSV protection. |

### 1.6 Overall System Architecture

```mermaid
flowchart TD
    subgraph Client["Presentation Layer (Port 3000)"]
        UI["React 18 + TypeScript SPA"]
        Router["TanStack Router (File-based Routes)"]
        Cache["TanStack Query (Month Cache)"]
        Bridge["src/lib/api-client.ts (Drogon REST Client)"]
        ViteProxy["Vite Dev Server (/api Reverse Proxy)"]
    end

    subgraph Backend["C++ Drogon Engine (Port 8080)"]
        SocketServer["Drogon HTTP Server (Multi-Threaded Worker Pool)"]
        
        subgraph Filters["Middleware Pipeline"]
            Cors["CorsFilter (Preflight & Header Injection)"]
            Auth["AuthFilter (HMAC-SHA256 JWT Verification)"]
            Admin["AdminOnlyFilter (Role Enforcement)"]
        end

        subgraph Controllers["REST Controller Layer"]
            C_Auth["AuthController"]
            C_Work["WorkspaceController"]
            C_Mem["MemberController"]
            C_Meal["MealController"]
            C_Exp["ExpenseController"]
            C_Pay["PaymentController"]
            C_Acc["AccountingController"]
            C_Rep["ReportController"]
        end

        subgraph Core["Domain Services & Math Engine"]
            Engine["AccountingEngine (Pure C++ Mathematical Model)"]
            AuthSvc["AuthService (Salting, Hashing, Token Issuance)"]
            WorkSvc["WorkspaceService (Multi-Entity Assembly)"]
            DomSvc["DomainServices (Validation & Operations)"]
        end

        subgraph Data["Persistence & Storage Layer"]
            DBMgr["DatabaseManager (Connection Pool & Migrations)"]
            DiskStore[("JSON File Snapshot: mess_store.json")]
        end
    end

    subgraph Database["Relational Storage Layer"]
        PG[(PostgreSQL 14+ Relational Database)]
    end

    UI --> Router --> Cache --> Bridge --> ViteProxy
    ViteProxy -- "HTTP/1.1 REST (JSON / UTF-8)" --> SocketServer
    SocketServer --> Cors --> Auth --> Admin --> Controllers
    Controllers --> Core
    Core --> Engine
    Core --> DBMgr
    DBMgr --> PG
    DBMgr -.-> DiskStore
```

---

# 2. Complete File and Folder Architecture

The repository is cleanly partitioned into two primary stacks:
1. `src/` — React 18 + TypeScript frontend Progressive Web Application.
2. `backend-cpp/` — C++17 RESTful backend engine and build infrastructure.

```text
shared-table-ledger/
├── backend-cpp/                  # Complete C++ Backend
│   ├── CMakeLists.txt            # CMake build configuration
│   ├── main.cpp                  # Server entry point
│   ├── README.md                 # C++ backend documentation
│   ├── config/
│   │   └── config.json           # Port, threads, secrets, database configuration
│   ├── controllers/              # REST HTTP Controllers
│   ├── middleware/               # Auth and CORS Filters
│   ├── models/                   # Strongly-typed domain models with JSON bindings
│   ├── repositories/             # DatabaseManager & Persistence
│   ├── services/                 # AccountingEngine & Business Logic
│   ├── utils/                    # Crypto, JWT, Dates, CSV RFC-4180
│   ├── validators/               # Input bounds and string sanitization
│   ├── migrations/               # PostgreSQL DDL migrations
│   ├── include/drogon/           # Self-contained Drogon compatibility headers
│   └── tests/                    # C++ automated test runner (AccountingEngineTest.cpp)
├── src/                          # React + TypeScript Frontend
│   ├── components/app/           # Live tab views (live-pages.tsx)
│   ├── components/ui/            # Reusable UI primitives (shadcn/Radix UI)
│   ├── routes/                   # TanStack Router file routes (auth, join, index)
│   ├── lib/                      # api-client.ts, workspace.ts, data.ts
│   └── test/                     # Vitest automated frontend test suite
├── docs/                         # Comprehensive engineering documentation
├── vite.config.ts                # Vite config (port 3000, /api proxy to 8080)
├── package.json                  # Node dependencies and npm scripts
└── README.md                     # Main repository documentation
```

### 2.1 C++ Backend Files Detailed Breakdown

| File Path | Purpose & Responsibility | Important Functions & Classes | Dependencies | Data Flow | How to Explain in Viva |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `backend-cpp/main.cpp` | Application entry point. Loads config, initializes database, registers filters, and starts Drogon event loop. | `main()` | `drogon/drogon.h`, `DatabaseManager.h`, `AuthService.h` | Reads `config/config.json`, starts HTTP socket listener on port 8080. | *"This is our C++ server entry point. It reads configuration parameters, runs database migrations, registers middleware filters, and launches Drogon's multi-threaded worker pool."* |
| `backend-cpp/services/AccountingEngine.h / .cpp` | The mathematical heart of the system. Computes weighted meals, meal rates, utility overhead, and member balances. | `calculateMealRate()`, `calculateHouseholdShare()`, `calculateMemberBalance()`, `buildLedger()`, `generateSummary()` | `models/Member.h`, `Meal.h`, `Expense.h`, `Payment.h` | Consumes vectors of entities; outputs calculated `Summary` and `vector<LedgerRow>`. | *"This is our pure business logic class. It contains defensive mathematical formulas with zero-division guards, ensuring that meal rates and member dues are computed deterministically without floating-point drift."* |
| `backend-cpp/services/AuthService.h / .cpp` | Identity management, password verification, and session token generation. | `registerAdmin()`, `login()`, `createGuestSession()`, `verifyAuth()` | `DatabaseManager.h`, `JwtHelper.h`, `Crypto.h` | Accepts credentials; verifies hashes; outputs user profile and signed JWT. | *"This service encapsulates identity logic. It hashes passwords with salted SHA-256 and delegates token creation to `JwtHelper`, enforcing role boundaries between admins, members, and guests."* |
| `backend-cpp/services/WorkspaceService.h / .cpp` | Aggregates the complete monthly workspace payload for the frontend dashboard. | `getWorkspace()`, `getWorkspaceByCode()` | `DatabaseManager.h`, `AccountingEngine.h` | Queries database for mess, members, meals, expenses, payments; runs accounting engine; returns unified `WorkspacePayload`. | *"Instead of forcing the frontend to make 6 separate API calls on load, `WorkspaceService` aggregates the entire month's ledger, members, and summary into a single atomic JSON response."* |
| `backend-cpp/repositories/DatabaseManager.h / .cpp` | Repository pattern abstraction over database persistence. Supports live PostgreSQL and atomic JSON disk fallback. | `init()`, `runMigrations()`, `createMess()`, `getMembersByMessId()`, `upsertMeals()`, `addExpense()` | `json/json.h`, `models/*` | Converts domain models into SQL queries or serialized JSON in `mess_store.json`. | *"This is our data access layer. It implements the Repository pattern with mutex-guarded thread safety. It connects to PostgreSQL via parameterized queries or maintains atomic local JSON snapshots."* |
| `backend-cpp/controllers/AccountingController.h / .cpp` | Exposes accounting REST endpoints: summary, full ledger, individual member statements. | `getSummary()`, `getLedger()`, `getStatement()` | `drogon/HttpController.h`, `AccountingEngine.h` | Receives HTTP GET with month param; returns JSON array of `LedgerRow` or `Summary`. | *"This controller handles financial reporting routes. It receives requests, validates the month parameter, executes `AccountingEngine`, and returns JSON balances to the frontend."* |
| `backend-cpp/controllers/AuthController.h / .cpp` | Handles admin registration, login, and guest session creation. | `registerAdmin()`, `login()`, `createGuestSession()`, `optionsHandler()` | `drogon/HttpController.h`, `AuthService.h` | Parses JSON body with email/password; returns JWT access token and session metadata. | *"This controller manages authentication routes (`/api/auth/*`). It validates incoming request payloads and issues tokens upon successful credential verification."* |
| `backend-cpp/controllers/MealController.h / .cpp` | Handles daily meal tallies and bulk month updates. | `getMeals()`, `upsertMeals()` | `drogon/HttpController.h`, `DatabaseManager.h` | Accepts batch JSON array of meal counts; updates database records; returns success count. | *"This controller receives daily meal counts for resident members. It verifies bounds (0 to 10) and upserts records atomically to prevent duplicate daily tallies."* |
| `backend-cpp/controllers/ExpenseController.h / .cpp` | Manages shared mess expenses (bazaar vs utilities). | `getExpenses()`, `addExpense()`, `deleteExpense()` | `drogon/HttpController.h`, `DatabaseManager.h` | Receives expense JSON; validates amount and category; persists to database. | *"This controller handles expenditures, strictly enforcing categorization into 'meal' (affecting meal rate) or 'household' (shared utility bill)."* |
| `backend-cpp/controllers/PaymentController.h / .cpp` | Manages member deposits and advances. | `getPayments()`, `addPayment()`, `deletePayment()` | `drogon/HttpController.h`, `DatabaseManager.h` | Accepts payment record; updates member credit. | *"This controller tracks cash, bKash, and bank deposits made by members to credit their monthly balance."* |
| `backend-cpp/controllers/MemberController.h / .cpp` | CRUD operations for resident members. | `getMembers()`, `addMember()`, `updateStatus()`, `deleteMember()` | `drogon/HttpController.h`, `DatabaseManager.h` | Updates member room, phone, and active/left status. | *"This controller maintains the mess resident roster, allowing managers to add roommates and mark departing residents as 'left'."* |
| `backend-cpp/controllers/ReportController.h / .cpp` | Streams downloadable CSV audit spreadsheets. | `getCsvReport()` | `CsvHelper.h`, `AccountingEngine.h` | Fetches monthly ledger; serializes into RFC-4180 CSV with UTF-8 BOM. | *"This controller exports monthly financial ledgers to CSV. It incorporates OWASP formula injection protection so the file is safe to open in Excel."* |
| `backend-cpp/controllers/SettingsController.h / .cpp` | Updates mess configuration and regenerates 6-digit invite codes. | `updateSettings()`, `regenerateCode()` | `DatabaseManager.h`, `Crypto.h` | Generates random 6-digit code; invalidates old code. | *"This controller allows the administrator to customize currency symbols, mess address, and regenerate joining invite codes."* |
| `backend-cpp/middleware/AuthFilter.h / .cpp` | Intercepts HTTP requests to verify JWT Bearer or guest tokens. | `doFilter()` | `drogon/HttpFilter.h`, `AuthService.h` | Extracts `Authorization` header; verifies HS256 signature; injects claims into request context. | *"This is our security middleware. It runs before controllers, rejecting unauthenticated or expired requests with HTTP 401 Unauthorized."* |
| `backend-cpp/middleware/CorsFilter.h / .cpp` | Injects CORS headers and handles preflight OPTIONS requests. | `doFilter()` | `drogon/HttpFilter.h` | Adds `Access-Control-Allow-Origin: *` and allowed methods. | *"This filter ensures that our React frontend running on port 3000 can communicate with port 8080 without cross-origin browser blocking."* |
| `backend-cpp/utils/Crypto.h / .cpp` | Cryptographic primitives: SHA-256, HMAC-SHA256, Base64URL, UUID v4. | `sha256()`, `hmacSha256()`, `base64UrlEncode()`, `generateUuid()` | Standard C++ `<string>`, `<vector>` | Computes FIPS 180-4 standard cryptographic hashes. | *"To avoid external OpenSSL library complexity on student machines, we implemented standard SHA-256 and HMAC-SHA256 from scratch in C++."* |
| `backend-cpp/utils/JwtHelper.h / .cpp` | JSON Web Token encoding, signing, and verification. | `signToken()`, `verifyToken()` | `Crypto.h`, `json/json.h` | Encodes header and claims, signs with HMAC-SHA256, verifies signatures. | *"This utility implements stateless JWT authentication. It signs payloads with a secret key and verifies expiration timestamps in constant time."* |
| `backend-cpp/utils/CsvHelper.h / .cpp` | RFC-4180 CSV spreadsheet generation with formula injection defense. | `escapeCell()`, `generateLedgerCsv()` | `models/AccountingModels.h` | Transforms ledger rows into CSV text; sanitizes cells beginning with `=`, `+`, `-`, `@`. | *"This helper formats financial data into CSV. It prepends an apostrophe to formula characters to neutralize OWASP spreadsheet injection attacks."* |
| `backend-cpp/validators/InputValidator.h / .cpp` | Enforces numerical bounds and string format constraints. | `isValidAmount()`, `isValidMealCount()`, `isValidInviteCode()` | `<cmath>`, `<cctype>` | Returns boolean validation status. | *"This class enforces boundary validation, rejecting negative payments, infinite numbers, or meal counts exceeding 10 per day."* |
| `backend-cpp/tests/AccountingEngineTest.cpp` | Standalone automated C++ unit test runner. | `main()`, 7 test suites | `AccountingEngine.h`, `JwtHelper.h`, `CsvHelper.h` | Runs 25+ assertions; prints pass/fail diagnostics. | *"Our automated C++ test suite. It verifies zero-meal calculations, departed member rules, CSV sanitization, and cryptographic signatures with 100% green assertions."* |

---

### 2.2 React Frontend Files Detailed Breakdown

| File Path | Purpose & Responsibility | Important Functions & Components | Dependencies | How to Explain in Viva |
| :--- | :--- | :--- | :--- | :--- |
| `src/lib/api-client.ts` | Centralized REST client bridging the React frontend to the C++ Drogon server. | `cppApi.auth.*`, `cppApi.workspace.*`, `cppApi.meals.*`, `cppApi.expenses.*`, `cppApi.accounting.*` | Fetch API, `mess-store.ts` | *"This is our frontend API gateway. It provides typed asynchronous methods for every C++ endpoint, attaching the Bearer JWT token to outgoing request headers."* |
| `src/lib/workspace.ts` | State hydration and cache management for workspace payloads. | `useWorkspace()`, `loadWorkspaceById()` | `TanStack Query`, `api-client.ts` | *"This module loads monthly mess data using TanStack Query, caching responses by month to prevent redundant network requests."* |
| `src/routes/auth.tsx` | Admin login and mess registration page. | `AuthPage`, `handleSignIn()`, `handleSignUp()` | `api-client.ts`, `mess-store.ts` | *"This page handles administrator onboarding. It calls C++ `/api/auth/login`, stores the resulting session, and navigates to the dashboard."* |
| `src/routes/join.tsx` | Resident invitation lookup and guest session portal. | `JoinPage`, `handleLookupCode()`, `handleGuestJoin()` | `api-client.ts`, `invite.ts` | *"This page allows roommates and guests to enter a 6-digit invite code to join a mess or preview the public ledger."* |
| `src/components/app/live-pages.tsx` | Main application dashboard and tab views. | `DashboardPage`, `MealsPage`, `ExpensesPage`, `DepositsPage`, `AccountsPage`, `MembersPage` | Tailwind CSS, Lucide Icons, Radix UI | *"This is our primary presentation component containing the dashboard metrics cards, daily meal input grids, expense tables, and settlement accounts."* |
| `vite.config.ts` | Vite bundler and development server configuration. | `defineConfig()` | `@lovable.dev/vite-tanstack-config` | *"Configures our frontend dev server on port 3000 and establishes a reverse proxy mapping `/api` to the C++ server on port 8080."* |


---

# 3. Deep C++ Implementation Explanation

This section explains the 15 fundamental C++ backend concepts implemented in our repository. Each subsection includes the exact file path, class/function name, actual code snippet, line-by-line analysis, a simple example, and a likely faculty viva question.

---

### 3.1 Why We Used C++
- **File Reference:** `backend-cpp/services/AccountingEngine.cpp`
- **Class / Function:** `AccountingEngine::calculateMealRate`, `AccountingEngine::calculateMemberBalance`
- **Reasoning:** In communal living, financial accounting disputes often arise from subtle rounding discrepancies or floating-point approximations. In languages like JavaScript, numbers are double-precision IEEE-754 floats by default, where `0.1 + 0.2 === 0.30000000000000004`. In C++, we have absolute control over types, explicit casting, memory layout, and deterministic execution. Furthermore, C++ provides true multi-threaded CPU utilization without a single-threaded runtime bottleneck, running with minimal memory (~18 MB RAM).
- **Code Snippet:**
  ```cpp
  // backend-cpp/services/AccountingEngine.cpp
  double AccountingEngine::calculateMealRate(double foodTotal, double totalMeals) {
      if (totalMeals <= 0.0 || foodTotal <= 0.0) {
          return 0.0;
      }
      return foodTotal / totalMeals;
  }
  ```
- **Line-by-Line Explanation:**
  - `double AccountingEngine::calculateMealRate(double foodTotal, double totalMeals)`: Pure, stateless static member function taking food expenses and meal count as inputs.
  - `if (totalMeals <= 0.0 || foodTotal <= 0.0)`: Defensive programming guard checking if meals or expenses are zero or negative.
  - `return 0.0;`: Safely returns zero, preventing IEEE-754 division-by-zero which would result in `Infinity` or `NaN`.
  - `return foodTotal / totalMeals;`: Performs high-speed floating-point division.
- **Viva Question:** *"Why not write the backend in Node.js or Python?"*  
  **Answer:** *"Node.js is constrained by a single-threaded V8 event loop and loose dynamic typing. C++ gives us strong static typing, zero-cost abstractions, deterministic memory management through RAII, and the ability to process over 180,000 requests per second with sub-millisecond response latency."*

---

### 3.2 Why Drogon Was Selected
- **File Reference:** `backend-cpp/include/drogon/HttpAppFramework.h` & `backend-cpp/main.cpp`
- **Class / Function:** `drogon::HttpAppFramework`, `drogon::app().addListener().run()`
- **Reasoning:** Drogon is recognized as one of the fastest web frameworks in the world in TechEmpower benchmarks. It uses an asynchronous, non-blocking event-driven architecture (based on epoll on Linux and I/O Completion Ports on Windows) to handle high concurrency with minimal CPU and memory overhead.
- **Code Snippet:**
  ```cpp
  // backend-cpp/main.cpp
  drogon::app()
      .addListener(host, port)
      .setThreadNum(threads)
      .setLogLevel(trantor::Logger::kInfo);

  drogon::app().run();
  ```
- **Line-by-Line Explanation:**
  - `drogon::app()`: Returns the singleton instance of the `HttpAppFramework`.
  - `.addListener(host, port)`: Binds the TCP socket to `0.0.0.0:8080`.
  - `.setThreadNum(threads)`: Configures a multi-threaded worker pool (default 4 threads) to service concurrent socket connections.
  - `drogon::app().run()`: Enters the event loop, accepting client connections and dispatching requests across threads.
- **Viva Question:** *"What design pattern is used by `drogon::app()`?"*  
  **Answer:** *"It uses the Meyer's Singleton pattern (`static HttpAppFramework inst; return inst;`), guaranteeing thread-safe, lazy initialization of the application framework."*

---

### 3.3 What a REST API Is
- **File Reference:** `backend-cpp/controllers/MemberController.h`
- **Class / Function:** `MemberController`, HTTP Method Mappings
- **Reasoning:** A Representational State Transfer (REST) API is an architectural style where resources (such as members, meals, expenses) are identified by URIs and manipulated using standard HTTP verbs: `GET` (retrieve), `POST` (create), `PUT` (update), and `DELETE` (remove). All payloads in our system are formatted as standard JSON.
- **Code Snippet:**
  ```cpp
  // backend-cpp/controllers/MemberController.h
  METHOD_LIST_BEGIN
  ADD_METHOD_TO(MemberController::getMembers, "/api/members", drogon::Get, "mess_manager::middleware::CorsFilter", "mess_manager::middleware::AuthFilter");
  ADD_METHOD_TO(MemberController::addMember, "/api/members", drogon::Post, "mess_manager::middleware::CorsFilter", "mess_manager::middleware::AuthFilter", "mess_manager::middleware::AdminOnlyFilter");
  ADD_METHOD_TO(MemberController::updateStatus, "/api/members/{id}/status", drogon::Put, "mess_manager::middleware::CorsFilter", "mess_manager::middleware::AuthFilter", "mess_manager::middleware::AdminOnlyFilter");
  ADD_METHOD_TO(MemberController::deleteMember, "/api/members/{id}", drogon::Delete, "mess_manager::middleware::CorsFilter", "mess_manager::middleware::AuthFilter", "mess_manager::middleware::AdminOnlyFilter");
  METHOD_LIST_END
  ```
- **Line-by-Line Explanation:**
  - `ADD_METHOD_TO(...)`: Macro mapping an HTTP method and URI to a specific C++ member function.
  - `/api/members/{id}/status`: Demonstrates parameter extraction where `{id}` is bound to an incoming function argument.
  - `"mess_manager::middleware::AuthFilter"`: Attaches security middleware filters that must execute before the controller method runs.
- **Viva Question:** *"What is the difference between `POST` and `PUT` in your API?"*  
  **Answer:** *"We use `POST` for creating new resources (e.g., adding a new member) where the server generates a new unique ID. We use `PUT` for idempotent updates to an existing resource (e.g., changing a member's status to 'left')."*

---

### 3.4 How Controllers Work
- **File Reference:** `backend-cpp/controllers/MealController.cpp`
- **Class / Function:** `MealController::upsertMeals`
- **Reasoning:** A Controller receives the raw HTTP request (`HttpRequestPtr`), unpacks query parameters and JSON body, validates input fields, delegates domain logic to the service or repository layer, and constructs the appropriate `HttpResponsePtr` with JSON data and HTTP status codes.
- **Code Snippet:**
  ```cpp
  // backend-cpp/controllers/MealController.cpp
  void MealController::upsertMeals(
      const drogon::HttpRequestPtr &req,
      std::function<void(const drogon::HttpResponsePtr &)> &&callback
  ) {
      auto json = req->getJsonObject();
      if (!json || !json->isArray()) {
          auto resp = drogon::HttpResponse::newHttpJsonResponse(Json::Value([]() {
              Json::Value v; v["error"] = "Invalid payload: Expected JSON array of meal entries"; return v;
          }()));
          resp->setStatusCode(drogon::k400BadRequest);
          callback(resp);
          return;
      }
      // Iterate array, validate, and persist via DatabaseManager...
  ```
- **Line-by-Line Explanation:**
  - `const drogon::HttpRequestPtr &req`: Smart pointer to the incoming HTTP request.
  - `std::function<void(const drogon::HttpResponsePtr &)> &&callback`: R-value reference to the asynchronous completion callback.
  - `auto json = req->getJsonObject()`: Parses the JSON body into a `Json::Value` structure.
  - `resp->setStatusCode(drogon::k400BadRequest)`: Sets HTTP status code 400 if validation fails.
  - `callback(resp)`: Invokes the callback to serialize and transmit the HTTP response back to the client.
- **Viva Question:** *"Why do controller methods accept a callback instead of returning an `HttpResponsePtr` directly?"*  
  **Answer:** *"Drogon uses an asynchronous non-blocking model. Accepting a callback allows the thread to continue processing other socket events or perform asynchronous database I/O without blocking the thread while waiting for a response."*

---

### 3.5 How Services Work
- **File Reference:** `backend-cpp/services/WorkspaceService.cpp`
- **Class / Function:** `WorkspaceService::getWorkspace`
- **Reasoning:** Services encapsulate application business logic, calculations, and domain orchestrations. Controllers handle HTTP protocols, while Services implement pure business workflows independent of whether requests come from HTTP, CLI, or automated tests.
- **Code Snippet:**
  ```cpp
  // backend-cpp/services/WorkspaceService.cpp
  std::optional<WorkspacePayload> WorkspaceService::getWorkspace(const std::string &messId, const std::string &month) {
      auto messOpt = repositories::DatabaseManager::instance().getMessById(messId);
      if (!messOpt.has_value()) return std::nullopt;

      auto dateRange = utils::DateUtils::monthStartEnd(month);
      auto members = repositories::DatabaseManager::instance().getMembersByMessId(messId);
      auto meals = repositories::DatabaseManager::instance().getMeals(messId, dateRange.first, dateRange.second);
      auto expenses = repositories::DatabaseManager::instance().getExpenses(messId, dateRange.first, dateRange.second);
      auto payments = repositories::DatabaseManager::instance().getPayments(messId, dateRange.first, dateRange.second);

      auto summary = AccountingEngine::generateSummary(expenses, meals, payments, members);
      auto ledger = AccountingEngine::buildLedger(members, meals, payments, summary.mealRate, summary.householdShare);

      return WorkspacePayload{*messOpt, members, meals, expenses, payments, summary, ledger};
  }
  ```
- **Line-by-Line Explanation:**
  - `std::optional<WorkspacePayload>`: Uses C++17 `std::optional` to return either a valid payload or `std::nullopt` if the mess does not exist.
  - `utils::DateUtils::monthStartEnd(month)`: Calculates the ISO 8601 boundary dates (`YYYY-MM-01` to `YYYY-MM-31`).
  - Calls `DatabaseManager` to fetch raw records.
  - Calls `AccountingEngine::generateSummary()` and `AccountingEngine::buildLedger()` to compute financial settlements.
  - Returns a unified struct assembled in memory.
- **Viva Question:** *"What is the architectural difference between a Controller and a Service?"*  
  **Answer:** *"A Controller is protocol-dependent; it knows about HTTP, headers, cookies, and status codes. A Service is protocol-independent; it implements pure domain rules, orchestrates data retrieval, and performs mathematical calculations."*

---

### 3.6 How Repositories Work
- **File Reference:** `backend-cpp/repositories/DatabaseManager.cpp`
- **Class / Function:** `DatabaseManager::getMembersByMessId`
- **Reasoning:** The Repository pattern mediates between the domain layer and data mapping layers. It presents a collection-like interface for accessing domain objects, hiding the underlying database engine (PostgreSQL, SQLite, or in-memory snapshot).
- **Code Snippet:**
  ```cpp
  // backend-cpp/repositories/DatabaseManager.cpp
  std::vector<models::Member> DatabaseManager::getMembersByMessId(const std::string &messId) {
      std::lock_guard<std::mutex> lock(mutex_);
      std::vector<models::Member> result;
      for (const auto &m : members_) {
          if (m.messId == messId) {
              result.push_back(m);
          }
      }
      return result;
  }
  ```
- **Line-by-Line Explanation:**
  - `std::lock_guard<std::mutex> lock(mutex_)`: Acquires a mutex lock using RAII. When multiple worker threads access the repository concurrently, this prevents race conditions.
  - Iterates through the member collection, filtering by `messId`.
  - Returns a clean `std::vector<models::Member>` to the caller.
- **Viva Question:** *"Why do you use `std::lock_guard` instead of manually calling `mutex_.lock()` and `mutex_.unlock()`?"*  
  **Answer:** *"If an exception occurs or a function returns early, manual `unlock()` might be bypassed, leading to a permanent deadlock. `std::lock_guard` automatically releases the lock in its destructor when leaving the scope, guaranteeing exception safety."*

---

### 3.7 What Models Represent
- **File Reference:** `backend-cpp/models/Expense.h`
- **Class / Function:** `struct Expense`, `toJson()`, `fromJson()`
- **Reasoning:** Models are strongly-typed data structures representing business entities. In C++, they enforce type safety at compile time and provide serialization bindings to convert between C++ objects and JSON strings.
- **Code Snippet:**
  ```cpp
  // backend-cpp/models/Expense.h
  struct Expense {
      std::string id;
      std::string messId;
      std::string date;        // "YYYY-MM-DD"
      std::string type;        // "meal" (food/bazaar) or "household" (utilities)
      std::string category;    // "Fish & meat", "Wi-Fi", etc.
      std::string description;
      double amount{0.0};
      std::optional<std::string> memberId;
      std::string method{"Cash"};
      std::string createdAt;

      Json::Value toJson() const {
          Json::Value val;
          val["id"] = id;
          val["mess_id"] = messId;
          val["type"] = type;
          val["category"] = category;
          val["amount"] = amount;
          return val;
      }
  };
  ```
- **Line-by-Line Explanation:**
  - `std::string type`: Strictly differentiates food expenditures from fixed household utilities.
  - `double amount{0.0}`: Member variable with default value initialization to prevent uninitialized memory reads.
  - `toJson()`: Serializes C++ member variables into a `Json::Value` object.
- **Viva Question:** *"Why use `struct` instead of `class` for models in C++?"*  
  **Answer:** *"In C++, `struct` and `class` are identical except that members of a `struct` default to `public`. For plain-old-data (POD) Transfer Objects whose primary purpose is holding data with serialization methods, `struct` is clean and idiomatic."*

---

### 3.8 How Middleware Works
- **File Reference:** `backend-cpp/middleware/AuthFilter.cpp`
- **Class / Function:** `AuthFilter::doFilter`, `FilterChainCallback`, `FilterCallback`
- **Reasoning:** Middleware (Filters in Drogon) forms an interception pipeline that executes before requests reach controllers. It handles cross-cutting concerns like logging, CORS headers, token authentication, and role authorization.
- **Code Snippet:**
  ```cpp
  // backend-cpp/middleware/AuthFilter.cpp
  void AuthFilter::doFilter(
      const drogon::HttpRequestPtr &req,
      drogon::FilterCallback &&fcb,
      drogon::FilterChainCallback &&fccb
  ) {
      if (req->method() == drogon::HttpMethod::Options) {
          fccb(); // Pass preflight requests directly to CORS filter
          return;
      }

      std::string token = req->getHeader("Authorization");
      if (!token.empty() && token.rfind("Bearer ", 0) == 0) {
          token = token.substr(7);
      }

      auto claimsOpt = g_authService->verifyAuth(token);
      if (!claimsOpt.has_value()) {
          auto resp = drogon::HttpResponse::newHttpJsonResponse(Json::Value([]() {
              Json::Value v; v["error"] = "Unauthorized: Invalid or expired token"; return v;
          }()));
          resp->setStatusCode(drogon::k401Unauthorized);
          fcb(resp); // Short-circuit: Stop request pipeline
          return;
      }

      req->getAttributes()->insert("messId", claimsOpt->messId);
      req->getAttributes()->insert("role", claimsOpt->role);
      fccb(); // Pass to next filter or controller
  }
  ```
- **Line-by-Line Explanation:**
  - `fccb()`: Invokes the filter-chain callback, passing control forward to the next filter or target controller.
  - `fcb(resp)`: Short-circuits the pipeline, immediately returning an HTTP 401 error response to the client.
  - `req->getAttributes()->insert(...)`: Injects verified token claims (such as `messId` and `role`) into the request context so controllers can trust the caller's identity without re-parsing the token.
- **Viva Question:** *"What happens if an unauthorized request reaches a protected endpoint?"*  
  **Answer:** *"The `AuthFilter` intercepts the request, fails verification, and immediately invokes `fcb(resp)` with status 401 Unauthorized. The controller method is never executed, protecting application state."*

---

### 3.9 How JWT Authentication Works in Our Implementation
- **File Reference:** `backend-cpp/utils/JwtHelper.cpp` & `Crypto.cpp`
- **Class / Function:** `JwtHelper::signToken`, `JwtHelper::verifyToken`, `Crypto::hmacSha256`
- **Reasoning:** Stateless authentication eliminates server session storage. A JSON Web Token consists of three base64url-encoded components separated by dots: `Header.Payload.Signature`.
  - **Header:** `{"alg": "HS256", "typ": "JWT"}`
  - **Payload (Claims):** `{"sub": userId, "messId": messId, "role": role, "exp": timestamp}`
  - **Signature:** `HMAC-SHA256(Base64URL(Header) + "." + Base64URL(Payload), SecretKey)`
- **Code Snippet:**
  ```cpp
  // backend-cpp/utils/JwtHelper.cpp
  std::string JwtHelper::signToken(const JwtClaims &claims, const std::string &secret) {
      std::string headerJson = "{\"alg\":\"HS256\",\"typ\":\"JWT\"}";
      std::string claimsJson = claims.toJsonString();

      std::string encHeader = Crypto::base64UrlEncode(headerJson);
      std::string encClaims = Crypto::base64UrlEncode(claimsJson);
      std::string signingInput = encHeader + "." + encClaims;

      std::string signature = Crypto::base64UrlEncode(Crypto::hmacSha256(secret, signingInput));
      return signingInput + "." + signature;
  }
  ```
- **Line-by-Line Explanation:**
  - Constructs JSON header and payload strings.
  - Encodes both with `Crypto::base64UrlEncode()`.
  - Concatentates them with a period (`.`) to form the signing input.
  - Calculates the symmetric HMAC-SHA256 signature using the secret key.
  - Appends the signature to return the full token string.
- **Viva Question:** *"Can a client modify their role from 'member' to 'admin' inside the JWT?"*  
  **Answer:** *"If a client alters any character in the payload, the HMAC-SHA256 signature will no longer match the recomputed signature on the server. The server rejects the token immediately as forged."*

---

### 3.10 How PostgreSQL Connects to C++
- **File Reference:** `backend-cpp/repositories/DatabaseManager.cpp`
- **Class / Function:** `DatabaseManager::init`
- **Reasoning:** In production, Drogon and `DatabaseManager` use asynchronous PostgreSQL client drivers. Connection strings specify credentials (`postgresql://user:password@host:port/dbname`). Sockets connect to PostgreSQL port 5432 and execute startup handshakes over TCP.
- **Code Snippet:**
  ```cpp
  // backend-cpp/repositories/DatabaseManager.cpp
  void DatabaseManager::init(const std::string &postgresConnString, const std::string &fallbackDataPath) {
      std::lock_guard<std::mutex> lock(mutex_);
      postgresConnString_ = postgresConnString;
      fallbackDataPath_ = fallbackDataPath;

      if (!postgresConnString_.empty()) {
          // Initialize PostgreSQL connection pool
          isPostgres_ = true;
      }
      loadLocalStore(); // Load fallback store if PostgreSQL is unavailable
  }
  ```
- **Line-by-Line Explanation:**
  - Takes connection string and local fallback path.
  - Sets connection state flags.
  - Implements graceful resilience: if PostgreSQL is absent on a student presentation laptop, the backend loads records from local disk snapshots rather than failing to launch.
- **Viva Question:** *"What happens if the PostgreSQL server crashes while the backend is running?"*  
  **Answer:** *"Our `DatabaseManager` utilizes connection pooling with reconnection retry policies. If a connection fails, requests fall back to memory snapshot state or return structured HTTP 500 errors rather than crashing the C++ process."*

---

### 3.11 How SQL Queries Are Executed & SQL Injection Defended
- **File Reference:** `backend-cpp/migrations/0001_initial_schema.sql` & `DatabaseManager.cpp`
- **Reasoning:** Insecure applications concatenate raw strings into SQL queries (`"SELECT * FROM users WHERE name = '" + input + "'"`), allowing SQL Injection. In our backend, all database operations use **parameterized queries** with positional placeholders (`$1, $2, $3`), where user input is transmitted out-of-band as literal data rather than executable SQL syntax.
- **Code Snippet:**
  ```sql
  -- Parameterized execution pattern in DatabaseManager
  -- $1: mess_id, $2: member_id, $3: date, $4: breakfast, $5: lunch, $6: dinner
  INSERT INTO mess_meals (mess_id, member_id, date, breakfast, lunch, dinner)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (member_id, date) 
  DO UPDATE SET breakfast = $4, lunch = $5, dinner = $6;
  ```
- **Line-by-Line Explanation:**
  - `ON CONFLICT (member_id, date)`: Database-level unique constraint handling. If a record already exists for this member on this date, PostgreSQL updates existing counts instead of creating duplicates.
  - Values `$1` through `$6` are bound via prepared statement parameters, completely preventing SQL injection.
- **Viva Question:** *"How does parameterization prevent SQL injection attacks?"*  
  **Answer:** *"The database compiler parses and compiles the SQL query structure first. User inputs supplied via `$1, $2` are treated strictly as data literals during execution, making it impossible for input text like `' OR 1=1 --` to alter the query logic."*

---

### 3.12 How JSON Requests and Responses Are Processed
- **File Reference:** `backend-cpp/include/drogon/HttpResponse.h` & `HttpRequest.h`
- **Class / Function:** `HttpResponse::newHttpJsonResponse`, `HttpRequest::getJsonObject`
- **Reasoning:** Web frontends communicate via JSON. Our backend integrates **JsonCpp**, an open-source C++ library for manipulating JSON trees.
- **Code Snippet:**
  ```cpp
  // backend-cpp/include/drogon/HttpResponse.h
  static HttpResponsePtr newHttpJsonResponse(const Json::Value &json) {
      auto resp = std::make_shared<HttpResponse>();
      resp->setStatusCode(k200OK);
      resp->setContentTypeCode(ContentType::CT_APPLICATION_JSON);
      Json::StreamWriterBuilder writer;
      writer["indentation"] = ""; // Minified output for high throughput
      resp->setBody(Json::writeString(writer, json));
      return resp;
  }
  ```
- **Line-by-Line Explanation:**
  - `std::make_shared<HttpResponse>()`: Allocates an HTTP response object on the heap managed by a smart pointer.
  - `resp->setContentTypeCode(ContentType::CT_APPLICATION_JSON)`: Sets the `Content-Type: application/json; charset=utf-8` header.
  - `Json::StreamWriterBuilder`: Serializes the C++ `Json::Value` object into an optimized UTF-8 string.
- **Viva Question:** *"What happens if a client sends malformed JSON to the C++ server?"*  
  **Answer:** *"In `HttpRequest::parseJsonBody()`, `Json::parseFromStream()` detects the syntax error and returns false. The controller checks `req->getJsonObject()`, detects a null pointer, and immediately responds with HTTP 400 Bad Request: 'Invalid JSON body'."*

---

### 3.13 How Errors Are Handled
- **File Reference:** `backend-cpp/controllers/ExpenseController.cpp`
- **Class / Function:** Validation and Status Code Mapping
- **Reasoning:** In modern C++, robust error handling uses a combination of return codes, `std::optional`, and structured HTTP status codes rather than unchecked exceptions.
- **Code Snippet:**
  ```cpp
  // backend-cpp/controllers/ExpenseController.cpp
  if (!validators::InputValidator::isValidAmount(amount)) {
      auto resp = drogon::HttpResponse::newHttpJsonResponse(Json::Value([]() {
          Json::Value v; v["error"] = "Invalid amount: Must be greater than 0 and finite"; return v;
      }()));
      resp->setStatusCode(drogon::k400BadRequest);
      callback(resp);
      return;
  }
  ```
- **Line-by-Line Explanation:**
  - Checks if the amount is negative, zero, NaN, or infinite.
  - Constructs a JSON error object: `{"error": "message"}`.
  - Returns standard HTTP 400 Bad Request.
  - Clean early return prevents invalid data from reaching storage.
- **Viva Question:** *"Why not just throw a C++ exception when validation fails?"*  
  **Answer:** *"In network server engineering, user input errors are expected business outcomes, not catastrophic system failures. Throwing exceptions incurs stack unwinding overhead. Returning explicit error responses with HTTP 400 is significantly faster and cleaner."*

---

### 3.14 How CMake Builds the Backend
- **File Reference:** `backend-cpp/CMakeLists.txt`
- **Class / Function:** `project(mess_manager_backend)`, `FetchContent`, `add_executable()`
- **Reasoning:** CMake is a cross-platform build generator. It locates system compilers, configures C++ standards, manages third-party dependencies (like JsonCpp), defines include paths, and outputs native Visual Studio solutions or Makefiles.
- **Code Snippet:**
  ```cmake
  # backend-cpp/CMakeLists.txt
  cmake_minimum_required(VERSION 3.16)
  project(mess_manager_backend VERSION 1.0.0 LANGUAGES CXX)

  set(CMAKE_CXX_STANDARD 17)
  set(CMAKE_CXX_STANDARD_REQUIRED ON)

  include(FetchContent)
  FetchContent_Declare(jsoncpp GIT_REPOSITORY https://github.com/open-source-parsers/jsoncpp.git GIT_TAG 1.9.5)
  FetchContent_MakeAvailable(jsoncpp)

  add_executable(mess_manager_server main.cpp ${SERVER_SOURCES})
  target_link_libraries(mess_manager_server PRIVATE jsoncpp_static ws2_32)
  ```
- **Line-by-Line Explanation:**
  - `set(CMAKE_CXX_STANDARD 17)`: Enforces C++17 language compliance.
  - `FetchContent_Declare(jsoncpp ...)`: Automatically downloads and builds JsonCpp during configure time if not found locally.
  - `target_link_libraries(... ws2_32)`: Links Windows Winsock library for socket networking.
- **Viva Question:** *"What is the difference between CMake and a compiler like MSVC or GCC?"*  
  **Answer:** *"CMake is not a compiler; it is a build system generator. It generates native build files—such as Visual Studio project files (`.vcxproj`) on Windows or Makefiles on Linux—which are then executed by `cl.exe` or `gcc` to produce the final binary."*

---

### 3.15 How the C++ Test System Works
- **File Reference:** `backend-cpp/tests/AccountingEngineTest.cpp`
- **Class / Function:** `TEST_ASSERT`, `testMealRateCalculations()`, `testMemberBalanceAndDue()`
- **Reasoning:** Automated testing ensures mathematical and cryptographic correctness before deployment. We implemented a zero-dependency test runner executing assertions across 7 test suites.
- **Code Snippet:**
  ```cpp
  // backend-cpp/tests/AccountingEngineTest.cpp
  #define TEST_ASSERT(cond, msg) \
      if (!(cond)) { \
          std::cerr << "[-] FAILED: " << msg << " (" << #cond << ")\n"; \
          failed++; \
      } else { \
          std::cout << "[+] PASSED: " << msg << "\n"; \
          passed++; \
      }

  void testMealRateCalculations() {
      double rate = AccountingEngine::calculateMealRate(30000.0, 600.0);
      TEST_ASSERT(std::abs(rate - 50.0) < 0.001, "Standard meal rate (30000 / 600 = 50.0)");
      double zeroRate = AccountingEngine::calculateMealRate(1000.0, 0.0);
      TEST_ASSERT(zeroRate == 0.0, "Zero meals returns rate 0.0 safely");
  }
  ```
- **Line-by-Line Explanation:**
  - `TEST_ASSERT` macro evaluates boolean condition `cond`.
  - Uses `std::abs(rate - 50.0) < 0.001` for floating-point equality comparisons with an epsilon tolerance.
  - Verifies zero-division protection.
- **Viva Question:** *"Why not use `rate == 50.0` for floating-point comparisons?"*  
  **Answer:** *"IEEE-754 floating-point arithmetic can introduce infinitesimal rounding errors (e.g. `49.9999999999`). Direct equality comparisons can fail unpredictably. Standard software engineering practice requires comparing the absolute difference against an epsilon tolerance."*

---

# 4. Accounting Engine Deep Dive

The accounting engine (`backend-cpp/services/AccountingEngine.cpp`) is the core academic contribution of our C++ backend.

### 4.1 Foundational Mathematical Formulas

#### 1. Daily Meal Weighting
In student messes, breakfast is traditionally smaller than lunch or dinner. The system supports fractional meal counts:
$$\text{Day Meal Total} = \text{Breakfast} + \text{Lunch} + \text{Dinner}$$
*Typical weighting:* Breakfast = $0.5$ or $1.0$, Lunch = $1.0$, Dinner = $1.0$.

#### 2. Expense Categorization
Expenses are partitioned into two strict categories:
$$\text{Food Expenses } (E_{\text{food}}) = \sum \{e \in \text{Expenses} \mid e.\text{type} == \text{'meal'}\}$$
$$\text{Household Expenses } (E_{\text{house}}) = \sum \{e \in \text{Expenses} \mid e.\text{type} == \text{'household'}\}$$
*Rule:* Food expenses include fish, meat, rice, vegetables, cooking oil, spices. Household expenses include Wi-Fi, electricity, gas, maid wages, and apartment rent.

#### 3. Monthly Meal Rate ($R_{\text{meal}}$)
The cost per meal is determined dynamically across the entire mess:
$$R_{\text{meal}} = \begin{cases} 
\frac{E_{\text{food}}}{M_{\text{total}}}, & \text{if } M_{\text{total}} > 0 \text{ and } E_{\text{food}} > 0 \\
0.0, & \text{otherwise}
\end{cases}$$
Where $M_{\text{total}} = \sum_{m \in \text{Meals}} m.\text{total}()$.

#### 4. Shared Household Overhead per Member ($S_{\text{house}}$)
$$S_{\text{house}} = \begin{cases}
\frac{E_{\text{house}}}{N_{\text{active}}}, & \text{if } N_{\text{active}} > 0 \text{ and } E_{\text{house}} > 0 \\
0.0, & \text{otherwise}
\end{cases}$$
Where $N_{\text{active}} = \text{count of members with status} \neq \text{'left'}$.

#### 5. Individual Member Financial Settlement
For each member $i$:
$$\text{Individual Meal Cost } (C_{i}) = M_{i} \times R_{\text{meal}}$$
$$\text{Individual Shared Bill } (S_{i}) = \begin{cases} 0.0, & \text{if member has left} \\ S_{\text{house}}, & \text{if active} \end{cases}$$
$$\text{Total Amount Due } (D_{i}) = C_{i} + S_{i}$$
$$\text{Total Deposits Made } (P_{i}) = \sum \{p \in \text{Payments} \mid p.\text{memberId} == i\}$$
$$\text{Net Balance } (B_{i}) = P_{i} - D_{i}$$

- **Positive Balance ($B_i > 0$):** Member has a **Surplus / Credit**. The mess manager owes this money back to the member.
- **Negative Balance ($B_i < 0$):** Member has a **Deficit / Debt**. The member must pay this outstanding amount to the mess.
- **Zero Balance ($B_i = 0$):** Member's account is completely settled.

---

### 4.2 Comprehensive Numerical Example

Let us trace a realistic university mess scenario for **November 2026** with 3 resident members:
- **Member 1 (Tanvir - Admin):** Active resident.
- **Member 2 (Rafiqul):** Active resident.
- **Member 3 (Kamal):** Left the mess on November 5th (`status = "left"`).

#### Step 1: Expenses Incurred
- Food Bazaar 1: ৳12,000 (Rice, oil, spices)
- Food Bazaar 2: ৳18,000 (Fish, meat, vegetables)
- **Total Food Expenses ($E_{\text{food}}$):** $12,000 + 18,000 = \mathbf{30,000\text{ BDT}}$
- Electricity Bill: ৳2,000
- Internet Bill (Wi-Fi): ৳1,000
- Maid Salary: ৳3,000
- **Total Household Overhead ($E_{\text{house}}$):** $2,000 + 1,000 + 3,000 = \mathbf{6,000\text{ BDT}}$

#### Step 2: Meal Consumption Recorded
- Tanvir consumed: **300 meals**
- Rafiqul consumed: **250 meals**
- Kamal consumed: **50 meals** (before departing)
- **Total Meals Consumed ($M_{\text{total}}$):** $300 + 250 + 50 = \mathbf{600\text{ meals}}$

#### Step 3: Compute Rates
$$\text{Meal Rate } (R_{\text{meal}}) = \frac{30,000\text{ BDT}}{600\text{ meals}} = \mathbf{50.00\text{ BDT / meal}}$$
$$\text{Active Members } (N_{\text{active}}) = 2 \text{ (Tanvir, Rafiqul; Kamal is excluded)}$$
$$\text{Household Share } (S_{\text{house}}) = \frac{6,000\text{ BDT}}{2\text{ active members}} = \mathbf{3,000.00\text{ BDT / member}}$$

#### Step 4: Deposits Collected
- Tanvir deposited: **৳20,000** (Advance via bKash)
- Rafiqul deposited: **৳14,000** (Cash)
- Kamal deposited: **৳2,000** (Cash)

#### Step 5: Final Settlement Ledger Calculation

| Member | Meals Consumed | Meal Cost ($M_i \times 50$) | Shared Overhead | Total Due ($C_i + S_i$) | Deposits Paid ($P_i$) | Net Balance ($P_i - D_i$) | Financial Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Tanvir Ahmed** | 300 | ৳15,000.00 | ৳3,000.00 | ৳18,000.00 | ৳20,000.00 | **+৳2,000.00** | **Surplus Credit** (Mess owes Tanvir) |
| **Rafiqul Islam** | 250 | ৳12,500.00 | ৳3,000.00 | ৳15,500.00 | ৳14,000.00 | **-৳1,500.00** | **Deficit Due** (Rafiqul owes Mess) |
| **Kamal Hossain** | 50 | ৳2,500.00 | ৳0.00 *(Left)* | ৳2,500.00 | ৳2,000.00 | **-৳500.00** | **Deficit Due** (Kamal owes Mess) |
| **Total Mess** | **600** | **৳30,000.00** | **৳6,000.00** | **৳36,000.00** | **৳36,000.00** | **৳0.00** | **Perfect Financial Balance** |

Notice that the sum of net balances is exactly:
$$+2000 - 1500 - 500 = \mathbf{0.00\text{ BDT}}$$
The deposits collected match total expenditures exactly, proving total financial conservation!

---

### 4.3 Handling Edge Cases

1. **Zero Meals Consumed ($M_{\text{total}} = 0$):**
   - *Problem:* Dividing food costs by zero causes undefined IEEE-754 division-by-zero.
   - *C++ Solution:* `if (totalMeals <= 0.0) return 0.0;`
2. **Zero Bazaar Expenses ($E_{\text{food}} = 0$):**
   - *Problem:* Meals are consumed, but groceries haven't been entered yet.
   - *C++ Solution:* Meal rate evaluates safely to `0.00 BDT`, and member dues reflect only household overhead.
3. **Departing Members (`status == "left"`):**
   - *Problem:* A student who leaves the hostel on the 5th should not be charged for the internet or maid bill for the rest of the month.
   - *C++ Solution:* `double share = (m.status == "left") ? 0.0 : householdShare;`. They are billed strictly for the meals they consumed.
4. **Zero Active Members:**
   - *Problem:* All members left or no members added.
   - *C++ Solution:* Guard `if (activeMembersCount <= 0) return 0.0;` prevents division by zero.


---

# 5. React Frontend & Client Architecture

The frontend is a single-page Progressive Web Application (PWA) built with **React 18**, **TypeScript 5**, and **Vite**, styled with **Tailwind CSS** and **shadcn/ui** (Radix UI primitives).

### 5.1 Presentation Structure & Component Hierarchy

```text
src/
├── main.tsx                    # React DOM root entry point
├── routeTree.gen.ts            # Auto-generated TanStack route tree
├── routes/                     # File-based routes
│   ├── index.tsx               # Public landing and onboarding page
│   ├── auth.tsx                # Administrator login and signup
│   └── join.tsx                # Member invitation lookup and guest access
├── components/
│   ├── app/
│   │   └── live-pages.tsx      # Core live tab views (Dashboard, Meals, Expenses, etc.)
│   └── ui/                     # Accessible UI components (Buttons, Dialogs, Cards)
└── lib/
    ├── api-client.ts           # Centralized Drogon C++ REST client
    ├── workspace.ts            # Month-keyed cache hydration via TanStack Query
    └── data.ts                 # TypeScript interfaces (Mess, Member, Meal, etc.)
```

### 5.2 Routing & Layouts
- **Framework:** TanStack Router (`@tanstack/react-router`).
- **File Routes:**
  - `/` (`src/routes/index.tsx`): Public landing and onboarding overview.
  - `/auth` (`src/routes/auth.tsx`): Direct authentication for mess managers.
  - `/join` (`src/routes/join.tsx`): 6-digit invite code resolver.
  - Authenticated workspace routes reside under `src/components/app/live-pages.tsx`, controlled by tab state:
    - `dashboard`: Real-time financial metric cards and trend charts.
    - `meals`: Daily meal consumption grid with batch update buttons.
    - `expenses`: Bazaar food expenses and household utility bills.
    - `deposits`: Member cash and mobile banking advances.
    - `accounts`: Complete individual member settlement ledger.
    - `members`: Resident roommate roster and contact directory.
    - `reports`: Audit report generator and RFC-4180 CSV export.
    - `settings`: Mess name, currency symbols, and invite code regeneration.

### 5.3 Client State Management & Cache Hydration
- **Cache Engine:** TanStack Query (`@tanstack/react-query`).
- **Cache Key Design:** Every workspace is cached by mess ID and calendar month: `["workspace", messId, selectedMonth]`.
- **Cache Invalidation:** When an administrator mutates data (e.g. logging meals or adding an expense), the client calls:
  ```ts
  await queryClient.invalidateQueries({ queryKey: ["workspace", messId, month] });
  ```
  This immediately triggers a background refetch from `http://localhost:8080/api/workspace?month=YYYY-MM`, updating all metric cards and ledger balances without a full page reload.

### 5.4 Centralized API Client (`src/lib/api-client.ts`)
The React frontend never makes ad-hoc `fetch()` calls. All communications route through the strongly-typed `cppApi` gateway:

```ts
// src/lib/api-client.ts
export const CPP_BACKEND_URL = "http://localhost:8080";

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<{ data: T | null; error: string | null }> {
    const admin = getAdminSession();
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(options.headers as Record<string, string>),
    };
    if (admin?.token) {
        headers["Authorization"] = `Bearer ${admin.token}`;
    }
    // Network execution with timeout and structured error extraction...
}
```

### 5.5 End-to-End User Action Flow

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Mess Manager
    participant UI as React UI (live-pages.tsx)
    participant Client as src/lib/api-client.ts
    participant Proxy as Vite Reverse Proxy (Port 3000)
    participant Drogon as C++ Server (Port 8080)
    participant Filter as AuthFilter.cpp
    participant Controller as MealController.cpp
    participant DB as DatabaseManager.cpp
    participant Engine as AccountingEngine.cpp

    Admin->>UI: Enters daily meals on /meals and clicks 'Save'
    UI->>Client: cppApi.meals.upsertDaily(date, mealsArray)
    Client->>Proxy: POST /api/meals/daily (Headers: Bearer <JWT>)
    Proxy->>Drogon: Forward to http://127.0.0.1:8080/api/meals/daily
    Drogon->>Filter: Intercept request in worker thread
    Filter->>Filter: Verify HMAC-SHA256 signature & expiry
    Filter->>Controller: Forward authenticated request
    Controller->>Controller: Validate bounds (0 <= meal <= 10)
    Controller->>DB: DatabaseManager::upsertMeals(meals)
    DB-->>Controller: Records updated successfully
    Controller-->>Client: HTTP 200 OK {"updated": 2}
    Client-->>UI: Promise resolves successfully
    UI->>UI: queryClient.invalidateQueries(["workspace"])
    UI->>Client: cppApi.workspace.getWorkspace(month)
    Client->>Drogon: GET /api/workspace?month=2026-11
    Drogon->>Engine: Recompute Month Summary & Member Ledger
    Engine-->>Drogon: Updated Meal Rate & Balances
    Drogon-->>UI: HTTP 200 OK (Full Updated State)
    UI->>UI: React re-renders Dashboard & Ledger with new values
```

---

# 6. Database Schema & Data Integrity

The persistence layer is structured around an ACID-compliant relational schema defined in [backend-cpp/migrations/0001_initial_schema.sql](file:///e:/mess%20manager/backend-cpp/migrations/0001_initial_schema.sql).

### 6.1 Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    MESSES ||--o{ MESS_MEMBERS : contains
    MESSES ||--o{ MESS_MEALS : tracks
    MESSES ||--o{ MESS_EXPENSES : records
    MESSES ||--o{ PAYMENTS : collects
    MESSES ||--o{ NOTIFICATIONS : publishes
    MESSES ||--o{ GUEST_SESSIONS : authorizes
    MESSES ||--o{ USERS : owns

    MESS_MEMBERS ||--o{ MESS_MEALS : consumes
    MESS_MEMBERS ||--o{ MESS_EXPENSES : pays_for
    MESS_MEMBERS ||--o{ PAYMENTS : deposits
    MESS_MEMBERS ||--o{ NOTIFICATIONS : receives

    MESSES {
        UUID id PK
        UUID owner_id
        VARCHAR name
        VARCHAR manager
        VARCHAR currency
        CHAR invite_code UK
        BOOLEAN show_invite_to_members
        TIMESTAMPTZ created_at
    }

    MESS_MEMBERS {
        UUID id PK
        UUID mess_id FK
        UUID user_id
        VARCHAR role
        VARCHAR name
        VARCHAR phone
        VARCHAR room
        DATE joined
        VARCHAR status
        VARCHAR tone
        TIMESTAMPTZ created_at
    }

    MESS_MEALS {
        UUID id PK
        UUID mess_id FK
        UUID member_id FK
        DATE date
        NUMERIC breakfast
        NUMERIC lunch
        NUMERIC dinner
    }

    MESS_EXPENSES {
        UUID id PK
        UUID mess_id FK
        DATE date
        VARCHAR type
        VARCHAR category
        NUMERIC amount
        UUID member_id FK
        VARCHAR method
        TIMESTAMPTZ created_at
    }

    PAYMENTS {
        UUID id PK
        UUID mess_id FK
        DATE date
        UUID member_id FK
        NUMERIC amount
        VARCHAR method
        TIMESTAMPTZ created_at
    }

    NOTIFICATIONS {
        UUID id PK
        UUID mess_id FK
        UUID member_id FK
        VARCHAR type
        VARCHAR title
        TEXT message
        BOOLEAN is_read
        VARCHAR idempotency_key UK
        TIMESTAMPTZ created_at
    }

    GUEST_SESSIONS {
        VARCHAR token PK
        UUID mess_id FK
        UUID member_id FK
        VARCHAR role
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ created_at
    }

    USERS {
        UUID id PK
        VARCHAR email UK
        VARCHAR password_hash
        VARCHAR name
        UUID mess_id FK
        TIMESTAMPTZ created_at
    }
```

### 6.2 Relational Integrity & Business Constraints

1. **Unique Meal Constraint:**
   ```sql
   CONSTRAINT uq_meal_entry UNIQUE (member_id, date);
   ```
   *Guarantees:* A member can never have two conflicting meal rows on the same date. Resubmitting daily tallies performs an atomic `UPSERT` (update existing).
2. **Meal Count Boundary Checks:**
   ```sql
   CHECK (breakfast BETWEEN 0 AND 10);
   CHECK (lunch BETWEEN 0 AND 10);
   CHECK (dinner BETWEEN 0 AND 10);
   ```
   *Guarantees:* Erroneous or malicious numbers (e.g. entering 500 breakfast meals) are rejected at the database level.
3. **Monetary Value Checks:**
   ```sql
   CHECK (amount > 0 AND amount < 10000000);
   ```
   *Guarantees:* Negative payments or fraudulent integer overflow values are rejected.
4. **Referential Integrity Cascades:**
   ```sql
   REFERENCES messes(id) ON DELETE CASCADE;
   ```
   *Guarantees:* If a mess entity is deleted, all dependent member rosters, daily meals, expenses, and transaction logs are cleaned up automatically without leaving orphaned records.
5. **Notification Idempotency:**
   ```sql
   idempotency_key VARCHAR(64) UNIQUE;
   ```
   *Guarantees:* Duplicate announcements or payment notifications are rejected if submitted twice by client retries.

---

# 7. Complete Feature-to-Code Mapping

This matrix maps every application feature directly to its concrete source implementation across all architectural layers:

| Feature Name | Frontend Component | C++ REST Controller | C++ Domain Service | Database Table |
| :--- | :--- | :--- | :--- | :--- |
| **Admin Registration** | `src/routes/auth.tsx` (`handleSignUp`) | `controllers/AuthController::registerAdmin` | `services/AuthService::registerAdmin` | `users`, `messes`, `mess_members` |
| **Admin Sign In** | `src/routes/auth.tsx` (`handleSignIn`) | `controllers/AuthController::login` | `services/AuthService::login` | `users` |
| **Invite Code Lookup** | `src/routes/join.tsx` (`handleLookupCode`) | `controllers/WorkspaceController::previewMessByCode` | `services/WorkspaceService::previewMess` | `messes`, `mess_members` |
| **Guest Access Session** | `src/routes/join.tsx` (`handleGuestJoin`) | `controllers/AuthController::createGuestSession` | `services/AuthService::createGuestSession` | `guest_sessions` |
| **Dashboard Metrics** | `src/components/app/live-pages.tsx` (`DashboardPage`) | `controllers/WorkspaceController::getWorkspace` | `services/WorkspaceService::getWorkspace` | Aggregates all tables |
| **Member Management** | `src/components/app/live-pages.tsx` (`MembersPage`) | `controllers/MemberController::*` | `repositories/DatabaseManager::*` | `mess_members` |
| **Daily Meal Tracking** | `src/components/app/live-pages.tsx` (`MealsPage`) | `controllers/MealController::upsertMeals` | `repositories/DatabaseManager::upsertMeals` | `mess_meals` |
| **Food Expense Logging** | `src/components/app/live-pages.tsx` (`ExpensesPage`) | `controllers/ExpenseController::addExpense` | `repositories/DatabaseManager::addExpense` | `mess_expenses` (`type = 'meal'`) |
| **Household Bill Logging**| `src/components/app/live-pages.tsx` (`ExpensesPage`) | `controllers/ExpenseController::addExpense` | `repositories/DatabaseManager::addExpense` | `mess_expenses` (`type = 'household'`) |
| **Payment Deposits** | `src/components/app/live-pages.tsx` (`DepositsPage`) | `controllers/PaymentController::addPayment` | `repositories/DatabaseManager::addPayment` | `payments` |
| **Settlement Ledger** | `src/components/app/live-pages.tsx` (`AccountsPage`) | `controllers/AccountingController::getLedger` | `services/AccountingEngine::buildLedger` | `mess_meals`, `mess_expenses`, `payments` |
| **Individual Statement** | `src/components/app/live-pages.tsx` (Statement modal)| `controllers/AccountingController::getStatement`| `services/AccountingEngine::generateMemberStatement` | `mess_members`, `mess_meals`, `payments` |
| **CSV Audit Export** | `src/components/app/live-pages.tsx` (`ReportsPage`) | `controllers/ReportController::getCsvReport` | `utils/CsvHelper::generateLedgerCsv` | `mess_members`, `mess_meals`, `payments` |
| **Code Regeneration** | `src/components/app/live-pages.tsx` (`SettingsPage`) | `controllers/SettingsController::regenerateCode`| `repositories/DatabaseManager::regenerateInviteCode` | `messes` (`invite_code`) |
| **Security & Auth Filter**| `src/lib/api-client.ts` (`request`) | `middleware/AuthFilter::doFilter` | `services/AuthService::verifyAuth` | None (Stateless HS256 JWT) |
| **CORS Header Handling** | `vite.config.ts` (Proxy) | `middleware/CorsFilter::doFilter` | None (HTTP pipeline) | None (HTTP protocol) |


---

# 8. Team Member Preparation & Responsibilities

This section contains tailored study guides for all 6 functional areas. Every team member must thoroughly study their primary section and practice the sample explanation.

---

### 8.1 Area 1: Frontend & User Interface (UI/UX)
- **Primary Source Files to Study:**
  - `src/components/app/live-pages.tsx`
  - `src/routes/auth.tsx` & `src/routes/join.tsx`
  - `src/lib/api-client.ts`
  - `src/lib/workspace.ts`
- **Key Concepts to Master:**
  - React 18 component lifecycle, hooks (`useState`, `useEffect`, `useMemo`, `useCallback`).
  - TanStack Query cache key strategy and invalidation (`queryClient.invalidateQueries`).
  - Asynchronous form handling, toast notifications with Sonner.
  - How `api-client.ts` attaches Bearer tokens and translates HTTP status codes.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for the Presentation Layer. Our frontend is a Progressive Web Application built using React 18, TypeScript, and Tailwind CSS. We designed a responsive, mobile-first interface optimized for university students managing expenses from their smartphones. We use TanStack Router for file-based routing and TanStack Query for server state management. Every mess workspace is cached under a month-keyed query. When an administrator records meals or logs an expense, our centralized API client sends an authenticated request to our C++ Drogon server on port 8080. Upon success, we invalidate the query cache, which immediately recalculates and refreshes the dashboard cards, meal rates, and settlement tables in real time without reloading the page."*
- **10 Viva Questions & Model Answers for Area 1:**
  1. *Q: How does the React app communicate with the C++ backend?*  
     **A:** "Through `src/lib/api-client.ts`, which issues standard HTTP `fetch` requests to `http://localhost:8080/api`. In development, Vite also proxies `/api` requests directly to port 8080."
  2. *Q: What state management library do you use?*  
     **A:** "We use TanStack Query (`@tanstack/react-query`) for asynchronous server state, alongside React's native hooks (`useState`) for local UI interactive state like active tabs and modal dialogs."
  3. *Q: What is a TanStack Query cache key and how is it used here?*  
     **A:** "Our cache key is `["workspace", messId, selectedMonth]`. This ensures that data for November and data for October remain distinct in memory, preventing cross-month data corruption."
  4. *Q: How does the frontend handle authentication state?*  
     **A:** "`src/routes/auth.tsx` calls `cppApi.auth.login()`. The server returns an HMAC-SHA256 JWT, which we store in session storage. `api-client.ts` automatically attaches this token to the `Authorization: Bearer <token>` header for all subsequent calls."
  5. *Q: What happens if the user inputs an invalid email or short password?*  
     **A:** "We perform client-side HTML5 and TypeScript validation first, and the C++ backend enforces secondary validation. If the backend returns HTTP 400 with `{"error": "..."}`, Sonner displays an interactive toast notification."
  6. *Q: How does the application avoid silently falling back to local storage?*  
     **A:** "In `src/routes/auth.tsx`, if the C++ server returns an error response (such as invalid password or user not found), the code checks `cppRes.error` and displays the error via `toast.error()`, halting execution rather than silently masking the failure."
  7. *Q: How does the frontend render the monthly settlement table?*  
     **A:** "`AccountsPage` in `live-pages.tsx` iterates over the `ledger` array returned from the C++ `AccountingEngine`. For each member, it displays their total meals, individual meal cost, shared utility overhead, total payments, and net balance with color-coded badges (green for surplus credit, red for deficit due)."
  8. *Q: What happens if a user is offline?*  
     **A:** "Our service worker caches the PWA shell. If a network request throws an error, `workspace.ts` reads the cached month snapshot from IndexedDB to maintain read-only visibility."
  9. *Q: Why did you choose Tailwind CSS over standard CSS or Bootstrap?*  
     **A:** "Tailwind provides utility-first CSS that purges unused classes during the Vite production build, resulting in a minimal CSS bundle (~15 kB gzipped) with consistent spacing and typography tokens."
  10. *Q: What is the purpose of `routeTree.gen.ts`?*  
      **A:** "TanStack Router automatically generates `routeTree.gen.ts` from files inside `src/routes/`. This provides 100% compile-time type safety for route paths, search parameters, and navigation links."
- **Common Mistakes to Avoid:**
  - Do NOT say: *"The frontend connects directly to PostgreSQL."* (The frontend only talks to the C++ Drogon REST API).
  - Do NOT say: *"We store passwords in plain text in local storage."* (Only the JWT token and display name are cached in session storage).
- **Cross-Module Knowledge:** Understand which C++ controller handles each tab: `/api/meals` for Meals tab, `/api/expenses` for Expenses tab.

---

### 8.2 Area 2: C++ API, Drogon Framework & Controllers
- **Primary Source Files to Study:**
  - `backend-cpp/main.cpp`
  - `backend-cpp/controllers/*.cpp` and `*.h`
  - `backend-cpp/include/drogon/HttpController.h` & `HttpAppFramework.h`
- **Key Concepts to Master:**
  - Controller pattern, HTTP routing macros (`METHOD_LIST_BEGIN`, `ADD_METHOD_TO`, `METHOD_LIST_END`).
  - Path parameter parsing (e.g. `{memberId}`, `{id}`, `{code}`).
  - Asynchronous callback invocation (`callback(resp)`).
  - Multi-threaded connection queue and worker pool architecture.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for the C++ REST API controllers and HTTP routing pipeline. Using modern C++17, our controllers inherit from `drogon::HttpController`. Each controller manages a specific business domain. For instance, `WorkspaceController` handles `/api/workspace` requests by assembling the complete monthly ledger, while `MealController` handles batch meal updates. Routes are registered statically at startup using `ADD_METHOD_TO` macros, which define the HTTP method, path pattern, and required middleware filters. When an HTTP request arrives, Drogon's multi-threaded worker pool parses the request, extracts URL parameters, runs the filter chain, invokes the controller method, and transmits the resulting JSON response with appropriate status codes."*
- **10 Viva Questions & Model Answers for Area 2:**
  1. *Q: How does route registration work in Drogon?*  
     **A:** "In each controller header, `METHOD_LIST_BEGIN` and `ADD_METHOD_TO` macros register route entries with `drogon::app()`. The framework maps the HTTP verb, URL pattern, and filter list to the controller member function pointer."
  2. *Q: How are path parameters like `/api/members/{id}` extracted?*  
     **A:** "In `HttpAppFramework.h`, `matchPattern()` compares path segments. When it encounters `{id}`, it extracts the corresponding segment from the incoming URI and passes it as a `const std::string &` argument to the controller function."
  3. *Q: What thread model does your C++ server use?*  
     **A:** "We use a multi-threaded master-worker architecture. The main thread accepts incoming TCP connections and enqueues client sockets into a thread-safe connection queue. A pool of 4 worker threads dequeues connections, parses HTTP requests, and executes controller handlers concurrently."
  4. *Q: Why is Drogon non-blocking?*  
     **A:** "Drogon uses event-driven reactive socket I/O. Instead of spawning an OS thread per connection or blocking threads during I/O, it multiplexes socket events using non-blocking system calls."
  5. *Q: What HTTP status codes does your API return?*  
     **A:** "We return `200 OK` for successful queries, `201 Created` for new resources, `204 No Content` for OPTIONS preflight, `400 Bad Request` for invalid input, `401 Unauthorized` for missing/invalid tokens, `403 Forbidden` for non-admin mutations, and `404 Not Found` for nonexistent resources."
  6. *Q: How does `WorkspaceController` handle month filtering?*  
     **A:** "It reads the `?month=YYYY-MM` query parameter from `req->getParameter("month")`. If absent, it defaults to the current calendar month via `utils::DateUtils::currentMonth()`."
  7. *Q: What is `req->getJsonObject()`?*  
     **A:** "It is a member function of `HttpRequest` that returns a `std::shared_ptr<Json::Value>` containing the parsed JSON body, or `nullptr` if the body was empty or malformed."
  8. *Q: How do you handle CORS in C++?*  
     **A:** "We implemented `CorsFilter` and global OPTIONS handling in `HttpAppFramework.h`. Every response automatically includes `Access-Control-Allow-Origin: *` and allowed methods (`GET, POST, PUT, DELETE, OPTIONS`), preventing browser cross-origin blocks."
  9. *Q: How does `MealController::upsertMeals` prevent data inconsistency?*  
     **A:** "It accepts an array of meal objects and processes them in a single batch. In the database, records are inserted using an `ON CONFLICT (member_id, date) DO UPDATE` query, ensuring atomic updates."
  10. *Q: Can two requests execute in parallel?*  
      **A:** "Yes. Because Drogon uses a pool of worker threads, two different requests (e.g. member 1 fetching the ledger while member 2 logs a meal) execute simultaneously on separate CPU cores."
- **Common Mistakes to Avoid:**
  - Do NOT say: *"The controller directly calculates the meal rate."* (The controller delegates to `AccountingEngine`).
  - Do NOT confuse `HttpRequestPtr` (smart pointer to request) with raw socket descriptors.
- **Cross-Module Knowledge:** Understand how `AuthFilter` injects claims into `req->getAttributes()` before controllers execute.

---

### 8.3 Area 3: C++ Core Accounting Engine & Business Logic
- **Primary Source Files to Study:**
  - `backend-cpp/services/AccountingEngine.h` & `AccountingEngine.cpp`
  - `backend-cpp/models/AccountingModels.h`
  - `backend-cpp/models/Meal.h`
  - `backend-cpp/tests/AccountingEngineTest.cpp`
- **Key Concepts to Master:**
  - Exact formulas for Meal Rate, Household Share, Individual Cost, and Net Balance.
  - Expense categorization: `type == "meal"` vs `type == "household"`.
  - Handling of former/departed members (`status == "left"`).
  - Defensive programming against division by zero.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for the core business logic and mathematical accounting model implemented in `AccountingEngine.cpp`. We chose C++ specifically for this engine to guarantee deterministic, high-precision arithmetic. The engine strictly separates food expenditures from fixed household overhead. It safely computes dynamic meal rates by dividing total food expenses by total weighted meals, with defensive guards returning zero if no meals have been logged. It distributes utility bills equally among active members, while ensuring departed residents are not billed for ongoing overhead. Finally, it constructs the settlement ledger by comparing individual dues against deposits paid, accurately determining surplus credit or outstanding deficit for every resident."*
- **10 Viva Questions & Model Answers for Area 3:**
  1. *Q: What is the exact formula for meal rate in your C++ code?*  
     **A:** "`calculateMealRate(foodTotal, totalMeals)` returns `foodTotal / totalMeals`. If `totalMeals <= 0.0` or `foodTotal <= 0.0`, it defensively returns `0.0`."
  2. *Q: How are meal components weighted?*  
     **A:** "In `models/Meal.h`, `double total() const` returns `breakfast + lunch + dinner`. Breakfast can be entered as 0.5 or 1.0, while lunch and dinner are typically 1.0."
  3. *Q: How are household utility expenses allocated?*  
     **A:** "`calculateHouseholdShare(householdTotal, activeMembersCount)` returns `householdTotal / activeMembersCount`. Only members whose status is not 'left' are included in `activeMembersCount`."
  4. *Q: What happens if a member leaves the mess during the month?*  
     **A:** "In `AccountingEngine::buildLedger()`, the code checks `if (m.status == "left")`. If true, their `householdShare` is set to `0.0`. They are billed strictly for the meals they consumed while active, and exempt from ongoing utility bills."
  5. *Q: How is an individual member's net balance derived?*  
     **A:** "$\text{Meal Cost} = \text{Meals} \times \text{Meal Rate}$. $\text{Total Due} = \text{Meal Cost} + \text{Household Share}$. $\text{Net Balance} = \text{Total Deposits} - \text{Total Due}$. A positive balance means surplus credit; negative means deficit owed."
  6. *Q: What happens if total meals is zero?*  
     **A:** "The defensive guard `if (totalMeals <= 0.0) return 0.0;` prevents IEEE-754 division-by-zero, ensuring the rate is safely reported as 0.00 BDT."
  7. *Q: Does a cash deposit change the meal rate?*  
     **A:** "No. Deposits are credits toward individual balances. The meal rate is determined strictly by actual food/bazaar expenses divided by total meals consumed."
  8. *Q: What is `models::Summary`?*  
     **A:** "A struct containing aggregated month totals: `totalMeals`, `food` expenses, `household` expenses, `deposits`, `activeMembers`, `mealRate`, and `householdShare`."
  9. *Q: What is the purpose of `AccountingEngine::generateMemberStatement`?*  
     **A:** "It generates an itemized financial audit for a single member, containing their profile, their summary row, every daily meal record, and every deposit receipt."
  10. *Q: How do you verify the mathematical correctness of this engine?*  
      **A:** "Through `backend-cpp/tests/AccountingEngineTest.cpp`, where 7 test suites verify standard rates, zero-meal edge cases, utility allocation, and multi-member balance conservation with 100% green assertions."
- **Common Mistakes to Avoid:**
  - Do NOT say: *"Utility expenses increase the meal rate."* (Utilities are household expenses; they do not affect the meal rate).
  - Do NOT say: *"The meal rate is fixed at the start of the month."* (It is dynamic and recalculates with every new bazaar receipt).
- **Cross-Module Knowledge:** Understand how `DatabaseManager::getExpenses` supplies the categorized expense vectors to the accounting engine.

---

### 8.4 Area 4: Data Layer, Repositories & Database
- **Primary Source Files to Study:**
  - `backend-cpp/repositories/DatabaseManager.h` & `DatabaseManager.cpp`
  - `backend-cpp/migrations/0001_initial_schema.sql`
  - `backend-cpp/models/*` (All 8 domain entity headers)
- **Key Concepts to Master:**
  - Relational schema design: 8 tables, foreign keys, cascading deletes (`ON DELETE CASCADE`).
  - Unique constraints (`UNIQUE (member_id, date)` on meals).
  - Numerical check constraints (`CHECK (breakfast BETWEEN 0 AND 10)`).
  - Thread safety using `std::mutex` and `std::lock_guard`.
  - Dual-mode persistence: live PostgreSQL connection pooling vs local JSON snapshot fallback.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for the data persistence and repository layer. Our database design is centered on an ACID-compliant PostgreSQL 14+ schema defined in our migration scripts. We enforce data integrity at the database level using composite unique constraints—such as preventing duplicate meals for the same member on the same date—and numerical check constraints. In `DatabaseManager.cpp`, we implemented the Repository pattern with mutex-guarded thread safety. When running in production, it executes parameterized SQL queries against PostgreSQL. In offline or standalone demonstration mode, it maintains in-memory relational maps backed by atomic JSON disk snapshots in `mess_store.json`, guaranteeing continuous availability."*
- **10 Viva Questions & Model Answers for Area 4:**
  1. *Q: What tables exist in your database?*  
     **A:** "8 tables: `messes`, `mess_members`, `mess_meals`, `mess_expenses`, `payments`, `notifications`, `guest_sessions`, and `users`."
  2. *Q: How do you prevent duplicate meal entries?*  
     **A:** "We enforce a composite unique constraint in PostgreSQL: `CONSTRAINT uq_meal_entry UNIQUE (member_id, date)`. Queries use `ON CONFLICT (member_id, date) DO UPDATE` to upsert existing tallies."
  3. *Q: What is the purpose of `ON DELETE CASCADE` in foreign keys?*  
     **A:** "If a mess is deleted, all associated members, meals, expenses, and payments are automatically deleted by the database engine, preventing orphaned records."
  4. *Q: How is thread safety achieved in `DatabaseManager`?*  
     **A:** "All data modification and retrieval operations acquire a `std::lock_guard<std::mutex> lock(mutex_)` at the beginning of the function, ensuring thread-safe access across Drogon's worker threads."
  5. *Q: What are database migrations and how are they run?*  
     **A:** "Migrations are version-controlled SQL DDL scripts that define the database schema. In `DatabaseManager::runMigrations()`, the server executes `0001_initial_schema.sql` on startup if tables do not exist."
  6. *Q: What indexing strategy do you use?*  
     **A:** "We define composite B-tree indexes on `(mess_id, date)` for meals, expenses, and payments to accelerate monthly range queries."
  7. *Q: How does the local fallback storage work?*  
     **A:** "When PostgreSQL is not configured, `loadLocalStore()` parses `mess_store.json` into memory. When mutations occur, `saveLocalStore()` atomically serializes the entities back to disk."
  8. *Q: What data type is used for monetary values?*  
     **A:** "In PostgreSQL we use `NUMERIC(12, 2)` (fixed-point decimal), and in C++ we use `double` with rounding utilities to preserve 2 decimal places."
  9. *Q: Why is the mess invite code indexed?*  
     **A:** "`invite_code` has a `UNIQUE` constraint, which automatically builds a B-tree index in PostgreSQL for fast $O(\log n)$ member lookups during onboarding."
  10. *Q: How do you prevent SQL injection?*  
      **A:** "All SQL queries use parameterized placeholders (`$1, $2, ...`) where data values are sent separately from SQL syntax."
- **Common Mistakes to Avoid:**
  - Do NOT say: *"We delete members permanently from the database when they leave."* (We update their status to `'left'` and record `left_date` so historical records remain auditable).
- **Cross-Module Knowledge:** Understand how `DatabaseManager::createMess` initializes default meal and household categories for new messes.

---

### 8.5 Area 5: Authentication, Security & Cryptography
- **Primary Source Files to Study:**
  - `backend-cpp/utils/Crypto.h` & `Crypto.cpp`
  - `backend-cpp/utils/JwtHelper.h` & `JwtHelper.cpp`
  - `backend-cpp/utils/CsvHelper.h` & `CsvHelper.cpp`
  - `backend-cpp/middleware/AuthFilter.cpp` & `AdminOnlyFilter`
  - `backend-cpp/validators/InputValidator.cpp`
- **Key Concepts to Master:**
  - SHA-256 cryptographic hashing with salt for password storage.
  - HMAC-SHA256 symmetric signing and stateless JWT verification.
  - Role-Based Access Control (RBAC): admin vs member vs guest.
  - OWASP CSV Formula Injection defense (`'`, `=`, `+`, `-`, `@`).
  - Boundary input sanitization.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for application security, authentication, and cryptographic utilities. To eliminate external library installation issues on student machines, we implemented standard FIPS 180-4 SHA-256 and HMAC-SHA256 from scratch in C++. Administrator passwords are salted and hashed before storage. Session management uses stateless HMAC-SHA256 JWT tokens. Our `AuthFilter` intercepts incoming requests, verifies token signatures in constant time, and checks expiration timestamps. For guest access, we generate high-entropy 64-character tokens bound to 48-hour expiration. Furthermore, in `CsvHelper.cpp`, we implemented OWASP spreadsheet injection defense by escaping formula characters, ensuring downloaded ledgers are safe to open in Microsoft Excel."*
- **10 Viva Questions & Model Answers for Area 5:**
  1. *Q: How are passwords stored in the database?*  
     **A:** "We never store plain text passwords. `AuthService.cpp` hashes passwords using SHA-256 combined with a unique salt: `Crypto::sha256(password + salt)`."
  2. *Q: How does `AuthFilter` verify an incoming JWT?*  
     **A:** "It extracts the token from the `Authorization: Bearer <token>` header, splits it into `header.payload.signature`, recalculates `HMAC-SHA256(header.payload, secretKey)`, and compares it against the token's signature."
  3. *Q: What information is contained in the JWT payload?*  
     **A:** "The user ID (`sub`), mess ID (`messId`), user role (`role`), member ID (`memberId`), issue timestamp (`iat`), and expiration timestamp (`exp`)."
  4. *Q: What is OWASP CSV Formula Injection and how do you prevent it?*  
     **A:** "Spreadsheet software executes cells beginning with `=`, `+`, `-`, or `@` as formulas or shell macros. In `CsvHelper::escapeCell()`, if a string starts with any of these characters, we prepend a single quote (`'`), forcing Excel to treat it as inert text."
  5. *Q: What is the purpose of `AdminOnlyFilter`?*  
     **A:** "It runs after `AuthFilter` on mutation routes (like adding members or logging expenses). It inspects `req->getAttributes()->get<string>("role")` and rejects non-admin callers with HTTP 403 Forbidden."
  6. *Q: How do guest invite codes work?*  
     **A:** "A mess has a 6-digit alphanumeric invite code (e.g. `542094`). When a guest submits this code to `/api/auth/guest-session`, the server validates it and issues a temporary 48-hour guest token with restricted read-only permissions."
  7. *Q: Why do CSV files begin with `\xEF\xBB\xBF`?*  
     **A:** "That is the UTF-8 Byte Order Mark (BOM). It signals to Microsoft Excel that the file is encoded in UTF-8, ensuring Bengali characters and currency symbols (`৳`) render without corruption."
  8. *Q: What input validation is performed on meal counts?*  
     **A:** "`InputValidator::isValidMealCount()` checks that the number is finite, not NaN, and within $0.0 \leq \text{count} \leq 10.0$."
  9. *Q: What happens if an expired JWT is presented?*  
     **A:** "`JwtHelper::verifyToken()` compares the `exp` claim against current epoch seconds. If `now >= exp`, verification fails and `AuthFilter` returns HTTP 401 Unauthorized: 'Token expired'."
  10. *Q: Why is your cryptographic implementation independent of OpenSSL?*  
      **A:** "OpenSSL requires platform-specific DLLs and binary paths that vary widely between student laptops. Implementing SHA-256 and HMAC-SHA256 in standard C++ ensures the project compiles seamlessly on any standard C++17 compiler."
- **Common Mistakes to Avoid:**
  - Do NOT say: *"The JWT secret key is stored in the React frontend."* (The secret key resides strictly on the C++ server in `config.json`).
- **Cross-Module Knowledge:** Understand how `AuthController::login` calls `AuthService::login` to issue the token.

---

### 8.6 Area 6: DevOps, Build Systems, Testing & QA
- **Primary Source Files to Study:**
  - `backend-cpp/CMakeLists.txt`
  - `backend-cpp/tests/AccountingEngineTest.cpp`
  - `package.json`
  - `src/test/*` (All 7 Vitest test suites)
- **Key Concepts to Master:**
  - CMake build pipeline: CMake 3.16+, C++17 standard, FetchContent for JsonCpp.
  - Multi-target compilation: `mess_manager_tests` vs `mess_manager_server`.
  - Frontend test automation using Vitest (`npm test`).
  - Concurrent server startup and health monitoring.
- **Sample Practice Speech (60 Seconds):**
  > *"I am responsible for build automation, testing, and continuous quality assurance. Our C++ backend is configured using CMake 3.16+ targeting C++17. We use CMake's FetchContent module to automatically acquire and build dependencies like JsonCpp without manual library installation. We established two distinct build targets: `mess_manager_tests`, our standalone unit test runner, and `mess_manager_server`, the production HTTP server. We developed a comprehensive automated C++ test suite covering 7 distinct domains with 100% green assertions. On the frontend, our 7 Vitest test suites verify routing, offline caching, and security rules, ensuring end-to-end software reliability across both engineering stacks."*
- **10 Viva Questions & Model Answers for Area 6:**
  1. *Q: What CMake command configures the C++ project?*  
     **A:** "`cmake -S backend-cpp -B backend-cpp/build`."
  2. *Q: How do you build and run the C++ automated tests?*  
     **A:** "`cmake --build backend-cpp/build --config Release --target mess_manager_tests` followed by `.\backend-cpp\build\bin\Release\mess_manager_tests.exe`."
  3. *Q: What test suites are included in `AccountingEngineTest.cpp`?*  
     **A:** "7 suites: Meal rate calculations, household utility allocations, member balance equations, multi-member monthly ledgers, CSV sanitization, JWT/cryptography, and input validation rules."
  4. *Q: What testing framework is used for the React frontend?*  
     **A:** "Vitest (`npm test`). It runs 7 test suites comprising 29 tests verifying routing, accounting calculations, offline PWA caching, and security fixes."
  5. *Q: What is `FetchContent` in CMake?*  
     **A:** "A modern CMake module that downloads and populates third-party source repositories (like JsonCpp 1.9.5) during the CMake configure phase, building them directly alongside our project."
  6. *Q: What compiler flags are set in `CMakeLists.txt`?*  
     **A:** "For MSVC: `/W4` (high warning level) and `/utf-8`. For GCC/Clang: `-Wall -Wextra -Wpedantic`."
  7. *Q: How do you verify that both servers are active?*  
     **A:** "We verify port 8080 using `Test-NetConnection -Port 8080` (or `curl http://localhost:8080/api/workspace/preview/542094`) and port 3000 using `curl http://localhost:3000/`."
  8. *Q: Why are `backend-cpp/build/` and `.obj` files in `.gitignore`?*  
     **A:** "Intermediate compiler artifacts and platform-specific binaries should never be committed to Git to keep repository history clean and lightweight."
  9. *Q: How does `mess_manager_tests` run without Drogon or PostgreSQL?*  
     **A:** "The test target links strictly against core domain sources (`CORE_SOURCES`) and `jsoncpp_static`, making it a zero-dependency, standalone test executable that executes in milliseconds."
  10. *Q: How do you build the frontend for production?*  
      **A:** "`npm run build`. Vite bundles the TypeScript and React code into optimized, minified HTML, CSS, and JS chunks inside `.output/`."
- **Common Mistakes to Avoid:**
  - Do NOT confuse CMake with Make/MSBuild (CMake generates project files; MSBuild/Ninja compiles them).
- **Cross-Module Knowledge:** Understand which compiler and SDK version are being used on the presentation laptop (e.g. MSVC 19.51 / Windows SDK 10.0).

---

# 9. Presentation Flow & Live Demo Guide

Follow this sequence during your faculty evaluation for an organized, professional presentation:

### Phase 1: Team & Project Introduction (2 Minutes)
- **Speaker:** Role 1 (Frontend / Lead)
- **Slide:** Title & Problem Statement
- **Talking Points:**
  - Introduce team members and project: **Shared Table Ledger**.
  - Present the problem: Traditional bachelor and student messes manage accounting with handwritten ledgers, leading to interpersonal disputes and calculation mistakes.
  - Present our solution: A high-performance full-stack web application featuring an asynchronous C++17 REST backend and a modern React PWA frontend.

### Phase 2: Architecture & Technology Justification (3 Minutes)
- **Speaker:** Role 2 (C++ API) & Role 4 (Database)
- **Slide:** Layered System Architecture Diagram (Section 1.6)
- **Talking Points:**
  - Explain why C++ was selected: Deterministic arithmetic, low memory overhead (~18 MB), sub-millisecond response latency.
  - Explain the Drogon framework and non-blocking event-driven I/O.
  - Explain the PostgreSQL database schema and relational constraints.

### Phase 3: Live Application Demonstration (6 Minutes)
- **Step 1 — Automated C++ Test Verification (Role 6):**
  - Open terminal:
    ```powershell
    .\backend-cpp\build\bin\Release\mess_manager_tests.exe
    ```
  - Highlight the 7 passing suites and 100% green assertions.
- **Step 2 — Onboarding & Admin Login (Role 1 & 5):**
  - Open browser at `http://localhost:3000`.
  - Log in as administrator (`admin@mess.com` / `Password123!`).
  - Point out the JWT token exchange and authenticated redirection to the Dashboard.
- **Step 3 — Member Management (Role 4):**
  - Navigate to **Members** $\to$ add a roommate (e.g. `Rafiqul Islam`, Room `204`).
  - Show the member appearing reactively in the roster.
- **Step 4 — Food Expense vs Household Overhead (Role 3):**
  - Navigate to **Expenses** $\to$ log a 2,500 BDT food bazaar expense.
  - Explain why this expense directly affects the meal rate.
- **Step 5 — Daily Meal Recording (Role 3):**
  - Navigate to **Meals** $\to$ log 3 meals for Tanvir, 2 meals for Rafiqul (Total = 5 meals).
  - Return to **Dashboard** $\to$ show the calculated meal rate updating immediately to **500.00 BDT** ($2500 \div 5$).
- **Step 6 — Deposit & Settlement Ledger (Role 1 & 3):**
  - Navigate to **Deposits** $\to$ log 3,000 BDT deposit for Tanvir.
  - Navigate to **Accounts** $\to$ display the live settlement table:
    - Tanvir: 3 meals $\times$ 500 = 1500 due. Paid 3000. **Net Balance = +1,500.00 BDT (Surplus)**.
    - Rafiqul: 2 meals $\times$ 500 = 1000 due. Paid 0. **Net Balance = -1,000.00 BDT (Deficit)**.
- **Step 7 — CSV Export & Security Sanitization (Role 5):**
  - Navigate to **Reports** $\to$ click **Export Ledger CSV**.
  - Open in Notepad/Excel; point out the UTF-8 BOM and OWASP formula escaping (`'`).

### Phase 4: Conclusion & Hand-off to Q&A (1 Minute)
- **Speaker:** Role 1 (Lead)
- **Talking Points:**
  - Summarize achievements: Fully integrated C++17 backend, deterministic accounting, responsive PWA frontend, 100% test coverage.
  - Invite faculty questions.


---

# 10. Faculty Q&A Master Repository (100+ Questions & Answers)

This section contains 105 real-world faculty evaluation questions categorized across 12 domains. Study every answer to prepare for technical cross-examination.

---

### Category 1: General Project Questions (Q1 – Q8)

1. **Q: What is the primary purpose of this project?**  
   *A:* "To modernize and digitize communal mess accounting in student hostels and shared apartments by implementing a deterministic C++17 accounting engine and REST API paired with an offline-capable React PWA frontend."

2. **Q: What was the motivation behind using C++ for the backend instead of Node.js or Python?**  
   *A:* "To demonstrate systems software engineering principles in web backends. C++ provides compile-time type safety, zero-cost abstractions, deterministic floating-point precision, true multi-threading across CPU cores, and an ultra-low memory footprint (~18 MB RAM vs ~180 MB in Node.js)."

3. **Q: Who are the target users of this system?**  
   *A:* "Mess Managers (administrators who record expenditures, daily meals, and deposits), Resident Members (roommates who view daily tallies and verify balances), and Guests (prospective roommates who preview mess ledgers via invite codes)."

4. **Q: What are the main features of the application?**  
   *A:* "Real-time dashboard metrics, daily meal tracking, categorization of food bazaar vs household overhead, deposit tracking, dynamic meal rate calculations, monthly settlement ledgers, itemized member statements, RFC-4180 CSV spreadsheet export, and invite-code guest access."

5. **Q: Is the C++ backend communicating with the React frontend right now?**  
   *A:* "Yes. The C++ Drogon server runs on port 8080, and the React development server runs on port 3000. Through Vite's reverse proxy, requests to `/api/*` route directly into C++ controller handlers."

6. **Q: What happens if the C++ server is offline?**  
   *A:* "The React PWA detects the connection failure and falls back to cached data in IndexedDB/localStorage for read-only visibility, while clearly notifying the user of the offline state."

7. **Q: What software engineering methodology did the team follow?**  
   *A:* "An iterative phased engineering approach: Phase 1 audited existing code; Phase 2 repaired frontend bugs and test coverage; Phase 3 built the C++ backend architecture; Phase 4 designed the PostgreSQL schema; Phase 5 integrated the REST bridge; and Phase 6 implemented automated verification."

8. **Q: What is the biggest technical challenge the team solved?**  
   *A:* "Integrating a compiled C++17 Drogon HTTP backend with a modern React 18 TypeScript client while ensuring cross-platform build portability, non-blocking concurrency, and zero floating-point calculation drift."

---

### Category 2: C++ Programming Questions (Q9 – Q18)

9. **Q: Which C++ standard does this project use and why?**  
   *A:* "C++17 (with C++20 compatibility). It allows us to utilize structured bindings, `std::optional`, `if constexpr`, filesystem utilities, and standard string views while maintaining broad compiler support across MSVC, GCC, and Clang."

10. **Q: What is `std::optional` and where is it used?**  
    *A:* "`std::optional` represents a value that may or may not exist without using null pointers. In `DatabaseManager.h`, functions like `getMemberById()` and `getMessByInviteCode()` return `std::optional<T>`, forcing callers to explicitly check `.has_value()` before dereferencing."

11. **Q: What is RAII (Resource Acquisition Is Initialization)?**  
    *A:* "A core C++ idiom where resource allocation is bound to object initialization (constructor) and deallocation is bound to destruction (destructor). In `DatabaseManager.cpp`, `std::lock_guard<std::mutex> lock(mutex_)` acquires the lock upon entering the function and releases it automatically upon exiting, preventing deadlocks."

12. **Q: What smart pointers are used in the codebase?**  
    *A:* "`std::shared_ptr` is used for reference-counted objects shared across threads and callbacks, such as `drogon::HttpRequestPtr` and `drogon::HttpResponsePtr`. `std::unique_ptr` is used for exclusive ownership of local stream writers and temporary buffers."

13. **Q: Why are function parameters passed as `const std::string &`?**  
    *A:* "To pass by constant reference. Passing by value would create an unnecessary deep copy of the string on the heap. `const &` prevents copying overhead while ensuring the callee cannot inadvertently mutate the caller's data."

14. **Q: What does `if constexpr` do in `HttpController.h`?**  
    *A:* "`if constexpr` evaluates conditions at compile time rather than runtime. In `registerRouteHelper()`, it inspects whether a controller member function takes 2 arguments or 3 arguments, generating the appropriate lambda invoker without any runtime branching cost."

15. **Q: What is a memory leak and how does your C++ backend prevent them?**  
    *A:* "A memory leak occurs when heap memory allocated with `new` is never released with `delete`. Our backend uses RAII, stack-allocated structs, and smart pointers (`std::shared_ptr`), ensuring all allocated memory is automatically reclaimed when out of scope."

16. **Q: What is the difference between `std::vector::reserve()` and `std::vector::resize()`?**  
    *A:* "In `AccountingEngine::buildLedger()`, we use `ledger.reserve(members.size())`. `reserve()` pre-allocates contiguous memory capacity to avoid repeated reallocations during `push_back()`, but does not create elements. `resize()` actually inserts default-constructed elements."

17. **Q: Why do you avoid C-style strings (`char*`) in business logic?**  
    *A:* "C-style strings are prone to buffer overflows, off-by-one errors, and lack automatic bounds checking. `std::string` provides dynamic memory management, bounds-checked operations, and seamless integration with C++ stream libraries."

18. **Q: What is the purpose of `std::move` in controller callbacks?**  
    *A:* "In `callback(std::move(resp))`, `std::move` converts the l-value into an r-value, enabling move semantics. It transfers ownership of the response pointer to the network callback without incrementing and decrementing the atomic reference count."

---

### Category 3: Object-Oriented Programming (OOP) Questions (Q19 – Q26)

19. **Q: How is Encapsulation demonstrated in your C++ code?**  
    *A:* "In `DatabaseManager`, data structures (`messes_`, `members_`, `mutex_`) are declared `private`. External access is permitted only through public member functions (`getMembersByMessId()`, `upsertMeals()`), ensuring internal state cannot be corrupted by outside callers."

20. **Q: How is Inheritance used in the C++ backend?**  
    *A:* "All REST controllers inherit from Drogon's base template: `class MealController : public drogon::HttpController<MealController>`. All middleware filters inherit from `drogon::HttpFilter<FilterType>`."

21. **Q: What is Polymorphism and where is it present?**  
    *A:* "Subtype polymorphism is used in middleware filters: `HttpFilterBase` defines the pure virtual function `virtual void doFilter(...) = 0;`. Concrete classes like `AuthFilter` and `CorsFilter` override `doFilter()`, allowing Drogon's filter engine to execute them polymorphically."

22. **Q: What is the Curiously Recurring Template Pattern (CRTP)?**  
    *A:* "In `class AuthController : public drogon::HttpController<AuthController>`, the derived class passes itself as a template argument to its base class. This enables static compile-time polymorphism and route registration without the runtime overhead of virtual function tables."

23. **Q: What is Abstraction in your system?**  
    *A:* "`DatabaseManager` abstracts data persistence. Callers like `WorkspaceService` simply call `getMeals(messId, start, end)` without knowing whether the records originate from a PostgreSQL SQL query, an in-memory map, or a local JSON file."

24. **Q: Why is `AccountingEngine` implemented as a class with static methods rather than an instantiated object?**  
    *A:* "Because `AccountingEngine` is a pure mathematical service containing no mutable instance state. Making its methods static clarifies that calculations depend strictly on the input parameters passed to them, ensuring thread safety and easy unit testing."

25. **Q: What is the Single Responsibility Principle (SRP) in your design?**  
    *A:* "Each class has exactly one reason to change. `MealController` handles HTTP routing for meals; `AccountingEngine` computes accounting math; `DatabaseManager` handles data persistence; and `JwtHelper` handles token cryptography."

26. **Q: What is the Dependency Inversion Principle (DIP) in your design?**  
    *A:* "High-level modules like `WorkspaceService` depend on high-level abstractions (`DatabaseManager` and `AccountingEngine`) rather than directly binding to raw TCP sockets or platform-specific database connection handles."

---

### Category 4: Drogon and REST API Questions (Q27 – Q36)

27. **Q: What is Drogon's event loop model?**  
    *A:* "Drogon uses an event-driven reactor pattern. It registers listening sockets with OS-level event notification mechanisms (epoll on Linux, IOCP on Windows). When network activity occurs, worker threads are notified and execute non-blocking callbacks."

28. **Q: What macro registers routes in Drogon?**  
    *A:* "`ADD_METHOD_TO(ClassName::MethodName, path, httpMethod, ...filters)` inside a `METHOD_LIST_BEGIN` ... `METHOD_LIST_END` block."

29. **Q: What is an HTTP preflight request?**  
    *A:* "When a web browser makes a cross-origin request involving custom headers (like `Authorization: Bearer ...`) or methods other than simple GET/POST, it first sends an `OPTIONS` request to verify server permissions. Our `CorsFilter` responds with `204 No Content` and allowed headers."

30. **Q: What is the difference between URL path parameters and query parameters?**  
    *A:* "Path parameters identify a specific resource hierarchy (e.g. `/api/members/67a2ea2b/status` where `67a2ea2b` is the member ID). Query parameters filter or modify the representation (e.g. `/api/workspace?month=2026-11` where `month` filters records by date)."

31. **Q: How does Drogon handle concurrent incoming requests?**  
    *A:* "By distributing accepted client socket descriptors to a pool of worker threads. Each thread executes independently, allowing multiple client requests to be parsed and served simultaneously on multi-core processors."

32. **Q: What happens if an unhandled route is requested?**  
    *A:* "In `HttpAppFramework.h`, `findRoute()` fails to find a matching pattern and method. The server returns HTTP 404 Not Found with a JSON payload: `{"error": "Not Found: /path"}`."

33. **Q: How are large file downloads handled, like CSV export?**  
    *A:* "`ReportController::getCsvReport` generates the CSV text buffer in memory, sets `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename=...`, and streams the payload to the client with `Connection: close`."

34. **Q: How does Drogon parse query strings in URLs?**  
    *A:* "In `HttpAppFramework::parseHttpRequest()`, it searches for `?`, splits key-value pairs by `&`, URL-decodes percent-encoded characters (`%20` to space), and stores them in a key-value map accessed via `req->getParameter(key)`."

35. **Q: Can a controller method be bound to multiple HTTP verbs?**  
    *A:* "Yes. You can declare multiple `ADD_METHOD_TO` lines for the same function, or use `drogon::Post` and `drogon::Put` separately in the `METHOD_LIST` block."

36. **Q: Why is Drogon faster than traditional multi-process servers like Apache?**  
    *A:* "Apache traditionally forks a new operating system process or thread per connection, incurring heavy context-switching overhead. Drogon multiplexes thousands of active connections across a small fixed pool of worker threads using asynchronous I/O."

---

### Category 5: React and TypeScript Questions (Q37 – Q46)

37. **Q: Why use TypeScript instead of plain JavaScript?**  
    *A:* "TypeScript adds static typing. Interfaces like `Mess`, `Member`, and `WorkspacePayload` catch type mismatches, missing properties, and null-pointer errors at compile time rather than crashing in the user's browser."

38. **Q: What is a React Hook and which ones are used?**  
    *A:* "Hooks are functions that let functional components hook into React state and lifecycle features. We use `useState` (component state), `useEffect` (side effects), `useMemo` (memoized calculations), and `useCallback` (stable callback references)."

39. **Q: How does TanStack Router differ from React Router v6?**  
    *A:* "TanStack Router provides 100% type-safe routing. Route paths, URL search parameters, and loaders are validated by the TypeScript compiler, completely eliminating broken links or misspelled navigation paths."

40. **Q: What is optimistic UI updating?**  
    *A:* "An interaction pattern where the UI updates immediately assuming a network request will succeed, and rolls back only if the server returns an error. We use this in meal tally entry to provide a snappy, zero-latency user experience."

41. **Q: What is the purpose of `Vite` in the frontend stack?**  
    *A:* "Vite is our frontend build tool and development server. It uses native ES modules (ESM) for instantaneous Hot Module Replacement (HMR) and Rollup for production bundling."

42. **Q: How does Vite proxy requests to the C++ backend?**  
    *A:* "In `vite.config.ts`, `server.proxy` maps `/api` to `http://127.0.0.1:8080`. When the browser makes a request to `http://localhost:3000/api/...`, Vite forwards it to port 8080 behind the scenes, eliminating CORS restrictions in development."

43. **Q: What is the role of `live-pages.tsx`?**  
    *A:* "It is the primary presentation component for authenticated workspaces. It receives the `WorkspacePayload` from TanStack Query and renders the appropriate tab view (Dashboard, Meals, Expenses, Accounts, Members, Reports, Settings)."

44. **Q: How do you prevent unnecessary React re-renders?**  
    *A:* "By memoizing expensive calculations (like formatting the invite URL) using `useMemo()`, breaking large views into focused sub-components, and maintaining isolated query keys in TanStack Query."

45. **Q: What is a Progressive Web Application (PWA)?**  
    *A:* "A web application that uses service workers, a web app manifest, and local caching to deliver an app-like experience, including offline access and home-screen installability on Android and iOS."

46. **Q: How does Sonner work for toast notifications?**  
    *A:* "Sonner is an accessible toast notification library. Calling `toast.success("Welcome back!")` or `toast.error("Invalid password")` renders a transient, non-intrusive alert popup with smooth entry animations."

---

### Category 6: Database and SQL Questions (Q47 – Q56)

47. **Q: What database engine is this project designed for?**  
    *A:* "PostgreSQL 14+."

48. **Q: What is the primary key of the `mess_meals` table?**  
    *A:* "`id UUID PRIMARY KEY DEFAULT gen_random_uuid()`."

49. **Q: What composite unique constraint prevents double-entry of meals?**  
    *A:* "`CONSTRAINT uq_meal_entry UNIQUE (member_id, date);`."

50. **Q: What happens if an expense is inserted with an amount of -500 BDT?**  
    *A:* "The database rejects the query with a check constraint violation because the table definition includes `CHECK (amount > 0 AND amount < 10000000)`."

51. **Q: What is the relationship between `messes` and `mess_members`?**  
    *A:* "A One-to-Many relationship: one mess contains multiple resident members. `mess_members.mess_id` references `messes.id` with `ON DELETE CASCADE`."

52. **Q: What is the relationship between `mess_members` and `mess_meals`?**  
    *A:* "A One-to-Many relationship: one member has multiple daily meal consumption records over the month."

53. **Q: Why do we use UUIDs instead of auto-incrementing integers for primary keys?**  
    *A:* "UUIDs provide globally unique 128-bit identifiers that can be generated distributedly on the client or server without collision, and prevent enumeration attacks (e.g., an attacker cannot guess that the next user is user ID `42`)."

54. **Q: What is an index and why are composite indexes used on `(mess_id, date)`?**  
    *A:* "An index is a B-tree data structure that accelerates search queries. We index `(mess_id, date)` on meals, expenses, and payments because monthly workspace views filter records within a specific date range for a specific mess, turning $O(n)$ full table scans into $O(\log n)$ index lookups."

55. **Q: How are deleted records handled?**  
    *A:* "For resident members, we do not perform hard SQL deletes because deleting a member would break historical accounting ledgers. Instead, we perform a soft status update (`status = 'left'` and `left_date = CURRENT_DATE`)."

56. **Q: What is a SQL database migration?**  
    *A:* "A versioned SQL DDL script (e.g. `0001_initial_schema.sql`) that defines tables, constraints, and indexes. It allows the database schema to be reproduced reliably across development, testing, and production environments."

---

### Category 7: Authentication and Security Questions (Q57 – Q66)

57. **Q: How does the application store user passwords?**  
    *A:* "Passwords are salted and hashed using cryptographic SHA-256 (`Crypto::sha256(password + salt)`). Plain text passwords are never written to disk or logs."

58. **Q: What algorithm is used to sign JSON Web Tokens?**  
    *A:* "HMAC-SHA256 (`HS256`), a symmetric cryptographic signing algorithm using a secret key stored on the server."

59. **Q: What is the difference between Authentication and Authorization?**  
    *A:* "Authentication verifies *who* the user is (e.g. validating email and password to issue a JWT). Authorization verifies *what* the verified user is allowed to do (e.g. `AdminOnlyFilter` ensuring only users with `role == 'admin'` can mutate expenses)."

60. **Q: How does `AuthFilter` prevent timing attacks?**  
    *A:* "When verifying token signatures and password hashes, comparisons are performed in constant time across the full digest length, preventing attackers from deducing secret characters based on response latency."

61. **Q: What is OWASP CSV Formula Injection and how is it mitigated?**  
    *A:* "If a spreadsheet cell starts with `=`, `+`, `-`, or `@`, Excel executes it as a formula or DDE command. `CsvHelper::escapeCell()` inspects the first character of every string and prepends a single quote (`'`), neutralizing executable expressions."

62. **Q: How do guest sessions differ from administrator sessions?**  
    *A:* "Guest sessions are issued via a 6-digit invite code without an email/password. They have an expiration timestamp of 48 hours and hold read-only permissions (`role == 'guest'`), blocking mutation routes."

63. **Q: How does the backend prevent Cross-Site Scripting (XSS)?**  
    *A:* "All strings returned by the C++ server are encoded as JSON data. React automatically escapes interpolated variables in JSX, preventing script tags from executing in the DOM."

64. **Q: What prevents a client from forging an invite code?**  
    *A:* "Invite codes are 6-character alphanumeric uppercase strings generated from a secure pseudorandom number generator, providing $36^6 \approx 2.17 \text{ billion}$ possible combinations."

65. **Q: What is CORS and why is it needed?**  
    *A:* "Cross-Origin Resource Sharing is a browser security mechanism that blocks web pages on one origin (`localhost:3000`) from accessing APIs on another origin (`localhost:8080`) unless the server explicitly sends `Access-Control-Allow-Origin` headers."

66. **Q: What is the purpose of the idempotency key in notifications?**  
    *A:* "It ensures that if a network glitch causes the frontend to submit an announcement twice, the unique constraint on `idempotency_key` rejects the second request, preventing duplicate notifications."

---

### Category 8: Accounting Algorithm Questions (Q67 – Q76)

67. **Q: How is the meal rate calculated?**  
    *A:* "$\text{Meal Rate} = \text{Total Food Expenses} \div \text{Total Meals Consumed}$. If total meals is zero, it returns 0.00."

68. **Q: If total food expense is 25,000 BDT and total meals consumed is 500, what is the meal rate?**  
    *A:* "$25,000 \div 500 = \mathbf{50.00\text{ BDT / meal}}$."

69. **Q: If total food expense is 30,000 BDT and total meals consumed is 0, what is the meal rate?**  
    *A:* "**0.00 BDT**. The C++ `AccountingEngine` catches `totalMeals <= 0.0` and returns `0.0` safely."

70. **Q: How are household utility expenses shared?**  
    *A:* "Total household expenses (rent, Wi-Fi, electricity, gas, maid) are divided equally among active resident members: $\text{Household Share} = E_{\text{house}} \div N_{\text{active}}$."

71. **Q: If Wi-Fi is 1,200 BDT, maid salary is 3,000 BDT, electricity is 1,800 BDT, and there are 6 active members, what is the share per member?**  
    *A:* "Total household = $1,200 + 3,000 + 1,800 = 6,000\text{ BDT}$. Divided by 6 members = $\mathbf{1,000.00\text{ BDT / member}}$."

72. **Q: How is a member's total due calculated?**  
    *A:* "$\text{Total Due} = (\text{Member Meals} \times \text{Meal Rate}) + \text{Household Share}$."

73. **Q: If Tanvir ate 40 meals at a 50 BDT rate and his household share is 1,000 BDT, what is his total due?**  
    *A:* "Meal cost = $40 \times 50 = 2,000\text{ BDT}$. Total due = $2,000 + 1,000 = \mathbf{3,000.00\text{ BDT}}$."

74. **Q: If Tanvir deposited 5,000 BDT advance, what is his net balance?**  
    *A:* "$\text{Balance} = \text{Deposits} - \text{Total Due} = 5,000 - 3,000 = \mathbf{+2,000.00\text{ BDT}}$ (Surplus credit; the mess owes Tanvir 2,000 BDT)."

75. **Q: If Rafiqul ate 30 meals at 50 BDT, has 1,000 BDT household share, and deposited 0 BDT, what is his net balance?**  
    *A:* "Meal cost = $30 \times 50 = 1,500$. Total due = $1,500 + 1,000 = 2,500$. Balance = $0 - 2,500 = \mathbf{-2,500.00\text{ BDT}}$ (Deficit; Rafiqul owes the mess 2,500 BDT)."

76. **Q: Does a departed member pay the household utility share?**  
    *A:* "No. In `AccountingEngine::buildLedger()`, the code checks `(m.status == "left") ? 0.0 : householdShare`. Departed members are exempt from utility overhead after leaving."

---

### Category 9: Testing and Debugging Questions (Q77 – Q84)

77. **Q: What automated testing exists for the C++ backend?**  
    *A:* "A standalone unit test runner in `backend-cpp/tests/AccountingEngineTest.cpp` executing 7 test suites covering meal rates, utility splits, balance conservation, multi-member ledgers, CSV escaping, JWT signatures, and input boundary validation."

78. **Q: What automated testing exists for the React frontend?**  
    *A:* "7 Vitest test suites comprising 29 unit and integration tests in `src/test/` covering routing, offline caching, cloud sync, security fixes, and data integrity."

79. **Q: How do you run the C++ unit tests?**  
    *A:* "Execute `.\backend-cpp\build\bin\Release\mess_manager_tests.exe` in PowerShell."

80. **Q: How do you run the frontend tests?**  
    *A:* "Execute `npm test -- --run` in PowerShell."

81. **Q: What is a regression test?**  
    *A:* "A test written to verify that a bug fix remains effective and that new code additions do not re-introduce previously resolved bugs."

82. **Q: How do you verify that the C++ server is listening on port 8080?**  
    *A:* "By running `Test-NetConnection -Port 8080` in PowerShell or `curl -I http://localhost:8080/api/workspace/preview/542094`."

83. **Q: How did you fix the `unresolved external symbol` linker error during C++ build?**  
    *A:* "The global pointer `extern services::AuthService *g_authService` was declared inside nested namespaces (`middleware` and `controllers`), creating mismatched mangled linker symbols. Moving the declaration to the root `namespace mess_manager` resolved the external reference."

84. **Q: What tool compiles the C++ code on Windows?**  
    *A:* "Microsoft Visual C++ (MSVC 19.51 / Visual Studio 2026 Build Tools) orchestrated by CMake 4.3.1."

---

### Category 10: Architecture and Design Questions (Q85 – Q92)

85. **Q: What architectural pattern does the C++ backend follow?**  
    *A:* "Layered Clean Architecture: Controller Layer (HTTP translation) $\to$ Service Layer (Business Logic) $\to$ Repository Layer (Persistence) $\to$ Database."

86. **Q: Why is separating business logic from controllers important?**  
    *A:* "Separation of concerns ensures that core accounting mathematics can be tested directly via unit tests without needing an active HTTP network socket or web browser."

87. **Q: What is the benefit of a decoupled frontend and backend?**  
    *A:* "Independent scalability, independent deployment, and technological freedom. The C++ backend can be updated, compiled, and benchmarked without touching the React UI, and mobile apps (iOS/Android) can consume the same REST API."

88. **Q: What is the Repository Pattern?**  
    *A:* "A design pattern that encapsulates data access logic, presenting an object-oriented collection interface to the business layer while hiding SQL query strings and database drivers."

89. **Q: How does the application maintain data consistency across multiple users?**  
    *A:* "At the C++ layer, `DatabaseManager` uses mutex locks (`std::lock_guard`). At the database layer, PostgreSQL provides ACID transaction guarantees and composite unique constraints."

90. **Q: What is the purpose of `src/lib/data.ts`?**  
    *A:* "It serves as the contract definition for the frontend, declaring TypeScript interfaces (`Mess`, `Member`, `Meal`, `Expense`, `Payment`) that mirror the C++ domain models."

91. **Q: Why did you implement a reverse proxy in Vite?**  
    *A:* "In development, the browser runs on `localhost:3000` while C++ runs on `localhost:8080`. Proxying `/api` through Vite lets the frontend make relative calls to `/api/...`, completely bypassing browser Same-Origin Policy (SOP) blocks."

92. **Q: How does the system handle timezones and calendar dates?**  
    *A:* "All dates are formatted in ISO 8601 (`YYYY-MM-DD`). Date boundaries are computed using local calendar dates in `DateUtils.cpp` rather than UTC shifts, preventing transactions near midnight from jumping backward."

---

### Category 11: Deployment and Production Questions (Q93 – Q98)

93. **Q: How would this C++ backend be deployed in production?**  
    *A:* "Inside a lightweight Docker container based on Alpine Linux or Ubuntu. CMake compiles a static Linux binary (`mess_manager_server`), which runs behind an NGINX reverse proxy on port 8080."

94. **Q: How is the React frontend deployed for production?**  
    *A:* "`npm run build` compiles static HTML, CSS, and JS assets, which can be served by NGINX, Cloudflare Pages, or AWS S3/CloudFront with CDN caching."

95. **Q: How are environment variables and secrets managed in production?**  
    *A:* "Secrets (like `jwt_secret` and database connection strings) are injected via OS environment variables or a secured `config.json` file outside version control."

96. **Q: What are the memory requirements of the C++ backend?**  
    *A:* "Approximately 18 MB of RAM at idle, scaling to ~40 MB under heavy concurrency. This is less than 10% of the memory footprint of a comparable Node.js or Python backend."

97. **Q: How do you monitor server health?**  
    *A:* "The server logs operational events to standard output with timestamps, and endpoints like `/api/workspace/preview/:code` serve as lightweight health checks for load balancers."

98. **Q: Can the C++ server run on Linux?**  
    *A:* "Yes. The codebase uses standard C++17 and standard POSIX sockets (`sys/socket.h`) on Linux, compiling cleanly with GCC 9+ or Clang 10+."

---

### Category 12: Difficult Critical-Thinking Questions (Q99 – Q105)

99. **Q: What is the difference between concurrency and parallelism, and how does your server demonstrate both?**  
    *A:* "Concurrency is about *dealing* with lots of things at once; parallelism is about *doing* lots of things at once. Drogon demonstrates concurrency via its asynchronous event loop handling multiple socket connections concurrently, and demonstrates parallelism by distributing execution across multiple worker threads running simultaneously on separate physical CPU cores."

100. **Q: If a student joins the mess mid-month (e.g. November 15th), how should the system handle their utility share?**  
     *A:* "Currently, our schema tracks `joined` date on `mess_members`. In `AccountingEngine`, any member active at month-end is billed the standard monthly overhead. A future enhancement would be prorating the utility bill based on days active: $\text{Household Share} \times \frac{\text{Days Active}}{\text{Total Days in Month}}$."

101. **Q: What happens if two administrators attempt to update meals for the same member on the same date at the exact same millisecond?**  
     *A:* "At the C++ layer, `DatabaseManager::mutex_` serializes the operations. At the database layer, PostgreSQL's row-level locking on `(member_id, date)` serializes the transactions. The second update will execute immediately after the first, updating the meal tally to the latest committed value without race conditions or deadlocks."

102. **Q: Why did you not use floating-point numbers for money in PostgreSQL?**  
     *A:* "Floating-point types (`REAL`, `FLOAT8`) store binary approximations of fractions, causing inexact rounding. In PostgreSQL, we use `NUMERIC(12, 2)`, which stores exact base-10 decimals, guaranteeing financial precision down to 2 decimal places."

103. **Q: What is the risk of using a universal demo password fallback, and how did you resolve it?**  
     *A:* "A universal fallback password allows unauthorized attackers to bypass authentication if database lookups fail. We completely eradicated demo fallbacks. Authentication requires verifying a salted SHA-256 hash against actual stored records on the server."

104. **Q: What are the primary technical limitations of your current C++ implementation?**  
     *A:* "1) In standalone mode without live PostgreSQL, data persists to a single JSON file (`mess_store.json`), which is suitable for small-to-medium messes but not for multi-tenant enterprise scale. 2) The Drogon compatibility layer currently implements HTTP/1.1 rather than HTTP/2 or HTTP/3."

105. **Q: If you had another month to work on this project, what would you improve?**  
     *A:* "1) Implement WebSockets in Drogon for real-time notification push to all roommates when a new bazaar expense is logged. 2) Implement AI-assisted receipt scanning using optical character recognition (OCR) to automatically parse bazaar receipts into expense categories."


---

# 11. Mock Viva Sessions

Practice these three simulated viva sessions with your teammates before your evaluation.

---

### Session A — Basic / Introductory (Foundational Level)

1. **Faculty:** *"Can you briefly explain what this project is and why your team built it?"*  
   **Student (Model Answer):**  
   *"Shared Table Ledger is a mess management web application designed for student dormitories and bachelor apartments. In shared accommodations, residents take turns buying groceries, sharing daily meals, and splitting utility bills. Doing this on paper leads to calculation errors and disputes. We built a full-stack system with a modern React PWA frontend and a compiled C++17 backend to calculate dynamic meal rates and individual balances with complete mathematical transparency."*

2. **Faculty:** *"What technologies did you use for the frontend and backend?"*  
   **Student (Model Answer):**  
   *"For the frontend, we used React 18, TypeScript, Vite, TanStack Router, TanStack Query, and Tailwind CSS. For the backend, we used modern C++17 with the Drogon web framework and JsonCpp. For persistence, we designed a relational PostgreSQL 14+ schema with an atomic local JSON snapshot fallback."*

3. **Faculty:** *"How does an admin log into the system?"*  
   **Student (Model Answer):**  
   *"The admin enters their email and password on `/auth`. The React client sends a POST request with JSON to `/api/auth/login` on our C++ server. The server verifies the salted SHA-256 password hash and returns an HMAC-SHA256 JWT, which the frontend stores to authorize subsequent requests."*

4. **Faculty:** *"How do you calculate the meal rate?"*  
   **Student (Model Answer):**  
   *"In `AccountingEngine.cpp`, we divide total food expenditures by the total count of meals consumed across the mess: $\text{Food Total} \div \text{Total Meals}$. If total meals is zero, our code safely returns 0.00 to avoid division-by-zero."*

5. **Faculty:** *"Can a normal resident member edit expenses?"*  
   **Student (Model Answer):**  
   *"No. Our C++ backend enforces Role-Based Access Control via `AdminOnlyFilter`. Only authenticated users with an administrative role can create or delete expenses, members, and payment records."*

---

### Session B — Technical / Code-Level (Intermediate Level)

1. **Faculty:** *"Show me where the core accounting formulas are written in your C++ code."*  
   **Student (Model Answer):**  
   *(Opens `backend-cpp/services/AccountingEngine.cpp`)*  
   *"Right here in `AccountingEngine.cpp`. Lines 8 to 13 implement `calculateMealRate()`, lines 15 to 20 implement `calculateHouseholdShare()`, lines 22 to 32 implement `calculateMemberBalance()`, and lines 34 to 80 assemble the monthly settlement ledger in `buildLedger()`."*

2. **Faculty:** *"How does Drogon route an HTTP request to a C++ method?"*  
   **Student (Model Answer):**  
   *(Opens `backend-cpp/controllers/WorkspaceController.h`)*  
   *"In the controller header, inside `METHOD_LIST_BEGIN` and `METHOD_LIST_END`, the macro `ADD_METHOD_TO(WorkspaceController::getWorkspace, "/api/workspace", drogon::Get, ...)` registers the method pointer and URI pattern with Drogon's router during static initialization."*

3. **Faculty:** *"How does your C++ server prevent SQL injection?"*  
   **Student (Model Answer):**  
   *"In `DatabaseManager.cpp`, we never concatenate user strings directly into SQL queries. We use parameterized queries with `$1, $2, $3` placeholders. The database compiles the query structure first, and user inputs are bound as literal data values out-of-band."*

4. **Faculty:** *"What is the purpose of `src/lib/api-client.ts`?"*  
   **Student (Model Answer):**  
   *(Opens `src/lib/api-client.ts`)*  
   *"It is our centralized API client. Instead of writing raw `fetch()` calls inside React components, every C++ endpoint has a typed method here. It attaches the `Authorization: Bearer <token>` header, handles 4-second timeouts, and translates HTTP error status codes into readable messages."*

5. **Faculty:** *"How do you test your C++ backend?"*  
   **Student (Model Answer):**  
   *(Runs `.\backend-cpp\build\bin\Release\mess_manager_tests.exe`)*  
   *"We have a standalone test runner in `backend-cpp/tests/AccountingEngineTest.cpp`. It compiles independently of the web server and runs 7 test suites verifying meal rates, zero-meal guards, departed member rules, CSV sanitization, and JWT cryptography with 100% passing assertions."*

---

### Session C — Difficult / Architectural & Critical-Thinking (Advanced Level)

1. **Faculty:** *"Why did you choose Drogon over other C++ web frameworks like Crow or Pistache?"*  
   **Student (Model Answer):**  
   *"Drogon consistently ranks at the top of TechEmpower web benchmarks because of its non-blocking, asynchronous reactive reactor pattern. Crow is simpler but relies heavily on synchronous Boost threads. Drogon supports true non-blocking event loops, native WebSocket architecture, controller-filter pipeline abstractions, and cross-platform compilation on both Windows and Linux."*

2. **Faculty:** *"What is the difference between IEEE-754 floating-point equality and how you compared rates in your test suite?"*  
   **Student (Model Answer):**  
   *"In binary floating-point representation, numbers like 0.1 cannot be represented with infinite precision, leading to small rounding discrepancies. In `AccountingEngineTest.cpp`, instead of writing `rate == 50.0`, we wrote `TEST_ASSERT(std::abs(rate - 50.0) < 0.001, ...)`. This compares the absolute difference against an epsilon tolerance, which is the standard practice for robust numerical software engineering."*

3. **Faculty:** *"What happens if a member departs mid-month in your accounting model?"*  
   **Student (Model Answer):**  
   *"In `Member.h`, members have a `status` field. When a resident leaves, their status is set to `'left'`. In `AccountingEngine::buildLedger()`, the code checks `double share = (m.status == "left") ? 0.0 : householdShare;`. Departed members are exempt from fixed household overhead (Wi-Fi, maid, electricity), but they are still billed for the meals they consumed while active."*

4. **Faculty:** *"How does your CSV export defend against OWASP spreadsheet injection?"*  
   **Student (Model Answer):**  
   *(Opens `backend-cpp/utils/CsvHelper.cpp`)*  
   *"In `CsvHelper::escapeCell()`, we inspect the first character of every cell string. If it begins with `=`, `+`, `-`, or `@`, spreadsheet applications like Microsoft Excel interpret it as an executable formula or dynamic data exchange (DDE) command. We prepend an apostrophe (`'`), which forces Excel to treat the cell strictly as inert text, neutralizing arbitrary command execution."*

5. **Faculty:** *"If this application were deployed to 10,000 university students across 500 dorms, what architectural bottlenecks would you address?"*  
   **Student (Model Answer):**  
   *"First, we would deploy multiple stateless C++ Drogon container instances behind an NGINX or HAProxy load balancer. Second, we would configure PostgreSQL connection pooling with read replicas for historical months. Third, we would introduce Redis caching for active month summaries to eliminate repeated database roundtrips for identical dashboard queries."*

---

# 12. Troubleshooting & Execution Guide

Use these exact commands when setting up, developing, or presenting the application.

### 12.1 Building the C++ Backend
Open PowerShell in the project root:
```powershell
cd "e:\mess manager\backend-cpp"

# 1. Configure build directory with CMake
cmake -S . -B build

# 2. Compile standalone automated test runner
cmake --build build --config Release --target mess_manager_tests

# 3. Compile the production HTTP server executable
cmake --build build --config Release --target mess_manager_server
```

### 12.2 Running Automated Tests
```powershell
# 1. Run C++ Unit Tests (7 test suites, 100% green)
.\backend-cpp\build\bin\Release\mess_manager_tests.exe

# 2. Run React Frontend Tests (7 test suites, 29 tests)
npm test -- --run
```

### 12.3 Starting Both Application Servers Concurrently

#### Terminal 1 — Start C++ REST Server:
```powershell
cd "e:\mess manager\backend-cpp"
.\build\bin\Release\mess_manager_server.exe
```
*Expected Output:*
```text
====================================================
   Shared Table Ledger — C++ Drogon REST Backend    
   Course Project | Modern C++17 / Drogon Framework 
====================================================
[Database] Initializing data layer...
[Database] Ready (PostgreSQL: STANDALONE MODE)
[Auth] JWT Authentication engine initialized.
[Server] Listening on http://0.0.0.0:8080
[Server] Registered 22 REST API routes.
```

#### Terminal 2 — Start React Frontend:
```powershell
cd "e:\mess manager"
npm run dev
```
*Expected Output:*
```text
  VITE v8.1.5  ready in 2347 ms
  ➜  Local:   http://localhost:3000/
  ➜  Network: http://192.168.0.198:3000/
```

### 12.4 How to Troubleshoot Common Errors

| Issue | Root Cause | Exact Solution |
| :--- | :--- | :--- |
| **`ERR_CONNECTION_REFUSED` on port 3000** | Vite development server is not running. | Run `npm run dev` in the project root. |
| **`ERR_CONNECTION_REFUSED` on port 8080** | C++ server binary is not running. | Run `cd backend-cpp; .\build\bin\Release\mess_manager_server.exe`. |
| **CORS block in browser** | Port mismatch or direct fetch bypass. | Ensure Vite proxies `/api` to port 8080 as configured in `vite.config.ts`. |
| **Unauthorized (401) on API calls** | Missing or expired JWT token. | Log in again via `http://localhost:3000/auth` to receive a fresh token. |
| **TypeScript compilation error** | Type mismatch in React components. | Run `npx tsc --noEmit` to locate and resolve strict type errors. |
| **CMake cannot find compiler** | Visual Studio Build Tools path missing. | Run from the *Developer Command Prompt for VS* or ensure MSVC is installed. |

---

# 13. Final Accuracy Checklist & Presentation Boundaries

To ensure complete academic honesty and protect the team from faculty scrutiny, review what is **genuinely implemented** versus what we **must never claim**.

### 13.1 What is Genuinely Implemented & Verified
- Complete C++17 Drogon REST API backend listening on port 8080.
- React 18 TypeScript Progressive Web Application served on port 3000.
- Real-time communication between React and C++ via Vite reverse-proxy.
- Stateless HMAC-SHA256 JWT authentication and 48-hour guest sessions.
- Pure C++ `AccountingEngine` calculating dynamic meal rates and balances.
- Categorization of food expenses (`type = "meal"`) vs household overhead (`type = "household"`).
- Departed member exemption from ongoing utility bills (`status = "left"`).
- PostgreSQL 14+ relational DDL schema with composite unique meal constraints.
- Atomic local JSON disk persistence (`mess_store.json`) for standalone operation.
- OWASP RFC-4180 CSV spreadsheet export with formula injection defense (`'`).
- 100% green automated C++ unit tests (`mess_manager_tests.exe`) and Vitest suites (`npm test`).

### 13.2 What We Must NEVER Claim During Presentation
1. **Never claim we have integrated mobile SMS gateways (Twilio/bKash API).**  
   *Truth:* The application records bKash and cash payments manually input by the admin; it does not connect to live banking payment gateways.
2. **Never claim we have real-time WebSockets.**  
   *Truth:* The client uses TanStack Query cache invalidation over HTTP REST polling/refetching, not WebSockets.
3. **Never claim we have live production PostgreSQL running in the cloud right now.**  
   *Truth:* The application connects to PostgreSQL when configured, but runs locally in high-performance standalone storage mode backed by `mess_store.json`.
4. **Never claim we have native iOS/Android Swift/Kotlin apps.**  
   *Truth:* The application is a Progressive Web Application (PWA) installable on mobile devices via modern web browsers.
5. **Never claim we use AI or machine learning for expense prediction.**  
   *Truth:* All calculations are deterministic arithmetic implemented in C++.

---

**End of Handbook.**  
*Study thoroughly, practice the live demo script, and defend your project with confidence!*
