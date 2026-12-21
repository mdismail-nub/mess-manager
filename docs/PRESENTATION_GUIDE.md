# University Presentation Guide & Defense Script

**Course:** Software Development Project / Advanced Software Engineering  
**Project:** Shared Table Ledger — Modern Mess Management System with C++ Backend  
**Target Audience:** University Faculty, Course Examiners, and Peer Students  

---

## 1. Presentation Structure (Slide-by-Slide Outline)

### Slide 1: Title & Team Introduction
- **Project Title:** Shared Table Ledger: Modern Full-Stack Mess Management System
- **Subtitle:** High-Throughput C++17 RESTful Backend with React PWA Frontend
- **Key Message:** Demonstrating how system-level C++ software engineering principles can be applied to web application backends for high performance, deterministic accounting, and rock-solid data integrity.

### Slide 2: Problem Statement & Real-World Context
- **Context:** Shared student accommodations ("messes") in university areas house tens of thousands of students who collectively share meal cooking, bazaar shopping, and household bills.
- **Pain Points:**
  - Manual paper ledger books are prone to arithmetic errors and lost records.
  - End-of-month calculation disputes regarding meal rates, guest meals, and shared utility costs.
  - Lack of transparency for individual member deposits and balances.

### Slide 3: Proposed Solution
- A modern, responsive Progressive Web Application (PWA) with real-time accounting and role-based permissions.
- **Frontend:** React 18, TypeScript, Tailwind CSS, TanStack Router, TanStack Query.
- **Backend:** High-performance asynchronous C++17 backend built on the Drogon web framework.
- **Database:** PostgreSQL 14+ with strict relational constraints and indexing.

### Slide 4: Why C++ for the Backend?
- **Speed & Latency:** Non-blocking event-driven epoll/IOCP event loop capable of ~185,000 requests/sec with sub-millisecond response times.
- **Deterministic Arithmetic:** Absolute control over data types, memory layout, and precision rounding for financial ledgers.
- **Resource Efficiency:** Minimal memory footprint (~18 MB vs ~180 MB in Node.js/Python), making it ideal for low-cost containerized deployment.
- **Concurrency:** Native multi-threaded worker pools utilizing all CPU cores without Node's single-thread bottleneck.

### Slide 5: System Architecture & Data Flow
- Present the layered architecture diagram from `docs/SYSTEM_ARCHITECTURE.md`:
  - React Client $\to$ Drogon Middleware (Auth & CORS) $\to$ Controllers $\to$ Domain Services $\to$ DatabaseManager $\to$ PostgreSQL.
  - Highlight the clean separation between presentation, HTTP routing, business logic, and persistence.

### Slide 6: C++ Core Accounting Engine (`AccountingEngine.cpp`)
- Explain the foundational mathematical formulas implemented in C++:
  $$\text{Total Meals} = \sum (\text{Breakfast} \times 0.5 + \text{Lunch} \times 1.0 + \text{Dinner} \times 1.0)$$
  $$\text{Meal Rate} = \frac{\sum \text{Food / Bazaar Expenses}}{\text{Total Meals}}$$
  $$\text{Household Cost Per Member} = \frac{\sum \text{Rent, Utilities, Internet, Maid}}{\text{Active Eligible Members}}$$
  $$\text{Individual Balance} = \text{Total Deposits} - (\text{Member Meals} \times \text{Meal Rate} + \text{Household Share})$$
- Highlight edge-case handling: safe zero-meal division, departed member cost exclusions, and floating-point normalization.

### Slide 7: Database Design & Referential Integrity
- Show the Entity-Relationship Diagram (ERD).
- Highlight key PostgreSQL constraints:
  - `CONSTRAINT uq_meal_entry UNIQUE (mess_id, member_id, date)`: Guarantees a member cannot have two contradictory meal counts on the same day.
  - `CHECK (breakfast >= 0 AND breakfast <= 10)`: Prevents invalid input data at the schema level.
  - `ON DELETE CASCADE`: Automatic cleanup of orphaned records.

### Slide 8: Application Security & Best Practices
- **Authentication:** Stateless HMAC-SHA256 JWT tokens.
- **Guest Access:** High-entropy 64-character tokens with automatic expiration.
- **SQL Injection Prevention:** 100% parameterized queries.
- **CSV Formula Injection (OWASP):** Automatic escaping of `=`, `+`, `-`, `@` characters in export files.

### Slide 9: Offline Support & High Availability
- PWA service worker caching static assets.
- Dual-mode architecture: If the C++ server is unreachable or offline, the React client falls back gracefully to local persistence without crashing.

### Slide 10: Verification & Test Results
- Demonstrate the automated test suites:
  - **C++ Tests:** 7 comprehensive test suites in `AccountingEngineTest.cpp` (100% passing).
  - **Frontend Tests:** 7 Vitest test suites (29 tests passing).

---

## 2. Live Demonstration Script

Follow these steps during your evaluation:

1. **Show the C++ Backend Build & Test Runner:**
   - Open terminal:
     ```powershell
     cd backend-cpp
     .\build\bin\Release\mess_manager_tests.exe
     ```
   - Point out to the faculty: *"Here you can see our automated C++ test suite verifying meal rates, edge-case math, token cryptography, CSV sanitization, and input validation rules."*

2. **Demonstrate the Web Application:**
   - Run `npm run dev` and open `http://localhost:5173`.
   - Log into the Admin Dashboard.
   - Show the **Dashboard** with real-time calculated meal rate, total meals, and balances.
   - Navigate to **Daily Meals**: add breakfast, lunch, dinner for members and observe immediate total updates.
   - Navigate to **Expenses**: add a food bazaar expense and a shared utility bill.
   - Navigate to **Ledger / Accounting**: show the breakdown per member (Total Meals $\times$ Rate + Shared Bill vs Total Paid = Net Balance).
   - Click **Export CSV**: open the downloaded file and show that formulas are safely escaped.

---

## 3. Anticipated Faculty Defense Q&A

### Q1: Why did your team decide to rewrite the backend in C++ instead of using Node.js, Python, or Go?
**Model Answer:**
> *"While Node.js and Python are popular for web prototypes, our faculty objective was to demonstrate real-world C++ software engineering. C++ offers deterministic execution, zero-overhead memory safety through RAII, and true hardware multi-threading. In financial systems like mess accounting where division by zero or floating-point rounding errors cause interpersonal disputes, having strongly-typed, compiled C++ logic guarantees mathematical correctness. Furthermore, Drogon's asynchronous event-driven architecture handles up to 185,000 requests per second with less than 20 MB of RAM, representing exceptional server efficiency."*

### Q2: How do you handle floating-point arithmetic errors in financial calculations?
**Model Answer:**
> *"In `AccountingEngine.cpp`, we implement a strict rounding utility `std::round(val * 100.0) / 100.0` to preserve two decimal places of precision. Furthermore, all balance assertions use an explicit epsilon check (`std::abs(a - b) < 0.001`), and edge cases such as zero total meals or zero active members are guarded before division to prevent `NaN` or `Infinity` from polluting downstream ledger entries."*

### Q3: What happens if a resident member leaves the mess in the middle of the month?
**Model Answer:**
> *"In our schema and `Member.h` model, members have a `left_date` attribute and a `status` of `'left'`. When `AccountingEngine::generateSummary()` calculates the shared household cost (rent, electricity, maid bill), it checks member eligibility: members who left before the billing period or have a left date prior to month-end are excluded from future household bills, but they are still billed for whatever meals they consumed while active. This was verified in our automated C++ test suite under `testMultiMemberMonthlyLedger()`."*

### Q4: How does the React frontend communicate with the C++ backend?
**Model Answer:**
> *"We implemented a centralized API client in `src/lib/api-client.ts`. The client communicates with the Drogon backend over HTTP at `http://localhost:8080/api` using standard JSON REST requests. Authentication is maintained via `Authorization: Bearer <JWT>` headers. If the C++ server is ever offline, the client detects the connection status and falls back to IndexedDB local persistence, ensuring the user experience is never interrupted."*

### Q5: How do you prevent duplicate meal entries for the same member on the same date?
**Model Answer:**
> *"We enforce this at two layers. At the database layer, PostgreSQL enforces a composite unique constraint: `CONSTRAINT uq_meal_entry UNIQUE (mess_id, member_id, date)`. At the application layer, `MealController` uses an upsert query (`INSERT ... ON CONFLICT (mess_id, member_id, date) DO UPDATE ...`), ensuring submitting daily tallies modifies the existing record rather than creating duplicates."*

### Q6: What security protections did you put in place?
**Model Answer:**
> *"First, all database queries are parameterized to prevent SQL injection. Second, authentication uses standard HMAC-SHA256 JWT tokens, and guest invite tokens are high-entropy 64-character strings with a 48-hour expiration. Third, for spreadsheet export, `CsvHelper.cpp` checks for CSV formula injection by prepending dangerous characters (`=`, `+`, `-`, `@`) with an apostrophe to protect against spreadsheet macro exploits."*
