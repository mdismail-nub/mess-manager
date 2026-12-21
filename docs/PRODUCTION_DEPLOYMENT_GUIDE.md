# Complete Production Deployment Guide: Shared Table Ledger

**Project:** Shared Table Ledger (Mess Management System)  
**Repository:** `https://github.com/mdismail-nub/shared-table-ledger`  
**Frontend Platform:** Vercel  
**Backend Platform:** Docker on Render / Railway / Fly.io / VPS  
**Database Platform:** PostgreSQL (Neon, Supabase, Render, or Railway)  

---

## 1. System Architecture Overview

In production, the application operates as a decoupled, multi-tier cloud service:

```
┌──────────────────────────────────────────────┐
│          CLIENT TIER (Web Browser)           │
│   Users, Admins, & Members across devices    │
└──────────────────────┬───────────────────────┘
                       │ HTTPS (TLS 1.3)
                       ▼
┌──────────────────────────────────────────────┐
│           FRONTEND TIER (Vercel)             │
│   React 19 + TanStack Start (SSR & Assets)   │
│   Domain: https://your-app.vercel.app        │
└──────────────────────┬───────────────────────┘
                       │ HTTPS REST API requests
                       │ Bearer JWT / Guest Token
                       ▼
┌──────────────────────────────────────────────┐
│        BACKEND TIER (C++ Drogon Docker)      │
│   Modern C++17 / Drogon REST Framework       │
│   Domain: https://your-backend.onrender.com  │
│   Endpoints: /api/auth, /api/workspace, etc. │
└──────────────────────┬───────────────────────┘
                       │ TCP / TLS (Port 5432)
                       ▼
┌──────────────────────────────────────────────┐
│           DATA TIER (PostgreSQL 15+)         │
│   Managed Database (Neon / Supabase)         │
│   Persistent tables: messes, members, meals, │
│   expenses, payments, notifications, users   │
└──────────────────────────────────────────────┘
```

---

## 2. Step 1: Provision the Production PostgreSQL Database

You need a managed cloud PostgreSQL database. Free tiers from **Neon**, **Supabase**, or **Render** work out of the box.

### Recommended: Neon Postgres (Fast, Serverless, Free)
1. Go to [https://neon.tech](https://neon.tech) and create an account.
2. Click **Create Project** → Name: `shared-table-ledger`.
3. In the project dashboard, copy the **Connection string**:
   ```
   postgresql://user:password@ep-cool-fog-123456.us-east-2.aws.neon.tech/neondb?sslmode=require
   ```
4. Keep this connection string ready for Step 2.

---

## 3. Step 2: Deploy the C++ Drogon Backend

The repository includes a production-ready `backend-cpp/Dockerfile` with multi-stage compilation.

### Deploying to Render:
1. Sign in to [https://dashboard.render.com](https://dashboard.render.com).
2. Click **New +** → **Web Service**.
3. Connect your GitHub repository: `mdismail-nub/shared-table-ledger`.
4. Configure service parameters:
   * **Name:** `mess-manager-backend`
   * **Region:** Singapore / Frankfurt / Oregon (nearest to you)
   * **Branch:** `main`
   * **Root Directory:** `backend-cpp`
   * **Environment:** `Docker`
   * **Dockerfile Path:** `Dockerfile` (or `./Dockerfile`)
   * **Instance Type:** `Free`
5. Configure Environment Variables:
   * `PORT`: `10000` (Render defaults web services to port 10000)
   * `DATABASE_URL`: *(Your PostgreSQL connection string from Step 1)*
   * `JWT_SECRET`: *(A secure 32+ character string, e.g., `mess_jwt_prod_99f2b8a4d71e35c8290ab615`)*
   * `CORS_ORIGIN`: `*` (or your Vercel URL `https://your-mess.vercel.app`)
6. Click **Deploy Web Service**.
7. Wait 2–3 minutes for the Docker container to build.
8. Once live, Render displays your public HTTPS URL:
   `https://mess-manager-backend.onrender.com`

---

## 4. Step 3: Verify the Backend Health Endpoint

Before configuring the frontend, verify that your C++ Drogon server is alive and connected to PostgreSQL.

Run the following command in PowerShell or terminal (replace with your backend URL):

```bash
curl https://mess-manager-backend.onrender.com/api/health
```

Expected JSON response:
```json
{
  "database": "postgresql_connected",
  "framework": "Modern C++17 / Drogon REST Framework",
  "service": "mess_manager_cpp_backend",
  "status": "healthy",
  "uptime_seconds": 45,
  "version": "1.0.0"
}
```

If you receive this response with `"status": "healthy"`, your C++ backend is fully operational!

---

## 5. Step 4: Configure Vercel Frontend Environment Variables

1. Go to the [Vercel Dashboard](https://vercel.com/dashboard).
2. Open your project: `shared-table-ledger` (or your imported project).
3. Navigate to **Settings** → **Environment Variables**.
4. Add the following variable:
   * **Key:** `VITE_CPP_API_URL`
   * **Value:** `https://mess-manager-backend.onrender.com` *(Your C++ backend URL from Step 2, without a trailing slash)*
   * **Environments:** Check **Production**, **Preview**, and **Development**.
5. *(Optional)* If using Supabase auth as an alternative identity provider:
   * `VITE_SUPABASE_URL`: `https://your-project.supabase.co`
   * `VITE_SUPABASE_PUBLISHABLE_KEY`: `sb_publishable_your_key`
6. Click **Save**.

---

## 6. Step 5: Redeploy the Frontend on Vercel

Because `VITE_*` environment variables are injected at Vite build time, you **must trigger a fresh build** after setting `VITE_CPP_API_URL`:

1. In the Vercel project dashboard, go to the **Deployments** tab.
2. Click the three dots `...` next to the latest deployment → **Redeploy**.
3. Check **"Redeploy with existing build cache"** = OFF (or simply push a new commit to GitHub).
4. Wait ~45 seconds for the Vercel build to complete.
5. Visit your live production URL (e.g. `https://shared-table-ledger.vercel.app`).

---

## 7. Step 6: Verify Production Features End-to-End

Test each critical feature directly on the live production website:

### 1. Admin Registration:
* Navigate to `/auth`.
* Fill out the Sign Up form (Manager Name, Mess Name, Email, Password, Currency).
* Click **Create Mess Account**.
* **Verification:** The page should display `Admin account created!`, receive an invite code (e.g., `482915`), and navigate to `/dashboard`.
* In C++ logs: you should see `POST /api/auth/register` and `POST /api/auth/login` returning HTTP 200/201.

### 2. Member Invitation & Joining:
* Copy the 6-digit invite code or invite link from the dashboard.
* Open an **Incognito / Private** window.
* Go to `/join` and enter the 6-digit code.
* Click **Find Mess**.
* **Verification:** The mess name, manager name, and existing member count appear immediately via `GET /api/workspace/preview/:code`.
* Select "I'm a new member", enter a name (e.g. "Tanvir Ahmed"), and click **Join Mess**.
* Member is saved via `POST /api/members` and authenticated with a guest token.

### 3. Record Meals & Expenses:
* In the member or admin dashboard:
* Go to **Meals** (`/meals`), enter breakfast/lunch/dinner counts, and click Save.
* Go to **Expenses** (`/expenses`), click **Add Expense**, select category, amount, and payer.
* **Verification:** Refresh the browser page (`Ctrl+F5`). All saved records persist because they are stored in the PostgreSQL database via C++ Drogon.

### 4. Accounting & Summary Generation:
* Go to **Accounts** (`/accounts`).
* Verify that the meal rate is calculated dynamically from `Total Food Cost / Total Meals`.
* Verify individual member balances:
  $$\text{Balance} = \text{Deposit} - (\text{Meals} \times \text{Meal Rate} + \text{Shared Household Utilities})$$
* Go to **Reports** (`/reports`) and click **Export CSV**. Confirm Excel/CSV download works properly.

---

## 8. Summary of All Environment Variables

### Backend Environment Variables (Configured on Render / Railway):
| Variable | Example Value | Purpose |
|---|---|---|
| `PORT` | `10000` | Port for the HTTP Drogon server |
| `HOST` | `0.0.0.0` | Bind IP address inside container |
| `DATABASE_URL` | `postgresql://user:pass@host:5432/db?sslmode=require` | Persistent PostgreSQL database |
| `JWT_SECRET` | `mess_jwt_prod_99f2b8a4d71e35c8290ab615` | Secret key for signing authorization tokens |
| `CORS_ORIGIN` | `https://shared-table-ledger.vercel.app` | Restricts API access to your Vercel domain |
| `DATA_PATH` | `/app/data/mess_store.json` | Persistent local backup path |

### Frontend Environment Variables (Configured on Vercel):
| Variable | Example Value | Purpose |
|---|---|---|
| `VITE_CPP_API_URL` | `https://mess-manager-backend.onrender.com` | Public HTTPS URL of the C++ Drogon backend |
| `VITE_SUPABASE_URL` | *(Optional)* | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | *(Optional)* | Supabase anon key |

---

## 9. Common Production Pitfalls & Solutions

1. **"Production C++ Drogon backend URL (VITE_CPP_API_URL) is not configured" toast:**
   * **Cause:** `VITE_CPP_API_URL` was not added to Vercel, or the app was not redeployed after adding it.
   * **Fix:** Add `VITE_CPP_API_URL` in Vercel settings and trigger a Redeploy.

2. **Mixed Content Error (`Blocked loading mixed active content`):**
   * **Cause:** `VITE_CPP_API_URL` was set with `http://` instead of `https://`.
   * **Fix:** Always use `https://...` for your backend URL in production.

3. **502 Bad Gateway on Render:**
   * **Cause:** Drogon is listening on port 8080, but Render is forwarding to port 10000.
   * **Fix:** Set environment variable `PORT=10000` on Render. Our updated `main.cpp` automatically respects `$PORT`.
