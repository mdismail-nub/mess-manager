# REST API Documentation — Shared Table Ledger C++ Backend

The C++ Drogon backend exposes a high-performance RESTful JSON API. All routes are prefixed with `/api`.

**Base URL:** `http://localhost:8080/api`  
**Data Format:** `application/json` (except CSV export which returns `text/csv`)  
**Authentication Header:** `Authorization: Bearer <jwt_token>` or `X-Guest-Token: <guest_token>`

---

## Table of Contents
1. [Authentication Endpoints](#1-authentication-endpoints)
2. [Workspace Endpoints](#2-workspace-endpoints)
3. [Member Management Endpoints](#3-member-management-endpoints)
4. [Meal Management Endpoints](#4-meal-management-endpoints)
5. [Expense Management Endpoints](#5-expense-management-endpoints)
6. [Payment Management Endpoints](#6-payment-management-endpoints)
7. [Accounting & Ledger Endpoints](#7-accounting--ledger-endpoints)
8. [Notification Endpoints](#8-notification-endpoints)
9. [Report & Export Endpoints](#9-report--export-endpoints)
10. [Settings Endpoints](#10-settings-endpoints)

---

## 1. Authentication Endpoints

### 1.1 Register Administrator
Creates a new mess administrator account, seeds default mess records, and returns the generated user and mess identity.
- **Method:** `POST`
- **Route:** `/api/auth/register`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "manager@mess.com",
  "password": "SecurePassword123!",
  "name": "Tanvir Ahmed",
  "messName": "Dhaka Scholars Hostel",
  "currency": "BDT (৳)"
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "userId": "usr_82f1b4a9",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

### 1.2 Administrator Login
Authenticates an administrator with email and password, returning an access token and session metadata.
- **Method:** `POST`
- **Route:** `/api/auth/login`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "manager@mess.com",
  "password": "SecurePassword123!"
}
```
- **Response (200 OK):**
```json
{
  "userId": "usr_82f1b4a9",
  "email": "manager@mess.com",
  "name": "Tanvir Ahmed",
  "messId": "mess_d93e102f",
  "role": "admin",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "inviteCode": "DK892A",
  "createdAt": "2026-11-15T18:00:00Z"
}
```

### 1.3 Create Guest Session
Validates a 6-digit mess invite code and issues a scoped, expiring guest token.
- **Method:** `POST`
- **Route:** `/api/auth/guest-session`
- **Auth:** Public
- **Request Body:**
```json
{
  "code": "DK892A",
  "memberId": "mem_01"
}
```
- **Response (200 OK):**
```json
{
  "token": "gst_e92bf184a0c829e1...",
  "mess_id": "mess_d93e102f",
  "role": "guest",
  "expires_at": 1794787200
}
```

---

## 2. Workspace Endpoints

### 2.1 Get Full Workspace Payload
Retrieves the comprehensive workspace state for a given calendar month (mess metadata, members, daily meals, expenses, payments, notifications, and balance summary).
- **Method:** `GET`
- **Route:** `/api/workspace?month=YYYY-MM`
- **Auth:** `Bearer Token` or `X-Guest-Token`
- **Response (200 OK):**
```json
{
  "mess": {
    "id": "mess_d93e102f",
    "name": "Dhaka Scholars Hostel",
    "manager": "Tanvir Ahmed",
    "address": "Dhanmondi 27, Dhaka",
    "currency": "BDT (৳)",
    "invite_code": "DK892A"
  },
  "members": [
    {
      "id": "mem_01",
      "mess_id": "mess_d93e102f",
      "name": "Tanvir Ahmed",
      "role": "admin",
      "status": "active",
      "room_no": "301"
    }
  ],
  "meals": [],
  "expenses": [],
  "payments": [],
  "notifications": [],
  "summary": {
    "month": "2026-11",
    "totalMeals": 420.0,
    "totalFoodCost": 21000.0,
    "mealRate": 50.0,
    "totalHouseholdCost": 6000.0,
    "householdPerMember": 1000.0,
    "totalExpenses": 27000.0,
    "totalPayments": 28000.0,
    "netBalance": 1000.0
  }
}
```

### 2.2 Preview Mess by Invite Code
Lightweight endpoint for prospective members or guests looking up a mess before joining.
- **Method:** `GET`
- **Route:** `/api/workspace/preview?code=DK892A`
- **Auth:** Public
- **Response (200 OK):**
```json
{
  "id": "mess_d93e102f",
  "name": "Dhaka Scholars Hostel",
  "manager": "Tanvir Ahmed",
  "address": "Dhanmondi 27, Dhaka",
  "memberCount": 6
}
```

---

## 3. Member Management Endpoints

### 3.1 List Members
- **Method:** `GET`
- **Route:** `/api/members`
- **Auth:** `Bearer Token` / `X-Guest-Token`

### 3.2 Add Member
- **Method:** `POST`
- **Route:** `/api/members`
- **Auth:** `Bearer Token` (Admin only)
- **Request Body:**
```json
{
  "name": "Rafiqul Islam",
  "email": "rafiq@gmail.com",
  "phone": "+8801700000001",
  "room_no": "302",
  "role": "member",
  "dietary_preference": "Halal",
  "notes": "Prefers vegetarian on Fridays"
}
```

### 3.3 Update Member
- **Method:** `PUT`
- **Route:** `/api/members/:id`
- **Auth:** `Bearer Token` (Admin only)

### 3.4 Deactivate / Remove Member
- **Method:** `DELETE`
- **Route:** `/api/members/:id`
- **Auth:** `Bearer Token` (Admin only)

---

## 4. Meal Management Endpoints

### 4.1 Batch Upsert Daily Meals
Allows the mess manager to submit daily meal tallies for multiple members in a single atomic request.
- **Method:** `POST`
- **Route:** `/api/meals/batch`
- **Auth:** `Bearer Token` (Admin only)
- **Request Body:**
```json
{
  "date": "2026-11-15",
  "meals": [
    { "memberId": "mem_01", "breakfast": 1.0, "lunch": 1.0, "dinner": 1.0 },
    { "memberId": "mem_02", "breakfast": 0.0, "lunch": 1.0, "dinner": 1.0 }
  ]
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "updatedCount": 2
}
```

---

## 5. Expense Management Endpoints

### 5.1 Record Expense
- **Method:** `POST`
- **Route:** `/api/expenses`
- **Auth:** `Bearer Token` (Admin only)
- **Request Body:**
```json
{
  "date": "2026-11-15",
  "category": "Food",
  "amount": 2450.00,
  "description": "Daily fish, rice, and vegetable bazaar",
  "payer_id": "mem_01",
  "payment_method": "Cash"
}
```
- **Response (201 Created):**
```json
{
  "success": true,
  "expenseId": "exp_b9104fa2"
}
```

---

## 6. Payment Management Endpoints

### 6.1 Record Member Payment
- **Method:** `POST`
- **Route:** `/api/payments`
- **Auth:** `Bearer Token` (Admin only)
- **Request Body:**
```json
{
  "date": "2026-11-02",
  "member_id": "mem_02",
  "amount": 5000.00,
  "payment_method": "bKash",
  "reference": "TrxID: 9H2K7F81"
}
```

---

## 7. Accounting & Ledger Endpoints

### 7.1 Calculate Month Summary
Returns real-time aggregated figures calculated by the C++ `AccountingEngine`.
- **Method:** `GET`
- **Route:** `/api/accounting/summary?month=2026-11`
- **Auth:** `Bearer Token` / `X-Guest-Token`
- **Response (200 OK):**
```json
{
  "month": "2026-11",
  "totalMeals": 420.0,
  "totalFoodCost": 21000.0,
  "mealRate": 50.0,
  "totalHouseholdCost": 6000.0,
  "householdPerMember": 1000.0,
  "totalExpenses": 27000.0,
  "totalPayments": 28000.0,
  "netBalance": 1000.0
}
```

### 7.2 Get Complete Member Ledger
Returns a breakdown for each individual member detailing their total meals, individual meal cost, shared utility bills, total deposits, and net balance (surplus/due).
- **Method:** `GET`
- **Route:** `/api/accounting/ledger?month=2026-11`
- **Auth:** `Bearer Token` / `X-Guest-Token`
- **Response (200 OK):**
```json
[
  {
    "memberId": "mem_01",
    "memberName": "Tanvir Ahmed",
    "status": "active",
    "roomNo": "301",
    "mealCount": 70.0,
    "mealCost": 3500.0,
    "sharedCost": 1000.0,
    "totalDue": 4500.0,
    "totalPaid": 5000.0,
    "balance": 500.0
  }
]
```

---

## 8. Notification Endpoints

### 8.1 List Notifications
- **Method:** `GET`
- **Route:** `/api/notifications`
- **Auth:** `Bearer Token` / `X-Guest-Token`

### 8.2 Mark as Read
- **Method:** `PUT`
- **Route:** `/api/notifications/:id/read`
- **Auth:** `Bearer Token`

---

## 9. Report & Export Endpoints

### 9.1 Export Monthly Ledger to CSV
Streams an RFC-4180 compliant CSV file with a UTF-8 Byte Order Mark (BOM) and OWASP formula injection protection.
- **Method:** `GET`
- **Route:** `/api/reports/export-csv?month=2026-11`
- **Auth:** `Bearer Token` / `X-Guest-Token`
- **Response (200 OK):**
  - `Content-Type: text/csv; charset=utf-8`
  - `Content-Disposition: attachment; filename="mess-ledger-2026-11.csv"`

---

## 10. Settings Endpoints

### 10.1 Regenerate Invite Code
Creates a new high-entropy 6-digit alphanumeric invite code and invalidates the previous code.
- **Method:** `POST`
- **Route:** `/api/settings/regenerate-invite-code`
- **Auth:** `Bearer Token` (Admin only)
- **Response (200 OK):**
```json
{
  "success": true,
  "inviteCode": "NX74K2"
}
```

---

## HTTP Status Codes & Error Formatting

When an error occurs, the API returns a structured JSON payload:
```json
{
  "error": "Detailed human-readable error description"
}
```

| HTTP Status | Description |
| :--- | :--- |
| **200 OK** | Request processed successfully. |
| **201 Created** | Entity created successfully. |
| **400 Bad Request** | Invalid payload, non-numeric input, or boundary check failure. |
| **401 Unauthorized** | Missing, malformed, or expired JWT/Guest token. |
| **403 Forbidden** | Caller lacks necessary administrative permissions. |
| **404 Not Found** | Target resource or mess entity does not exist. |
| **500 Server Error** | Unexpected internal server error. |
