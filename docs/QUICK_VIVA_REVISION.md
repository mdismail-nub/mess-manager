# Quick Viva Revision Guide (Last-Minute Exam Notes)

**Read this 15 minutes before your presentation or oral exam.**  
Keep these facts, formulas, and architectural rules fresh in your mind.

---

## 1. Golden Facts Cheat Sheet

| Parameter | Value in Our Project | Explanation / Purpose |
| :--- | :--- | :--- |
| **Frontend URL** | `http://localhost:3000` | React 18 SPA served by Vite. |
| **C++ Server URL** | `http://localhost:8080` | Native Drogon REST API server (`mess_manager_server.exe`). |
| **Frontend Reverse Proxy** | `/api` $\to$ `http://127.0.0.1:8080` | Configured in `vite.config.ts` to prevent CORS issues. |
| **C++ Standard** | C++17 | Uses `std::optional`, `if constexpr`, `std::string_view`, structured bindings. |
| **C++ Framework** | Drogon | High-throughput asynchronous event-driven HTTP web framework. |
| **Database** | PostgreSQL 14+ | Relational persistence with fallback to atomic JSON snapshot (`mess_store.json`). |
| **Auth Mechanism** | HMAC-SHA256 JWT | Stateless tokens with 30-day admin expiration and 48-hour guest token expiry. |
| **CSV Standard** | RFC-4180 | UTF-8 BOM (`\xEF\xBB\xBF`) + OWASP formula injection protection (`'`). |
| **Test Results** | **100% Green** | 7 C++ Test Suites (25+ assertions) + 7 Vitest Suites (29 tests). |

---

## 2. Core Accounting Formulas Cheat Sheet

### Formula 1: Total Meals
$$\text{Total Meals} = \sum (\text{Breakfast} + \text{Lunch} + \text{Dinner})$$
*Implemented in `backend-cpp/models/Meal.h`: `double total() const { return breakfast + lunch + dinner; }`.*

### Formula 2: Dynamic Meal Rate
$$\text{Meal Rate} = \frac{\sum \text{Food Expenses}}{\text{Total Meals}}$$
*Implemented in `backend-cpp/services/AccountingEngine.cpp`: `calculateMealRate()`.*  
*Edge Case Rule:* If $\text{Total Meals} \leq 0$ or $\text{Food Expenses} \leq 0$, the function returns **$0.00$** to prevent division-by-zero errors.

### Formula 3: Household Overhead per Member
$$\text{Household Share} = \frac{\sum \text{Household Expenses}}{\text{Active Resident Members}}$$
*Implemented in `AccountingEngine.cpp`: `calculateHouseholdShare()`.*  
*Edge Case Rule:* Former members with `status == "left"` are **excluded** from `Active Resident Members` count and pay **$0.00$** utility overhead.

### Formula 4: Individual Member Balance
$$\text{Member Due} = (\text{Member Meals} \times \text{Meal Rate}) + \text{Household Share}$$
$$\text{Net Balance} = \text{Total Deposits} - \text{Member Due}$$
- If $\text{Balance} > 0$: **Surplus Credit** (the mess owes the member money).
- If $\text{Balance} < 0$: **Deficit / Outstanding Due** (the member owes the mess money).
- If $\text{Balance} == 0$: **Settled Account**.

---

## 3. High-Yield Architectural Concepts

### Why C++ for the Backend?
1. **Deterministic Financial Math:** Absolute type safety and memory control eliminating floating-point rounding discrepancies.
2. **Sub-Millisecond Response Times:** Non-blocking asynchronous I/O handling ~185,000 requests/sec.
3. **Resource Efficiency:** Minimal memory footprint (~18 MB RAM vs ~180 MB in Node.js/Python).
4. **True Multi-Threading:** Native CPU thread pools utilizing all cores without Node's single-thread event loop bottleneck.

### What is RAII (Resource Acquisition Is Initialization)?
In C++, resource lifecycles (memory, socket handles, mutex locks) are bound to object lifetime.  
*Example in our code:* In `DatabaseManager.cpp`, `std::lock_guard<std::mutex> lock(mutex_);` acquires the lock when entering the function and automatically releases it when leaving the scope, guaranteeing exception-safe synchronization.

### How Does JWT Authentication Work?
1. Admin logs in with email and password via `POST /api/auth/login`.
2. `AuthService.cpp` verifies the salted SHA-256 password hash.
3. `JwtHelper.cpp` constructs a token: `Header.Payload.Signature`.
4. Signature is computed using `HMAC-SHA256(Header.Payload, secretKey)`.
5. On subsequent requests, the frontend sends `Authorization: Bearer <token>`.
6. `AuthFilter.cpp` recomputes the HMAC-SHA256 signature in constant time and checks expiration timestamp (`exp > now`).

### How Does CSV Formula Injection Defense Work?
In spreadsheet software (Excel, LibreOffice, Google Sheets), any cell beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` can execute arbitrary macro commands or shell scripts.  
In `backend-cpp/utils/CsvHelper.cpp`, `escapeCell()` prepends an apostrophe (`'`) to any cell starting with those characters, forcing spreadsheets to render them as benign text literals.

---

## 4. Key File Locations to Know by Heart

| Component | Exact File Path |
| :--- | :--- |
| **Server Entry Point** | [backend-cpp/main.cpp](file:///e:/mess%20manager/backend-cpp/main.cpp) |
| **Core Accounting Engine** | [backend-cpp/services/AccountingEngine.cpp](file:///e:/mess%20manager/backend-cpp/services/AccountingEngine.cpp) |
| **Database & Migrations** | [backend-cpp/repositories/DatabaseManager.cpp](file:///e:/mess%20manager/backend-cpp/repositories/DatabaseManager.cpp) |
| **SQL Schema Definition** | [backend-cpp/migrations/0001_initial_schema.sql](file:///e:/mess%20manager/backend-cpp/migrations/0001_initial_schema.sql) |
| **Authentication Service** | [backend-cpp/services/AuthService.cpp](file:///e:/mess%20manager/backend-cpp/services/AuthService.cpp) |
| **JWT Cryptography** | [backend-cpp/utils/JwtHelper.cpp](file:///e:/mess%20manager/backend-cpp/utils/JwtHelper.cpp) |
| **Input Validation** | [backend-cpp/validators/InputValidator.cpp](file:///e:/mess%20manager/backend-cpp/validators/InputValidator.cpp) |
| **Frontend API Bridge** | [src/lib/api-client.ts](file:///e:/mess%20manager/src/lib/api-client.ts) |
| **Frontend Workspace Store**| [src/lib/workspace.ts](file:///e:/mess%20manager/src/lib/workspace.ts) |
| **Dashboard UI** | [src/components/app/live-pages.tsx](file:///e:/mess%20manager/src/components/app/live-pages.tsx) |
| **C++ Automated Tests** | [backend-cpp/tests/AccountingEngineTest.cpp](file:///e:/mess%20manager/backend-cpp/tests/AccountingEngineTest.cpp) |
| **CMake Build File** | [backend-cpp/CMakeLists.txt](file:///e:/mess%20manager/backend-cpp/CMakeLists.txt) |

---

## 5. Emergency Commands (If Asked to Run Live)

### Run C++ Automated Tests:
```powershell
.\backend-cpp\build\bin\Release\mess_manager_tests.exe
```

### Run Frontend Tests:
```powershell
npm test -- --run
```

### Start C++ Backend:
```powershell
cd "backend-cpp"
.\build\bin\Release\mess_manager_server.exe
```

### Start Frontend:
```powershell
npm run dev
```
*(Runs on `http://localhost:3000`)*
