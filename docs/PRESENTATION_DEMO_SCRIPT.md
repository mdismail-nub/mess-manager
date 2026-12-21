# University Presentation & Live Demonstration Script

**Project:** Shared Table Ledger (Mess Management System)  
**Total Allocated Presentation Time:** 15–20 Minutes (including 5–7 min live demo and faculty Q&A)  

---

## 1. Presentation Outline & Speaker Transitions

| Section | Duration | Speaker / Role | Key Topic / Slide Focus |
| :--- | :---: | :--- | :--- |
| **1. Introduction & Problem Statement** | 2 min | Role 1 (Frontend/Team Lead) | Pen-and-paper mess ledger disputes, calculation complexity. |
| **2. Architecture & Technology Stack** | 2 min | Role 2 (C++ API / Architecture) | Decoupled React PWA + C++ Drogon REST + PostgreSQL. |
| **3. C++ Accounting Engine Math** | 2 min | Role 3 (Accounting Lead) | Meal rate formula, household bills, zero division guards. |
| **4. Database & Persistence Layer** | 2 min | Role 4 (Database Lead) | PostgreSQL schema, unique meal constraint, ACID storage. |
| **5. Security & Cryptography** | 2 min | Role 5 (Security Lead) | HMAC-SHA256 JWT, guest invite tokens, CSV formula defense. |
| **6. Live Application Demonstration** | 6 min | All Team Members | Live walkthrough in browser & terminal (Script below). |
| **7. Testing, Verification & Conclusion** | 2 min | Role 6 (QA Lead) | 100% green test suites, performance comparison, conclusion. |
| **8. Faculty Q&A / Viva Defense** | 5 min | All Team Members | Answering faculty cross-examination questions. |

---

## 2. Step-by-Step Live Demonstration Script

### Step 1: Open Terminal & Run C++ Automated Tests
- **Action:** Open PowerShell in `e:\mess manager`.
- **Command:**
  ```powershell
  .\backend-cpp\build\bin\Release\mess_manager_tests.exe
  ```
- **What to Say (Role 6 / QA Lead):**
  > *"Before showing the web interface, we want to prove the mathematical correctness of our C++ backend. Here we run our standalone C++ unit test runner. As you can see, 7 comprehensive test suites verify standard meal rates, zero-meal edge cases, utility allocations, multi-member monthly ledgers, CSV formula sanitization, and cryptographic JWT verification—with 100% passing assertions."*

---

### Step 2: Show the Active Application Servers
- **Action:** Show the two active background processes or explain:
  - C++ Server listening on `http://localhost:8080`
  - React Vite Server listening on `http://localhost:3000` (with `/api` proxy)
- **What to Say (Role 2 / API Lead):**
  > *"Our C++ backend runs as a compiled native binary listening on port 8080. The React client runs on port 3000. Through Vite's reverse-proxy, frontend calls to `/api` route seamlessly into Drogon without browser CORS conflicts."*

---

### Step 3: Open the Web Application & Register a Mess
- **Action:** Open Chrome or Edge and navigate to `http://localhost:3000`.
- **What to Do:**
  1. Click **Get Started** or **Admin Sign In**.
  2. Switch to the **Sign Up** tab.
  3. Fill in:
     - Name: `Tanvir Ahmed`
     - Email: `admin@mess.com`
     - Password: `Password123!`
     - Mess Name: `Dhaka University Mess`
     - Currency: `BDT (৳)`
  4. Click **Create Admin Account**.
- **What to Say (Role 1 / Frontend Lead):**
  > *"Here we register an administrator. The React form sends a POST request with JSON to `/api/auth/register` on the C++ server. The backend creates the user record, salts and hashes the password with SHA-256, initializes the mess with a unique 6-digit invite code, and returns an HMAC-SHA256 JWT."*

---

### Step 4: Add a Resident Member
- **Action:**
  1. In the sidebar, click **Members**.
  2. Click **+ Add Member**.
  3. Fill in:
     - Full Name: `Rafiqul Islam`
     - Phone: `01711111111`
     - Room: `204`
     - Dietary: `Halal`
  4. Click **Save Member**.
- **What to Say (Role 4 / Database Lead):**
  > *"When the admin adds a member, `MemberController` validates the phone and room number, and inserts the record into PostgreSQL. Notice how the member list reactively updates in the UI."*

---

### Step 5: Record a Food Bazaar Expense
- **Action:**
  1. In the sidebar, click **Expenses**.
  2. Click **+ Add Expense**.
  3. Fill in:
     - Date: Today
     - Category: `Fish & meat`
     - Amount: `2500`
     - Description: `Daily fish, rice, and vegetable bazaar`
     - Payer: `Tanvir Ahmed`
  4. Click **Record Expense**.
- **What to Say (Role 3 / Accounting Lead):**
  > *"We just logged a 2,500 BDT food expense. Notice that in our system, expenses are categorized into 'meal' (food/bazaar) and 'household' (utilities/rent). Only food expenses influence the meal rate. Household overhead is allocated equally across active members."*

---

### Step 6: Record Daily Meals
- **Action:**
  1. In the sidebar, click **Meals**.
  2. For Tanvir Ahmed, enter: Breakfast: `1`, Lunch: `1`, Dinner: `1` (Total = `3.0`).
  3. For Rafiqul Islam, enter: Breakfast: `0`, Lunch: `1`, Dinner: `1` (Total = `2.0`).
  4. Click **Save Meals**.
- **What to Say (Role 3 / Accounting Lead):**
  > *"We record daily meals per member. The total meals consumed today is $3 + 2 = 5$ meals. Our database enforces a unique constraint on `(member_id, date)` so that duplicate meal records cannot be accidentally created for the same date."*

---

### Step 7: View Live Dashboard & Calculated Meal Rate
- **Action:** Click **Dashboard** in the sidebar.
- **Point to the Cards:**
  - Total Monthly Expenses: `৳2,500.00`
  - Total Meals: `5.0`
  - Current Meal Rate: `৳500.00` ($2500 \div 5.0 = 500.0$)
- **What to Say (Role 3 / Accounting Lead):**
  > *"Notice how the dashboard immediately computes the dynamic meal rate in real time. The 2,500 BDT expense divided by 5 total meals yields a meal rate of exactly 500.00 BDT. This arithmetic is executed directly by our C++ `AccountingEngine`."*

---

### Step 8: Record Member Deposit & View Net Settlement Ledger
- **Action:**
  1. Click **Deposits** $\to$ **+ Record Deposit**.
  2. Member: `Tanvir Ahmed`, Amount: `3000`, Method: `bKash`. Click **Save Deposit**.
  3. Click **Accounts** (or **Ledger**) in the sidebar.
- **Show the Table:**
  - **Tanvir Ahmed:** Consumed 3 meals $\times$ 500 = 1500 due. Paid 3000. **Balance = +৳1,500.00 (Surplus credit)**.
  - **Rafiqul Islam:** Consumed 2 meals $\times$ 500 = 1000 due. Paid 0. **Balance = -৳1,000.00 (Deficit owed)**.
- **What to Say (Role 1 / Frontend Lead):**
  > *"This is the heart of mess accounting. Tanvir paid 3,000 BDT and consumed 1,500 BDT worth of food, giving him a 1,500 BDT positive balance. Rafiqul consumed 1,000 BDT of food but has not made a deposit, showing a 1,000 BDT debt. Every member can see exactly how their balance was derived."*

---

### Step 9: Export Audit CSV & Demonstrate OWASP Sanitization
- **Action:**
  1. Click **Reports** $\to$ **Export Ledger CSV**.
  2. Open the downloaded CSV file in Notepad.
  3. Point out the header and first bytes:
     - Starts with UTF-8 BOM (`\xEF\xBB\xBF`) for correct Excel rendering.
     - Text cells are quoted (`"Tanvir Ahmed"`).
- **What to Say (Role 5 / Security Lead):**
  > *"When exporting financial reports, security is paramount. In `CsvHelper.cpp`, we implemented OWASP CSV formula injection defense. If a user entered a name or note starting with `=`, `+`, or `-`, our backend automatically prepends an apostrophe (`'`), preventing malicious spreadsheet macros from executing when opened in Microsoft Excel."*

---

## 3. Emergency Backup Procedures During Demo

| Scenario | Immediate Fix Command | Explanation to Faculty |
| :--- | :--- | :--- |
| **Port 3000 refused** | In terminal: `npm run dev` | *"Restarting the Vite development server on port 3000."* |
| **Port 8080 refused** | In terminal: `cd backend-cpp; .\build\bin\Release\mess_manager_server.exe` | *"Re-launching the native C++ Drogon server binary."* |
| **Browser cache stale** | Press `Ctrl + Shift + R` (Hard Reload) | *"Clearing client browser cache to force TanStack query reload."* |
