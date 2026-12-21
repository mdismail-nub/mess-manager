# Team Responsibility Matrix & Study Checklist

**Project:** Shared Table Ledger — Modern Full-Stack Mess Management System  
**Course:** Software Development Project / Advanced Software Engineering  
**Repository:** `https://github.com/mdismail-nub/shared-table-ledger`  

This document serves as the official responsibility assignment and study checklist for each team member. Fill in the team member names in the assignment table below before presentation day.

---

## 1. Team Assignment Table

| Role # | Module Responsibility Area | Assigned Team Member Name | Student ID | Primary Focus Codebase |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Frontend & User Interface (UI/UX)** | `[Insert Name]` | `[Insert ID]` | `src/components/`, `src/routes/` |
| **2** | **C++ API, Drogon Framework & Controllers** | `[Insert Name]` | `[Insert ID]` | `backend-cpp/controllers/`, `include/drogon/` |
| **3** | **C++ Core Accounting Engine & Math** | `[Insert Name]` | `[Insert ID]` | `backend-cpp/services/AccountingEngine.*` |
| **4** | **Data Layer, Repositories & Database** | `[Insert Name]` | `[Insert ID]` | `backend-cpp/repositories/`, `migrations/` |
| **5** | **Authentication, Security & Cryptography** | `[Insert Name]` | `[Insert ID]` | `backend-cpp/utils/`, `middleware/`, `validators/` |
| **6** | **DevOps, Build Systems, Testing & QA** | `[Insert Name]` | `[Insert ID]` | `CMakeLists.txt`, `backend-cpp/tests/`, `src/test/` |

---

## 2. Detailed Study Checklists by Role

### Role 1: Frontend & User Interface (UI/UX)
- **Primary Source Files:**
  - `src/components/app/live-pages.tsx` (Dashboard, Meals, Expenses, Deposits, Accounts, Members, Reports tabs)
  - `src/routes/auth.tsx` (Admin login and mess registration forms)
  - `src/routes/join.tsx` (Guest access and invite code lookup)
  - `src/lib/api-client.ts` (REST bridge to C++ server)
  - `vite.config.ts` (Port 3000 and `/api` reverse proxy configuration)
- **Core Concepts to Master:**
  - Client-side routing with TanStack Router.
  - Server state caching and invalidation using TanStack Query (`["workspace", messId, month]`).
  - How form events capture user input, validate fields, and invoke `cppApi`.
  - How the frontend detects backend errors and avoids silent fallbacks.
- **Viva Defense Speech (30 Seconds):**
  > *"I am responsible for the Presentation Layer. Our frontend is built with React 18, TypeScript, and Tailwind CSS. It communicates with our C++ backend via a centralized REST client (`src/lib/api-client.ts`). Vite serves the application on port 3000 and proxies `/api` calls directly to the C++ Drogon server on port 8080. When data changes—such as when an admin adds daily meals or bazaar expenses—we invalidate the month-keyed query cache to trigger immediate reactive UI updates."*

---

### Role 2: C++ API, Drogon Framework & Controllers
- **Primary Source Files:**
  - `backend-cpp/main.cpp` (Server entry point and lifecycle)
  - `backend-cpp/controllers/WorkspaceController.cpp` & `.h` (`/api/workspace`)
  - `backend-cpp/controllers/MemberController.cpp` & `.h` (`/api/members`)
  - `backend-cpp/controllers/MealController.cpp` & `.h` (`/api/meals`)
  - `backend-cpp/controllers/ExpenseController.cpp` & `.h` (`/api/expenses`)
  - `backend-cpp/controllers/PaymentController.cpp` & `.h` (`/api/payments`)
  - `backend-cpp/include/drogon/HttpController.h` & `HttpAppFramework.h`
- **Core Concepts to Master:**
  - The Controller pattern: parsing `HttpRequestPtr`, parameter validation, calling services, and writing to `HttpResponsePtr`.
  - Drogon routing macros: `METHOD_LIST_BEGIN`, `ADD_METHOD_TO`, `METHOD_LIST_END`.
  - Path parameter extraction (e.g. `/api/members/{id}/status`, `/api/workspace/preview/{code}`).
  - Multi-threaded worker thread loop accepting socket connections and dispatching HTTP requests.
- **Viva Defense Speech (30 Seconds):**
  > *"I implemented the C++ REST API controllers and HTTP routing pipeline. Using modern C++17, our controllers inherit from `drogon::HttpController`. Each controller exposes endpoints for specific entities—such as `WorkspaceController` aggregating full monthly payloads or `MealController` handling daily batches. Requests pass through our filter pipeline, execute in worker threads, and return strongly-typed JSON with standard HTTP status codes like 200, 201, 400, and 401."*

---

### Role 3: C++ Core Accounting Engine & Business Logic
- **Primary Source Files:**
  - `backend-cpp/services/AccountingEngine.h` & `AccountingEngine.cpp`
  - `backend-cpp/models/AccountingModels.h` (`Summary`, `LedgerRow`)
  - `backend-cpp/models/Meal.h` (`meal.total() = breakfast + lunch + dinner`)
  - `backend-cpp/controllers/AccountingController.cpp` (`/api/accounting/*`)
- **Core Concepts to Master:**
  - Formula: $\text{Total Meals} = \sum (\text{breakfast} + \text{lunch} + \text{dinner})$.
  - Formula: $\text{Meal Rate} = \frac{\text{Total Food Expenses}}{\text{Total Meals}}$ (with zero-meal guard returning $0.0$).
  - Formula: $\text{Household Share} = \frac{\text{Total Household Expenses}}{\text{Active Resident Members}}$ (members who left have share $= 0.0$).
  - Formula: $\text{Member Balance} = \text{Total Deposits} - (\text{Member Meals} \times \text{Meal Rate} + \text{Household Share})$.
  - Edge cases: zero meals, zero bazaar expenses, departing members, negative amounts.
- **Viva Defense Speech (30 Seconds):**
  > *"I am responsible for the core business logic and mathematical accounting engine implemented in `AccountingEngine.cpp`. We chose C++ specifically for this engine to guarantee deterministic, high-precision arithmetic. The engine separates food expenses from fixed household overhead. It safely computes dynamic meal rates with defensive guards against zero-division, excludes departed members from utility bills, and generates real-time settlement ledgers showing whether members have surplus credit or outstanding debt."*

---

### Role 4: Data Layer, Repositories & Database
- **Primary Source Files:**
  - `backend-cpp/repositories/DatabaseManager.h` & `DatabaseManager.cpp`
  - `backend-cpp/migrations/0001_initial_schema.sql` (PostgreSQL DDL)
  - `backend-cpp/models/*` (All 8 C++ entity models)
  - `backend-cpp/config/config.json`
- **Core Concepts to Master:**
  - Relational database schema: 8 core tables (`messes`, `mess_members`, `mess_meals`, `mess_expenses`, `payments`, `notifications`, `guest_sessions`, `users`).
  - Integrity constraints: `UNIQUE (member_id, date)` on meals to prevent double-entry, `CHECK (amount > 0)`.
  - Referential integrity: `ON DELETE CASCADE` for child records when a mess is deleted.
  - Hybrid storage architecture: `DatabaseManager` runs schema migrations on startup, supports live PostgreSQL connection pooling, and maintains thread-safe in-memory maps with atomic JSON snapshot backup (`mess_store.json`).
- **Viva Defense Speech (30 Seconds):**
  > *"I am responsible for the data persistence and repository layer. Our database design uses PostgreSQL 14+ with strict relational constraints, composite B-tree indexes, and foreign keys with cascading cleanup. In `DatabaseManager.cpp`, we implemented the Repository pattern guarded by mutex locks for thread safety. If a live PostgreSQL instance is not configured, the system operates seamlessly in high-performance standalone mode backed by atomic JSON disk snapshots."*

---

### Role 5: Authentication, Security & Cryptography
- **Primary Source Files:**
  - `backend-cpp/utils/Crypto.h` & `Crypto.cpp` (FIPS SHA-256, HMAC-SHA256, UUID)
  - `backend-cpp/utils/JwtHelper.h` & `JwtHelper.cpp` (HS256 JWT encoding/decoding)
  - `backend-cpp/utils/CsvHelper.h` & `CsvHelper.cpp` (OWASP CSV formula injection defense)
  - `backend-cpp/middleware/AuthFilter.cpp` & `CorsFilter.cpp`
  - `backend-cpp/validators/InputValidator.cpp`
- **Core Concepts to Master:**
  - Stateless authentication with HS256 JWT (Header, Claims, Signature).
  - SHA-256 password hashing with cryptographic salt.
  - Scoped guest tokens generated from 6-digit invite codes with automatic expiry.
  - Defense against OWASP CSV Formula Injection: prepending `'` to cell values starting with `=`, `+`, `-`, `@`.
  - Strict input boundary validation: capping meal counts between $0$ and $10$, rejecting negative amounts.
- **Viva Defense Speech (30 Seconds):**
  > *"I designed the security and authentication architecture. We implemented FIPS 180-4 standard SHA-256 and HMAC-SHA256 from scratch in C++ to achieve complete cryptographic independence. Admin requests require valid Bearer JWT tokens, verified in constant time by our `AuthFilter`. For reporting, `CsvHelper.cpp` prevents OWASP spreadsheet formula injection by escaping dangerous characters. All input boundaries—such as meal counts and monetary amounts—are strictly validated before reaching the domain layer."*

---

### Role 6: DevOps, Build Systems, Testing & QA
- **Primary Source Files:**
  - `backend-cpp/CMakeLists.txt` (C++17, MSVC / GCC, FetchContent JsonCpp)
  - `backend-cpp/tests/AccountingEngineTest.cpp` (7 standalone C++ test suites)
  - `src/test/*` (7 Vitest test suites, 29 tests)
  - `package.json`
- **Core Concepts to Master:**
  - CMake multi-target build orchestration: `mess_manager_tests` and `mess_manager_server`.
  - Execution of C++ automated tests: zero meals, fractional rates, departed members, CSV sanitization, JWT verification.
  - Frontend test execution using Vitest: route tests, cloud sync, security fixes, offline storage.
  - How to configure, compile, and run both servers concurrently on Windows and Linux.
- **Viva Defense Speech (30 Seconds):**
  > *"I am responsible for build automation, testing, and continuous quality assurance. Our C++ backend builds using CMake 3.16+ targeting C++17, supporting both MSVC on Windows and GCC/Clang on Linux. We developed a comprehensive automated C++ unit test runner in `AccountingEngineTest.cpp` verifying 7 test suites with 100% green assertions. On the frontend, our 7 Vitest suites verify routing, offline caching, and security rules, ensuring end-to-end reliability across both stacks."*

---

## 3. Cross-Module Readiness Matrix

Faculty frequently test whether students understand how their module connects with adjacent systems. Study the cross-connections below:

| If your role is: | Be prepared to answer questions about: | Why: |
| :--- | :--- | :--- |
| **Frontend (Role 1)** | C++ API endpoints (Role 2) & Auth tokens (Role 5) | Frontend makes HTTP calls with JWT headers to C++ controllers. |
| **C++ Controllers (Role 2)** | Accounting Engine (Role 3) & Database queries (Role 4) | Controllers extract data from repositories and invoke accounting services. |
| **Accounting Engine (Role 3)** | Meal models (Role 4) & C++ test runner (Role 6) | Accounting formulas consume database models and are verified by unit tests. |
| **Database & Repos (Role 4)** | Security models (Role 5) & Migrations (Role 6) | Schema stores password hashes, guest tokens, and runs DDL scripts. |
| **Security & Auth (Role 5)** | HTTP filters (Role 2) & Frontend sessions (Role 1) | `AuthFilter` intercepts controller requests; React stores the token. |
| **Build & Testing (Role 6)** | C++ core sources (Roles 2, 3, 4, 5) | CMake compiles all services and repositories into test and server targets. |
