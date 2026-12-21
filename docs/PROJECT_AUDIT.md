# Shared Table Ledger — Comprehensive Project Audit (Phase 1)

**Date:** November 2026  
**Auditor:** Senior Software & Systems Engineer  
**Project:** Shared Table Ledger (Mess Management System)  
**Target Migration:** Modern C++17/C++20 Drogon Backend with PostgreSQL & CMake  

---

## 1. Executive Summary

**Shared Table Ledger** is an enterprise-grade university mess management web application. It automates bachelor/hostel dining calculations (the traditional "Mess System" common in South Asia), including daily breakfast/lunch/dinner logging, food expense ("bazar") tracking, shared utility bills (Wi-Fi, gas, electricity, cleaning), member deposits, individual ledger balances, real-time messaging, and CSV reporting.

The project is structured with:
- **Frontend:** React 19 SPA running on TanStack Start (Nitro server) with TanStack Router, TanStack Query, Tailwind CSS v4, Radix UI primitives, Recharts, and Sonner notifications.
- **Current Data Layers:** A dual-mode backend architecture:
  1. *Supabase PostgreSQL:* Multi-tenant database schema managed via Drizzle migrations (0000–0005) with Row Level Security (RLS) policies and PL/pgSQL stored procedures (`get_workspace_by_invite_code`, `create_guest_session`, `join_mess_by_code`, etc.).
  2. *Node.js Server Storage:* TanStack Server Functions (`src/lib/mess.functions.ts`) backed by `src/lib/server-storage.server.ts` using `.data/mess_store.json` for server-side persistence, RBAC enforcement, and guest token validation.
- **Client Offline Storage:** Progressive Web App (PWA) with Service Worker (`public/sw.js`), IndexedDB database (`MessManagerOfflineDB`), and an offline mutation sync queue (`src/lib/offline-db.ts`, `src/lib/offline-sync.ts`).

---

## 2. Directory Structure & Codebase Map

```text
E:\mess manager\
├── .data/                                # Server-side JSON storage for TanStack server functions
│   └── mess_store.json
├── .env.example                          # Sanitized environment configuration template
├── drizzle/                              # Database migrations & schemas
│   ├── migrations/
│   │   ├── 0000_migration.sql            # Initial single-mess schema (now deprecated)
│   │   ├── 0001_multi_mess_schema.sql    # Multi-tenant schema (messes, mess_members, etc.)
│   │   ├── 0002_harden_mess_roles_and_records.sql # RBAC enforcement triggers
│   │   ├── 0003_fix_security_and_lifecycle.sql    # Member lifecycle & role sync
│   │   ├── 0004_notifications_and_guest_read.sql  # Notifications & workspace RPCs
│   │   └── 0005_restrict_anonymous_access_and_guest_sessions.sql # Guest sessions & anonymization
│   └── schema.ts                         # Drizzle ORM declaration file
├── public/                               # Static assets and PWA manifest
│   ├── manifest.webmanifest              # PWA manifest
│   ├── sw.js                             # Service worker caching and network routing
│   └── icons & branding
├── src/
│   ├── assets/                           # Branding logos and onboard illustrations
│   ├── components/
│   │   ├── app/                          # Core application domain components
│   │   │   ├── charts.tsx                # Recharts wrappers (spending trends, distribution)
│   │   │   ├── dialogs.tsx               # Entry dialogs (Add Expense, Deposit, Member)
│   │   │   ├── live-dialog.tsx           # Controlled modal wrapper
│   │   │   ├── live-pages.tsx            # View implementations (Dashboard, Meals, Accounts, etc.)
│   │   │   ├── notification-dialog.tsx   # Send Notice & Message Admin dialogs
│   │   │   ├── shell.tsx                 # Responsive app shell, sidebar, mobile navigation
│   │   │   └── ui.tsx                    # Shared domain badges, avatars, Money formatting
│   │   └── ui/                           # 40+ atomic Radix UI primitives (shadcn-style)
│   ├── hooks/                            # Custom React hooks (e.g. use-mobile.tsx)
│   ├── integrations/
│   │   └── supabase/                     # Supabase client and auth middleware
│   ├── lib/                              # Core domain logic, state, and server APIs
│   │   ├── accounting.ts                 # Source of truth for meal rates, balances, and ledgers
│   │   ├── cloud-sync.ts                 # Disabled public cloud sync module
│   │   ├── data.ts                       # React Query hooks, mutations, and store bindings
│   │   ├── export.ts                     # CSV generation and RFC-4180 sanitizer
│   │   ├── invite.ts                     # URL-safe base64 token encoder/decoder for invite links
│   │   ├── mess-store.ts                 # Local storage admin accounts and session management
│   │   ├── mess.functions.ts             # TanStack Start server functions (RPC endpoints)
│   │   ├── offline-db.ts                 # IndexedDB client database & offline sync queue
│   │   ├── offline-sync.ts               # Background network listener & queue consumer
│   │   ├── pwa.ts                        # PWA install prompt & service worker registration
│   │   ├── server-storage.server.ts      # Node.js backend storage and RBAC authorization engine
│   │   ├── utils.ts                      # Tailwind merge & clsx utility
│   │   ├── workspace.functions.ts        # Server functions for workspace loading
│   │   └── workspace.ts                  # Workspace query options & client-side ledger builder
│   ├── routes/                           # TanStack Router file-based routes
│   │   ├── __root.tsx                    # Root document, meta tags, Toaster
│   │   ├── index.tsx                     # Landing / onboarding page
│   │   ├── auth.tsx                      # Admin sign in & registration
│   │   ├── join.tsx                      # Join via 6-digit invite code or guest token
│   │   └── _authenticated/               # Protected workspace routes
│   │       ├── route.tsx                 # Month context provider & authenticated shell
│   │       ├── dashboard.tsx             # Overview KPI cards and recent activity
│   │       ├── meals.tsx                 # Daily meal sheet & logging
│   │       ├── expenses.tsx              # Food & household expense manager
│   │       ├── deposits.tsx              # Member payments & deposits
│   │       ├── members.tsx               # Member list & admin actions
│   │       ├── accounts.tsx              # Monthly balance ledger & statement modal
│   │       ├── reports.tsx               # Financial analytics & CSV download
│   │       └── settings.tsx              # Mess configuration & invite code manager
│   ├── test/                             # Automated test suites (Vitest)
│   │   ├── accounting.test.ts            # Mathematical verification of meal rate & ledger
│   │   ├── app-routing.test.tsx          # Router tree resolution
│   │   ├── cloud-sync.test.ts            # Isolation tests ensuring zero ntfy calls
│   │   ├── invite.test.ts                # Token encoding/decoding tests
│   │   ├── offline-pwa.test.ts           # IndexedDB queue & cancelation tests
│   │   ├── security-fixes.test.ts        # RBAC, tenant isolation & sanitization tests
│   │   └── server-storage.test.ts        # Storage engine CRUD tests
│   ├── router.tsx                        # TanStack Router instantiation
│   ├── server.ts                         # Nitro server entry with HTTP security headers
│   └── styles.css                        # Tailwind CSS imports & custom variables
└── package.json                          # Dependencies and npm scripts
```

---

## 3. Technology Stack & Dependencies

| Category | Technologies |
| :--- | :--- |
| **Frontend Framework** | React 19 (`19.2.0`), React DOM |
| **Routing & SSR** | TanStack Router (`1.170.41`), TanStack Start (`1.168.60`), Nitro (`3.0.260603-beta`) |
| **State & Data Fetching** | TanStack React Query (`5.101.1`) with 3s polling and window focus refetch |
| **Styling & Components** | Tailwind CSS (`4.2.1`), Radix UI primitives, Lucide React icons |
| **Data Visualization** | Recharts (`2.15.4`) for Bar and Area charts |
| **Validation & Schema** | Zod (`3.25.76`), React Hook Form (`7.71.2`) |
| **Database & ORM** | PostgreSQL (Supabase), Drizzle Kit / Drizzle ORM |
| **Offline & PWA** | Web Worker / Service Worker, IndexedDB API, Web App Manifest |
| **Testing** | Vitest (`4.1.10`), JSDOM (`20.0.3`), Testing Library React (`16.0.0`) |
| **C++ Target Stack** | C++17/20, Drogon Framework, libpqxx / PostgreSQL, CMake, Ninja |

---

## 4. Current Build & Test Status

- **Type Checking:** `npx tsc --noEmit` exits with code `0` (Zero compiler errors with `exactOptionalPropertyTypes: true` and `noPropertyAccessFromIndexSignature: true`).
- **Production Build:** `npm run build` exits with code `0` (Client and Nitro SSR bundles generated successfully in `.output/`).
- **Automated Tests:** `npm test` passes 100% across all 7 suites:
  - `src/test/accounting.test.ts` (4 tests) — PASSED
  - `src/test/offline-pwa.test.ts` (4 tests) — PASSED
  - `src/test/cloud-sync.test.ts` (2 tests) — PASSED
  - `src/test/invite.test.ts` (3 tests) — PASSED
  - `src/test/server-storage.test.ts` (3 tests) — PASSED
  - `src/test/security-fixes.test.ts` (12 tests) — PASSED
  - `src/test/app-routing.test.tsx` (1 test) — PASSED
  - **Total:** 29 tests passed out of 29.

---

## 5. Security & Architectural Assessment

1. **Security Posture:**
   - Public unencrypted data sync via `ntfy.sh` has been completely disabled and removed.
   - Server functions enforce RBAC and do not trust client-supplied identity parameters (`owner_id`, `role`, `messId`).
   - Anonymous access to public workspace RPCs is strictly sanitized (member phone numbers, user IDs, and private payments are omitted).
   - Universal demo-password backdoor (`password123`) has been eliminated from production code paths.
   - HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`) are configured in `src/server.ts`.

2. **Architectural Motivation for C++ Migration:**
   - **Performance:** High-throughput processing for concurrent meal calculations and bulk ledger updates across hundreds of messes.
   - **Strong Typing & Determinism:** Eliminates JavaScript runtime type ambiguities in financial and accounting logic.
   - **Decoupled Architecture:** Clean RESTful separation between the React frontend and a compiled, high-performance Drogon backend communicating with PostgreSQL.
   - **University Academic Requirement:** Fulfills the requirement to demonstrate substantial, production-quality C++ backend engineering.
