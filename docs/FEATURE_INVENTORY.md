# Shared Table Ledger — Feature Inventory & Implementation Mapping

This document provides a comprehensive inventory of all features implemented in the Shared Table Ledger application. It details the implementation files, operational mechanics, dependencies, and database tables for each feature.

---

## Feature Matrix Summary

| # | Feature Name | Frontend Route / Component | Business Logic & Handlers | Database Tables / Entities |
| :- | :--- | :--- | :--- | :--- |
| **1** | **Mess Creation & Onboarding** | `src/routes/index.tsx` | `src/lib/mess.functions.ts` (`createMessFn`), `serverCreateMess` | `public.messes`, `public.mess_members`, `public.mess_user_roles` |
| **2** | **Member Joining via 6-digit Code** | `src/routes/join.tsx` | `src/lib/invite.ts`, `join_mess_by_code`, `create_guest_session` | `public.messes`, `public.mess_members`, `public.mess_guest_sessions` |
| **3** | **Admin Authentication & RBAC** | `src/routes/auth.tsx` | `src/lib/mess-store.ts`, `src/lib/server-storage.server.ts` | `auth.users`, `public.mess_user_roles`, `AdminAccount` |
| **4** | **Shell, Navigation & Month Context** | `src/routes/_authenticated/route.tsx`, `src/components/app/shell.tsx` | `src/lib/data.ts` (`useMonth`), `src/lib/workspace.ts` | Session state, Query Client cache |
| **5** | **Live Operational Dashboard** | `src/routes/_authenticated/dashboard.tsx` | `src/components/app/live-pages.tsx` (`DashboardPage`), `useWorkspace` | `public.mess_expenses`, `public.mess_meals`, `public.payments` |
| **6** | **Member Roster & Lifecycle** | `src/routes/_authenticated/members.tsx` | `src/components/app/dialogs.tsx` (`AddMemberDialog`), `serverSaveRecord` | `public.mess_members`, `public.mess_user_roles` |
| **7** | **Daily Meal Sheet & Grid** | `src/routes/_authenticated/meals.tsx` | `src/components/app/live-pages.tsx` (`MealsPage`), `upsertMealInStore` | `public.mess_meals` |
| **8** | **Expense Tracking (Meal vs Household)** | `src/routes/_authenticated/expenses.tsx` | `src/components/app/dialogs.tsx` (`AddExpenseDialog`), `serverSaveRecord` | `public.mess_expenses` |
| **9** | **Member Deposits & Payments** | `src/routes/_authenticated/deposits.tsx` | `src/components/app/dialogs.tsx` (`AddDepositDialog`), `serverSaveRecord` | `public.payments` |
| **10** | **Mess Accounting Engine** | All views via `useWorkspace()` | `src/lib/accounting.ts` (`mealRate`, `memberBalance`, `buildLedger`) | Derived from meals, expenses, payments |
| **11** | **Accounts Ledger & Statement Modal** | `src/routes/_authenticated/accounts.tsx` | `src/components/app/live-pages.tsx` (`AccountsPage`) | Dynamic computation over monthly ledger |
| **12** | **Analytics & Visual Reports** | `src/routes/_authenticated/reports.tsx` | `src/components/app/charts.tsx`, `src/components/app/live-pages.tsx` | Monthly aggregated expenses, meals, and deposits |
| **13** | **CSV Ledger Statement Export** | `AccountsPage`, `ReportsPage` | `src/lib/export.ts` (`exportLedger`, `csvCell`) | Generated client-side (RFC-4180 / KaTeX-safe) |
| **14** | **Messaging & Notifications** | `src/components/app/notification-dialog.tsx` | `src/lib/workspace.ts`, `serverSaveRecord`, `send_mess_notification` | `public.mess_notifications` |
| **15** | **Offline PWA & Background Sync** | App-wide banner & buttons | `src/lib/offline-db.ts`, `src/lib/offline-sync.ts`, `public/sw.js` | IndexedDB (`workspaces`, `sync_queue`) |
| **16** | **Mess Settings & Code Regeneration** | `src/routes/_authenticated/settings.tsx` | `src/components/app/live-pages.tsx` (`SettingsPage`), `regenerate_invite_code` | `public.messes` |

---

## Detailed Feature Specifications

### 1. Mess Creation & Onboarding
- **Where Implemented:** [src/routes/index.tsx](file:///e:/mess%20manager/src/routes/index.tsx), [src/lib/mess.functions.ts](file:///e:/mess%20manager/src/lib/mess.functions.ts), [src/lib/server-storage.server.ts](file:///e:/mess%20manager/src/lib/server-storage.server.ts).
- **How It Works:**
  - A new manager enters the mess name, their name (manager), optional address, and starting day.
  - The server generates a unique, non-colliding 6-digit invitation code using cryptographically secure random bytes (`new_invite_code()` or `serverCreateMess`).
  - An admin record is created in `public.mess_members` with role `admin`.
  - Sets an authenticated admin session and navigates the user to the `/dashboard`.
- **Database Tables Used:** `public.messes`, `public.mess_members`, `public.mess_user_roles`.

### 2. Member Joining via 6-digit Code & Smart Links
- **Where Implemented:** [src/routes/join.tsx](file:///e:/mess%20manager/src/routes/join.tsx), [src/lib/invite.ts](file:///e:/mess%20manager/src/lib/invite.ts), [drizzle/migrations/0005_restrict_anonymous_access_and_guest_sessions.sql](file:///e:/mess%20manager/drizzle/migrations/0005_restrict_anonymous_access_and_guest_sessions.sql).
- **How It Works:**
  - Members enter a 6-digit code or click a self-contained invite link containing a base64url encoded token.
  - The server verifies the invite code via `get_mess_by_invite_code` (which sanitizes out private phones and user IDs).
  - The user can select their existing unlinked member profile or create a new profile.
  - The server creates a scoped, expiring token via `create_guest_session` or `createGuestToken`.
  - Sets `mm_member_session` in browser storage and navigates to `/dashboard`.
- **Database Tables Used:** `public.messes`, `public.mess_members`, `public.mess_guest_sessions`.

### 3. Administrative Authentication & Role-Based Access Control
- **Where Implemented:** [src/routes/auth.tsx](file:///e:/mess%20manager/src/routes/auth.tsx), [src/lib/mess-store.ts](file:///e:/mess%20manager/src/lib/mess-store.ts), [src/lib/server-storage.server.ts](file:///e:/mess%20manager/src/lib/server-storage.server.ts).
- **How It Works:**
  - Admin login authenticates email and password using SHA-256 hashing.
  - Checks if user owns or administers the mess.
  - Admin session sets token and clears member session symmetrically.
  - RBAC is enforced on every mutation: only admins can update settings, delete members, or log expenses and payments.
- **Database Tables Used:** `auth.users`, `public.mess_user_roles`.

### 4. Workspace Shell, Responsive Navigation & Month Context
- **Where Implemented:** [src/routes/_authenticated/route.tsx](file:///e:/mess%20manager/src/routes/_authenticated/route.tsx), [src/components/app/shell.tsx](file:///e:/mess%20manager/src/components/app/shell.tsx), [src/lib/data.ts](file:///e:/mess%20manager/src/lib/data.ts).
- **How It Works:**
  - Provides a global `MonthContext` storing the currently selected month (formatted `YYYY-MM`).
  - Desktop sidebar and mobile bottom navigation allow switching between Dashboard, Meals, Expenses, Deposits, Members, Accounts, Reports, and Settings.
  - Closed month selector formats dates compactly (`shortMonthYear`: e.g. "Nov 2026") to prevent clipping on mobile screens.
- **Database Tables Used:** Query cache based on `[workspace, month]`.

### 5. Live Operational Dashboard
- **Where Implemented:** [src/routes/_authenticated/dashboard.tsx](file:///e:/mess%20manager/src/routes/_authenticated/dashboard.tsx), [src/components/app/live-pages.tsx](file:///e:/mess%20manager/src/components/app/live-pages.tsx).
- **How It Works:**
  - Displays high-level metric cards: Food Expense, Total Meals, Current Meal Rate, Shared Utilities, Active Members, and Individual Due/Surplus Balance.
  - Action buttons: Add Expense, Log Meal, Record Deposit, and Broadcast Notice.
  - Displays Today's Meal roster (breakfast, lunch, dinner logged today) and recent spending activity.
- **Database Tables Used:** Aggregates `public.mess_expenses`, `public.mess_meals`, `public.payments`, and `public.mess_members`.

### 6. Member Management & Roster
- **Where Implemented:** [src/routes/_authenticated/members.tsx](file:///e:/mess%20manager/src/routes/_authenticated/members.tsx), [src/components/app/dialogs.tsx](file:///e:/mess%20manager/src/components/app/dialogs.tsx), [src/lib/data.ts](file:///e:/mess%20manager/src/lib/data.ts).
- **How It Works:**
  - Lists all active and former members with their room number, phone, role, status (`active`, `new`, `left`), and color tone.
  - Admins can add members via `AddMemberDialog`.
  - Admins can mark members as left or permanently remove them (with cascade/safety checks).
- **Database Tables Used:** `public.mess_members`, `public.mess_user_roles`.

### 7. Daily Meal Sheet & Meal Management
- **Where Implemented:** [src/routes/_authenticated/meals.tsx](file:///e:/mess%20manager/src/routes/_authenticated/meals.tsx), [src/components/app/live-pages.tsx](file:///e:/mess%20manager/src/components/app/live-pages.tsx).
- **How It Works:**
  - Displays a spreadsheet-style daily grid for every day of the active month.
  - Allows quick incremental counters (+0.5, +1, -0.5, -1) or direct input for breakfast, lunch, and dinner per member.
  - Enforces bounds (0 to 10 meals per meal slot per member).
  - Uniqueness constraint on `(member_id, date)` ensures zero duplicated rows.
- **Database Tables Used:** `public.mess_meals`.

### 8. Expense Management (Food/Bazar & Household Utilities)
- **Where Implemented:** [src/routes/_authenticated/expenses.tsx](file:///e:/mess%20manager/src/routes/_authenticated/expenses.tsx), [src/components/app/dialogs.tsx](file:///e:/mess%20manager/src/components/app/dialogs.tsx).
- **How It Works:**
  - Categorizes expenses into:
    1. *Meal / Food Expenses:* Rice, Vegetables, Fish & meat, Eggs, Oil, Spices, etc. (These directly contribute to the meal rate).
    2. *Household Utilities:* Wi-Fi, Electricity, Gas, Water, Cleaning, Waste disposal, etc. (These are divided equally among active members).
  - Admins enter date, amount, category, description, payer member, and payment method.
- **Database Tables Used:** `public.mess_expenses`.

### 9. Member Deposits & Payment Management
- **Where Implemented:** [src/routes/_authenticated/deposits.tsx](file:///e:/mess%20manager/src/routes/_authenticated/deposits.tsx), [src/components/app/dialogs.tsx](file:///e:/mess%20manager/src/components/app/dialogs.tsx).
- **How It Works:**
  - Records payments/deposits made by members into the mess fund.
  - Supports multiple payment channels: Cash, bKash, Nagad, Rocket, Bank Transfer.
  - Captures transaction reference IDs (e.g. TrxID) and notes.
- **Database Tables Used:** `public.payments`.

### 10. Core Mess Accounting Engine (Mathematical Source of Truth)
- **Where Implemented:** [src/lib/accounting.ts](file:///e:/mess%20manager/src/lib/accounting.ts).
- **Mathematical Formulations:**
  1. **Meal Rate Calculation:**
     $$\text{Meal Rate} = \frac{\sum \text{Food Expenses}}{\sum \text{Total Meals}}$$
     *(Zero-safe: if total meals $\le 0$, rate returns 0).*
  2. **Household Utility Share:**
     $$\text{Shared Bill Per Member} = \frac{\sum \text{Household Expenses}}{\text{Count of Active Members}}$$
     *(Members with status `left` are charged 0 shared bills).*
  3. **Individual Member Due & Balance:**
     $$\text{Member Meal Cost} = \text{Individual Meals} \times \text{Meal Rate}$$
     $$\text{Total Due} = \text{Member Meal Cost} + \text{Shared Bill}$$
     $$\text{Net Balance} = \text{Total Deposits} - \text{Total Due}$$
     *(A positive balance denotes a credit/refund; a negative balance denotes money owed to the mess).*
- **Database Tables Used:** Pure compute engine over `mess_meals`, `mess_expenses`, `payments`, and `mess_members`.

### 11. Monthly Accounts Ledger & Individual Statements
- **Where Implemented:** [src/routes/_authenticated/accounts.tsx](file:///e:/mess%20manager/src/routes/_authenticated/accounts.tsx), [src/components/app/live-pages.tsx](file:///e:/mess%20manager/src/components/app/live-pages.tsx).
- **How It Works:**
  - Generates the complete monthly settlement ledger.
  - Each row shows: Member Name, Meals Consumed, Meal Cost, Shared Utilities, Total Charges, Amount Deposited, and Final Balance.
  - Clicking on any member opens an Individual Statement Modal showing their complete transaction history and itemized breakdown.
- **Database Tables Used:** Derived via `buildLedger()`.

### 12. Financial Reporting & Recharts Analytics
- **Where Implemented:** [src/routes/_authenticated/reports.tsx](file:///e:/mess%20manager/src/routes/_authenticated/reports.tsx), [src/components/app/charts.tsx](file:///e:/mess%20manager/src/components/app/charts.tsx).
- **How It Works:**
  - Daily spending bar charts comparing food vs. household expenses.
  - Category breakdown visualizations.
  - Member meal distribution comparison.
- **Database Tables Used:** `mess_expenses`, `mess_meals`.

### 13. CSV Financial Statement Export
- **Where Implemented:** [src/lib/export.ts](file:///e:/mess%20manager/src/lib/export.ts).
- **How It Works:**
  - Formats ledger rows into CSV text complying with RFC-4180.
  - Neutralizes CSV formula injection vulnerabilities (prepends single quote `'` if cell starts with `=`, `+`, `-`, `@`, `\t`, `\r`).
  - Triggers automatic browser file download (`mess-manager-YYYY-MM.csv`).
- **Database Tables Used:** Client-side export of current ledger dataset.

### 14. Real-time Notification System & Member-to-Admin Messaging
- **Where Implemented:** [src/components/app/notification-dialog.tsx](file:///e:/mess%20manager/src/components/app/notification-dialog.tsx), [src/lib/workspace.ts](file:///e:/mess%20manager/src/lib/workspace.ts), [src/lib/server-storage.server.ts](file:///e:/mess%20manager/src/lib/server-storage.server.ts).
- **How It Works:**
  - Admins can broadcast notices to the entire mess or target specific members.
  - Notice categories: Notice, Reminder, Alert, Info.
  - Members can send direct messages to the admin (e.g. meal-off requests, deposit slips).
  - Strict privacy enforcement: normal members can only see broadcasts, messages targeted to their ID, or messages sent by them.
- **Database Tables Used:** `public.mess_notifications`.

### 15. Offline-First PWA & IndexedDB Synchronization
- **Where Implemented:** [src/lib/offline-db.ts](file:///e:/mess%20manager/src/lib/offline-db.ts), [src/lib/offline-sync.ts](file:///e:/mess%20manager/src/lib/offline-sync.ts), [src/lib/pwa.ts](file:///e:/mess%20manager/src/lib/pwa.ts), [public/sw.js](file:///e:/mess%20manager/public/sw.js).
- **How It Works:**
  - The application precaches static app shell resources via Service Worker.
  - When offline, modifications (expenses, meals, deposits) are enqueued in IndexedDB (`sync_queue`).
  - When connection is restored, `executePendingSync` drains the queue, executing mutations in FIFO order.
  - If an entity is deleted while offline, pending insert/update operations for that entity are cancelled immediately.
- **Database Tables Used:** Client IndexedDB (`workspaces`, `sync_queue`, `offline_entities`).

### 16. Mess Settings, Category Customization & Code Regeneration
- **Where Implemented:** [src/routes/_authenticated/settings.tsx](file:///e:/mess%20manager/src/routes/_authenticated/settings.tsx), [src/components/app/live-pages.tsx](file:///e:/mess%20manager/src/components/app/live-pages.tsx).
- **How It Works:**
  - Allows editing mess name, address, manager name, currency, and starting day of month.
  - Admins can add or delete custom meal categories and household expense categories.
  - Admins can regenerate the 6-digit invitation code at any time.
- **Database Tables Used:** `public.messes`.
