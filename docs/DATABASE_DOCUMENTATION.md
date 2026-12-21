# Database Documentation — Shared Table Ledger

This document details the relational database design, schema definitions, constraints, indexes, and migration strategy for the **Shared Table Ledger** PostgreSQL database.

---

## 1. Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    MESSES ||--o{ MESS_USER_ROLES : has
    MESSES ||--o{ MEMBERS : contains
    MESSES ||--o{ MEALS : tracks
    MESSES ||--o{ EXPENSES : logs
    MESSES ||--o{ PAYMENTS : records
    MESSES ||--o{ NOTIFICATIONS : sends
    MESSES ||--o{ GUEST_SESSIONS : authorizes

    MEMBERS ||--o{ MEALS : consumes
    MEMBERS ||--o{ EXPENSES : pays_for
    MEMBERS ||--o{ PAYMENTS : deposits
    MEMBERS ||--o{ NOTIFICATIONS : receives

    MESSES {
        varchar(64) id PK
        varchar(255) name
        varchar(255) manager
        text address
        varchar(32) currency
        varchar(32) invite_code UK
        timestamptz created_at
        timestamptz updated_at
    }

    MESS_USER_ROLES {
        varchar(64) id PK
        varchar(64) mess_id FK
        varchar(64) user_id
        varchar(32) role
        timestamptz created_at
    }

    MEMBERS {
        varchar(64) id PK
        varchar(64) mess_id FK
        varchar(64) user_id
        varchar(255) name
        varchar(255) email
        varchar(32) phone
        varchar(64) room_no
        varchar(32) role
        varchar(32) status
        varchar(32) dietary_preference
        text notes
        date joined_date
        date left_date
        timestamptz created_at
        timestamptz updated_at
    }

    MEALS {
        varchar(64) id PK
        varchar(64) mess_id FK
        varchar(64) member_id FK
        date date
        numeric breakfast
        numeric lunch
        numeric dinner
        timestamptz created_at
        timestamptz updated_at
    }

    EXPENSES {
        varchar(64) id PK
        varchar(64) mess_id FK
        date date
        varchar(64) category
        numeric amount
        text description
        varchar(64) payer_id FK
        varchar(32) payment_method
        timestamptz created_at
        timestamptz updated_at
    }

    PAYMENTS {
        varchar(64) id PK
        varchar(64) mess_id FK
        varchar(64) member_id FK
        numeric amount
        date date
        varchar(32) payment_method
        varchar(32) status
        text notes
        timestamptz created_at
        timestamptz updated_at
    }

    NOTIFICATIONS {
        varchar(64) id PK
        varchar(64) mess_id FK
        varchar(64) recipient_id FK
        varchar(64) member_id FK
        varchar(32) type
        varchar(255) title
        text message
        boolean is_read
        varchar(64) idempotency_key UK
        timestamptz created_at
    }

    GUEST_SESSIONS {
        varchar(64) token PK
        varchar(64) mess_id FK
        varchar(64) member_id FK
        varchar(32) role
        timestamptz expires_at
        timestamptz created_at
    }
```

---

## 2. Table Specifications & Constraints

### 2.1 Table: `messes`
Stores the fundamental mess / hostel entity and configuration.
- `id` (`VARCHAR(64)` PRIMARY KEY): Unique mess identifier.
- `name` (`VARCHAR(255)` NOT NULL): Name of the mess.
- `manager` (`VARCHAR(255)` NOT NULL): Name of the primary mess manager.
- `address` (`TEXT`): Physical location.
- `currency` (`VARCHAR(32)` DEFAULT `'BDT (৳)'`): Display currency.
- `invite_code` (`VARCHAR(32)` UNIQUE): High-entropy 6-character joining code.
- `created_at`, `updated_at` (`TIMESTAMPTZ`): Timestamps.

### 2.2 Table: `mess_user_roles`
Authoritative role mappings linking authenticated user credentials to messes.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `user_id` (`VARCHAR(64)` NOT NULL): Identity ID.
- `role` (`VARCHAR(32)` NOT NULL): `'admin'`, `'manager'`, or `'member'`.
- `CONSTRAINT uq_mess_user UNIQUE (mess_id, user_id)`.

### 2.3 Table: `members`
Roster of resident members participating in meal and expense sharing.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `user_id` (`VARCHAR(64)`): Nullable link to user account.
- `name` (`VARCHAR(255)` NOT NULL): Full name.
- `email`, `phone`, `room_no` (`VARCHAR`): Contact & room info.
- `role` (`VARCHAR(32)` DEFAULT `'member'`).
- `status` (`VARCHAR(32)` DEFAULT `'active'`): `'active'`, `'inactive'`, or `'left'`.
- `dietary_preference` (`VARCHAR(32)` DEFAULT `'Halal'`).
- `joined_date` (`DATE` NOT NULL DEFAULT CURRENT_DATE).
- `left_date` (`DATE`): Date member departed.
- **Business Rule:** Members who depart before month-end are exempt from shared household overhead costs after their departure date.

### 2.4 Table: `meals`
Daily meal consumption tallies.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `member_id` (`VARCHAR(64)` REFERENCES `members(id)` ON DELETE CASCADE).
- `date` (`DATE` NOT NULL).
- `breakfast` (`NUMERIC(4,2)` NOT NULL DEFAULT 0.0 CHECK (breakfast >= 0 AND breakfast <= 10)).
- `lunch` (`NUMERIC(4,2)` NOT NULL DEFAULT 0.0 CHECK (lunch >= 0 AND lunch <= 10)).
- `dinner` (`NUMERIC(4,2)` NOT NULL DEFAULT 0.0 CHECK (dinner >= 0 AND dinner <= 10)).
- **Unique Constraint:** `CONSTRAINT uq_meal_entry UNIQUE (mess_id, member_id, date)`. Prevents duplicate meal tallies for the same member on the same date.

### 2.5 Table: `expenses`
Expenditures incurred for mess operations.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `date` (`DATE` NOT NULL).
- `category` (`VARCHAR(64)` NOT NULL): `'Food'`, `'Grocery'`, `'Utilities'`, `'Rent'`, `'Maid'`, `'Wifi'`, `'Cleaning'`, `'Other'`.
- `amount` (`NUMERIC(12,2)` NOT NULL CHECK (amount > 0)).
- `description` (`TEXT`).
- `payer_id` (`VARCHAR(64)` REFERENCES `members(id)` ON DELETE SET NULL).
- `payment_method` (`VARCHAR(32)` DEFAULT `'Cash'`).

### 2.6 Table: `payments`
Financial deposits made by members toward their mess balance.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `member_id` (`VARCHAR(64)` REFERENCES `members(id)` ON DELETE CASCADE).
- `amount` (`NUMERIC(12,2)` NOT NULL CHECK (amount > 0)).
- `date` (`DATE` NOT NULL).
- `payment_method` (`VARCHAR(32)` DEFAULT `'Cash'`).
- `status` (`VARCHAR(32)` DEFAULT `'approved'` CHECK (status IN ('pending', 'approved', 'rejected'))).

### 2.7 Table: `notifications`
System announcements, payment receipts, and balance alerts.
- `id` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `recipient_id` (`VARCHAR(64)` REFERENCES `members(id)` ON DELETE CASCADE).
- `type` (`VARCHAR(32)` NOT NULL): `'alert'`, `'payment'`, `'meal'`, `'info'`.
- `title` (`VARCHAR(255)` NOT NULL).
- `message` (`TEXT` NOT NULL).
- `is_read` (`BOOLEAN` DEFAULT FALSE).
- `idempotency_key` (`VARCHAR(64)` UNIQUE): Prevents duplicate notification delivery.

### 2.8 Table: `guest_sessions`
Revocable, time-bound guest tokens generated from invite codes.
- `token` (`VARCHAR(64)` PRIMARY KEY).
- `mess_id` (`VARCHAR(64)` REFERENCES `messes(id)` ON DELETE CASCADE).
- `member_id` (`VARCHAR(64)` REFERENCES `members(id)` ON DELETE SET NULL).
- `role` (`VARCHAR(32)` DEFAULT `'guest'`).
- `expires_at` (`TIMESTAMPTZ` NOT NULL).
- `created_at` (`TIMESTAMPTZ` DEFAULT CURRENT_TIMESTAMP).

---

## 3. Query Optimization & Indexing

The schema includes targeted composite B-tree indexes to accelerate monthly aggregation queries:

```sql
-- Fast lookup of meals within a specific month for a mess
CREATE INDEX idx_meals_mess_date ON meals(mess_id, date);
CREATE INDEX idx_meals_member_date ON meals(member_id, date);

-- Fast aggregation of food vs household expenses for month calculations
CREATE INDEX idx_expenses_mess_date ON expenses(mess_id, date);
CREATE INDEX idx_expenses_category ON expenses(mess_id, category);

-- Efficient member balance calculations
CREATE INDEX idx_payments_mess_date ON payments(mess_id, date);
CREATE INDEX idx_payments_member ON payments(member_id);

-- Unread notifications filter
CREATE INDEX idx_notifications_recipient ON notifications(recipient_id, is_read);

-- Guest session verification & expiry cleanup
CREATE INDEX idx_guest_sessions_expires ON guest_sessions(expires_at);
```

---

## 4. Migration & Schema Initialization Strategy

1. All schema creation is encapsulated in `backend-cpp/migrations/0001_initial_schema.sql`.
2. When the C++ Drogon server initializes, `DatabaseManager::initialize()` connects to PostgreSQL, creates the `migrations_history` tracking table if absent, and runs pending migrations within a transaction.
3. For local evaluation without a live PostgreSQL server, `DatabaseManager` maintains the identical relational entities in thread-safe in-memory maps and persists them to `backend-cpp/data/store.json`.
