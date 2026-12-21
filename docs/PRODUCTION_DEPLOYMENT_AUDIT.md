# Production Deployment Audit: Shared Table Ledger

**Date:** November 16, 2026  
**Project:** Shared Table Ledger (Mess Management System)  
**Repository:** `https://github.com/mdismail-nub/shared-table-ledger`  
**Frontend Deployment:** Vercel (`*.vercel.app`)  
**Backend:** C++17 / Drogon REST Backend  

---

## Executive Summary

While the application builds and passes all local tests and compiles successfully on Vercel, the production application currently fails to function as an integrated C++ system because **the C++ Drogon backend is not hosted in the cloud, no production PostgreSQL database is connected, and the frontend was not communicating with a live remote C++ REST service**.

This audit details the exact findings across the frontend, backend, database, network, and hosting layers.

---

## 1. Which backend does the deployed frontend actually use?

* **Finding:** The deployed Vercel website currently executes TanStack Start SSR server functions (`src/lib/mess.functions.ts` calling `src/lib/server-storage.server.ts`).
* **Storage Location:** It writes to `/tmp/.data/mess_store.json` inside the ephemeral Vercel Serverless Function instance (`__server.func`), backed by client-side browser local storage (`mess_manager_store`) and IndexedDB.
* **Limitation:** In serverless architectures like AWS Lambda / Vercel Functions, `/tmp` storage is ephemeral. As soon as a serverless container goes cold or is replaced, all newly registered messes, members, meals, and transactions stored in `/tmp` are wiped clean.

---

## 2. Does it communicate with the C++ Drogon server?

* **Finding:** **No.** The deployed Vercel site does not communicate with the C++ Drogon server.
* **Reason:** The C++ Drogon server (`mess_manager_server.exe`) is a native compiled executable that runs locally on Windows (`http://localhost:8080`). Vercel is a Node.js/Edge serverless runtime that cannot compile or execute native C++ binaries.
* **Current Behavior:** The frontend checks `cppApi.isAvailable()`. On remote hosting (`window.location.hostname !== "localhost"`), because no remote `VITE_CPP_API_URL` is configured, it disables C++ calls to avoid Mixed Content errors and falls back to server functions.

---

## 3. Does it fall back to TanStack server functions or local storage?

* **Finding:** **Yes, completely.**
* When loaded on Vercel, `src/lib/api-client.ts` detects that it is running on a remote domain without a remote C++ backend URL.
* All operations (authentication in `auth.tsx`, invitations in `join.tsx`, ledger fetching in `workspace.ts`, and transactions) fall back to TanStack server functions and local storage.
* As noted by the project requirements, **silent fallback to local storage on production is unacceptable** because it disguises server failures, misleads evaluators, and loses persistent records.

---

## 4. Is the C++ backend deployed anywhere?

* **Finding:** **No.** The C++ backend has not yet been deployed to any cloud hosting provider or container platform.
* There is no public HTTPS endpoint for the C++ Drogon API.
* The repository did not include a production Dockerfile or cloud deployment manifest for the C++ backend.

---

## 5. Is the frontend configured with the correct production API URL?

* **Finding:** **No.**
* In `src/lib/api-client.ts`, the backend URL defaulted to `http://localhost:8080` or `process.env["VITE_CPP_API_URL"]`.
* In Vercel Project Settings, `VITE_CPP_API_URL` was not set.
* In Vite, client-side environment variables must be exposed via `import.meta.env.VITE_CPP_API_URL`.

---

## 6. Are authentication and database operations using the intended production database?

* **Finding:** **No.**
* The C++ backend's `DatabaseManager` was operating in standalone file mode using `./data/mess_store.json`.
* PostgreSQL connection string configuration in `backend-cpp/main.cpp` was only read from `./config/config.json`, which was empty or not committed to GitHub.
* `main.cpp` did NOT read `DATABASE_URL` or `POSTGRES_URL` from system environment variables.
* Therefore, no live PostgreSQL database was being populated or queried.

---

## 7. Are any API requests failing because of CORS, HTTPS, environment variables, authentication, or routing?

* **Finding:** **Yes, multiple critical barriers exist:**
  1. **HTTPS / Mixed Content Block:** A production frontend served over `https://*.vercel.app` is blocked by modern browser security policies if it attempts to make unencrypted HTTP requests to `http://...`. The backend MUST have a valid public HTTPS URL.
  2. **CORS Headers Missing on Actual Responses:** In `backend-cpp/middleware/CorsFilter.cpp`, `Access-Control-Allow-Origin` was only added to `OPTIONS` preflight responses. The actual GET, POST, PUT, and DELETE responses did NOT inject CORS headers, meaning cross-origin requests from `*.vercel.app` to a hosted C++ backend would be blocked by browser CORS policy.
  3. **Port Binding in Cloud Environments:** `main.cpp` hardcoded listening on port `8080`. Cloud container platforms (Render, Railway, Fly.io) assign a dynamic port via the `PORT` environment variable (e.g., `PORT=10000`). Failure to bind to `$PORT` causes container deployment health checks to time out.
  4. **Missing Health Check Route:** Neither `/api/health` nor `/health` was registered on the Drogon server. Cloud orchestrators rely on this endpoint to verify container readiness.
  5. **JWT Secret Hardcoding:** `main.cpp` had a fallback JWT secret and did not parse `JWT_SECRET` from environment variables.

---

## 8. Are any production features working only because localhost has local data?

* **Finding:** **Yes.**
  * On localhost, `backend-cpp/build/bin/Release/mess_manager_server.exe` runs alongside the Vite dev server.
  * Local browser storage retains previous admin logins (`admin@mess.com`) and mess data.
  * When opening the site in a fresh incognito window or on Vercel, the site appears empty or fails because the server data does not exist outside the developer's machine.

---

## Conclusion & Architecture Roadmap

To make the application genuinely work in production as required:

```
[ Browser / Client ]
         │
         │  HTTPS REST Requests (VITE_CPP_API_URL)
         ▼
[ C++ Drogon Backend ] ──(Docker Container on Render / Railway / Fly.io)
         │
         │  TCP / SSL Connection (DATABASE_URL)
         ▼
[ PostgreSQL Database ] ──(Neon / Supabase Postgres / Railway Postgres)
```

1. **C++ Drogon Server:** Modernize `main.cpp` to parse `PORT`, `HOST`, `DATABASE_URL`, `JWT_SECRET`, and `CORS_ORIGIN` from environment variables.
2. **CORS:** Ensure all Drogon HTTP responses include `Access-Control-Allow-Origin`, `Access-Control-Allow-Headers`, `Access-Control-Allow-Methods`, and `Access-Control-Allow-Credentials`.
3. **Health Check:** Add `/api/health` and `/health` endpoints.
4. **Containerization:** Create an optimized, multi-stage Linux `Dockerfile` for the C++ backend using CMake, GCC 11/13, and LibPQ.
5. **Frontend Communication:** Update `src/lib/api-client.ts` to require `VITE_CPP_API_URL` in production, display clear user-facing errors if the C++ backend is unreachable, and never silently fall back to local storage.
6. **Deployment & Verification:** Provide complete deployment instructions and verification scripts.
