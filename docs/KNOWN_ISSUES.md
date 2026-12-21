# Shared Table Ledger — Known Issues, Tech Debt & Migration Strategy (Phase 1)

This document catalogs existing architectural discrepancies, technical debt, security considerations, and areas targeted for remediation and migration.

---

## 1. Architectural & Backend Fragmentation

### Issue 1.1: Dual Backend State (Supabase vs. Node.js Local JSON Storage)
- **Description:** The application currently maintains two parallel backend paradigms:
  1. Supabase PostgreSQL via Drizzle migrations (0000–0005) with Row Level Security and PL/pgSQL stored procedures.
  2. A file-based local storage engine in [src/lib/server-storage.server.ts](file:///e:/mess%20manager/src/lib/server-storage.server.ts) writing to `.data/mess_store.json`.
- **Consequence:** Workspace resolution in [src/lib/workspace.ts](file:///e:/mess%20manager/src/lib/workspace.ts) cascades through 4 separate fallback layers (`loadWorkspaceByCodeFn` $\to$ `getMessDataByCode` $\to$ IndexedDB cache $\to$ `db.rpc("get_workspace_by_invite_code")` $\to$ hardcoded memory object). This increases complexity and can cause state divergence if different clients query different layers.
- **Remediation Plan:** Unify all backend operations into the new high-performance C++ Drogon REST backend connecting directly to PostgreSQL.

### Issue 1.2: Direct Database Access from Frontend Code
- **Description:** Client components currently import `@supabase/supabase-js` directly to perform queries and mutations.
- **Consequence:** Exposes database table names and schema structures to the client-side JavaScript bundle, relying on Row-Level Security policies instead of an isolated API gateway.
- **Remediation Plan:** Introduce a centralized TypeScript API client (`src/lib/api-client.ts`) that communicates exclusively with the C++ REST API endpoints over JSON.

---

## 2. Database Schema Redundancies & Obsolete Tables

### Issue 2.1: Deprecated Single-Mess Schema from Migration 0000
- **Description:** Migration `0000_migration.sql` established tables:
  - `public.members`
  - `public.meals`
  - `public.expenses`
  - `public.deposits`
  - `public.mess_settings`
  
  In migration `0001_multi_mess_schema.sql`, these tables were commented as `DEPRECATED: replaced by mess_members, mess_meals, mess_expenses, payments, messes`. However, the tables and their original triggers were never formally dropped.
- **Consequence:** Unused tables consume database catalog space and cause confusion regarding which tables are active.
- **Remediation Plan:** Ensure the C++ backend schema exclusively uses the multi-tenant tables (`messes`, `mess_members`, `mess_meals`, `mess_expenses`, `payments`, `mess_notifications`, `mess_guest_sessions`).

---

## 3. Unused, Prototype & Outdated Code

### Issue 3.1: Stale Mock Data File
- **Description:** [src/lib/mock-data.ts](file:///e:/mess%20manager/src/lib/mock-data.ts) contains static mock data arrays from early prototyping phases.
- **Status:** Unused in production code.
- **Remediation Plan:** Safely clean up references and document that production data comes from PostgreSQL via C++.

### Issue 3.2: Disabled ntfy Cloud Sync Remnants
- **Description:** [src/lib/cloud-sync.ts](file:///e:/mess%20manager/src/lib/cloud-sync.ts) contains disabled stub functions that previously synced data via public `ntfy.sh` channels.
- **Status:** Network calls were disabled to eliminate data leakage.
- **Remediation Plan:** Fully retire this module once the C++ REST backend provides authenticated real-time data sync.

### Issue 3.3: In-Memory Guest Session Volatility
- **Description:** [src/lib/server-storage.server.ts](file:///e:/mess%20manager/src/lib/server-storage.server.ts) maintains guest sessions in an in-memory `Map` alongside JSON file writes.
- **Consequence:** If the Node.js server process restarts, in-memory sessions must be re-read from disk, and invalid tokens may cause premature session invalidation.
- **Remediation Plan:** Implement persistent session management in the C++ backend backed by the PostgreSQL `mess_guest_sessions` table and cryptographic JWT authentication.

---

## 4. Accounting Edge Cases & Business Logic Integrity

### Issue 4.1: Zero Meals with Non-Zero Food Expenses
- **Description:** If a mess incurs food/bazar expenses but zero meals are logged for the month, `mealRate(foodTotal, 0)` returns `0`. Consequently, individual meal costs calculate to `0`, leaving the food expenses unallocated in the member balance equation.
- **Expected Behavior:** When $\sum \text{Total Meals} = 0$, the system should flag an informational warning or offer the option to allocate food expenses equally like shared bills.
- **Remediation Plan:** Implement clear diagnostic edge-case handling in the C++ accounting engine with automated unit tests for zero meals, zero expenses, and negative balances.

### Issue 4.2: Handling Members Leaving Mid-Month
- **Description:** In [src/lib/accounting.ts](file:///e:/mess%20manager/src/lib/accounting.ts), members with `status === "left"` are charged `sharedShare = 0`, but their consumed meals are still billed at the monthly rate.
- **Status:** Verified working as intended; will be maintained in the C++ accounting engine.

---

## 5. Offline Queue Conflict Resolution

### Issue 5.1: Multiple Offline Updates to the Same Meal Record
- **Description:** When offline, if a user modifies breakfast, lunch, and dinner multiple times on the same date, multiple `upsert` operations are queued in `MessManagerOfflineDB`.
- **Status:** Handled via unique constraints on `(member_id, date)` on the server, but could result in redundant HTTP requests during sync.
- **Remediation Plan:** Debounce and coalesce pending mutations in the offline sync queue before dispatching them to the C++ backend.
