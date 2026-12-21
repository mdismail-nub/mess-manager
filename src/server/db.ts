import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { generateUuid, hashPassword } from "./auth-crypto.ts";

export interface DbUser {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  mess_id: string;
  role: string;
  created_at: string;
}

export interface DbMess {
  id: string;
  owner_id: string;
  name: string;
  address: string;
  manager: string;
  start_day: number;
  currency: string;
  invite_code: string;
  show_invite_to_members: boolean;
  meal_categories: string[];
  household_categories: string[];
  created_at: string;
}

export interface DbMember {
  id: string;
  mess_id: string;
  user_id: string | null;
  role: "admin" | "member";
  name: string;
  phone: string;
  room: string;
  joined: string;
  status: "active" | "new" | "rejected" | "left";
  tone: string;
  created_at: string;
}

export interface DbMeal {
  id: string;
  mess_id: string;
  member_id: string;
  date: string;
  breakfast: number;
  lunch: number;
  dinner: number;
}

export interface DbExpense {
  id: string;
  mess_id: string;
  date: string;
  type: "meal" | "household";
  category: string;
  description: string;
  amount: number;
  member_id: string | null;
  method: string;
  created_at: string;
}

export interface DbPayment {
  id: string;
  mess_id: string;
  date: string;
  member_id: string;
  amount: number;
  method: string;
  kind: string;
  reference: string;
  created_at: string;
}

export interface DbNotification {
  id: string;
  mess_id: string;
  sender_id: string | null;
  recipient_id: string | null;
  title: string;
  message: string;
  type: "notice" | "reminder" | "alert" | "info";
  created_at: string;
}

export interface DbGuestSession {
  id: string;
  token: string;
  mess_id: string;
  member_id: string | null;
  role: string;
  expires_at: number;
  revoked: boolean;
  created_at: string;
}

export interface DbAuthSession {
  id: string;
  token_hash: string;
  user_id: string;
  mess_id: string;
  member_id: string | null;
  role: string;
  expires_at: number;
  revoked: boolean;
  created_at: string;
}

interface LocalStore {
  users: DbUser[];
  messes: DbMess[];
  members: DbMember[];
  meals: DbMeal[];
  expenses: DbExpense[];
  payments: DbPayment[];
  notifications: DbNotification[];
  guestSessions: DbGuestSession[];
  authSessions: DbAuthSession[];
}

const DEFAULT_MEAL_CATS = [
  "Rice",
  "Vegetables",
  "Fish & meat",
  "Eggs",
  "Cooking oil",
  "Spices",
  "Other food",
];

const DEFAULT_HOUSE_CATS = ["Wi-Fi", "Electricity", "Gas", "Water", "Cleaning", "Other household"];

interface GlobalStoreHolder {
  __MESS_API_STORE__?: { path: string; store: LocalStore } | undefined;
}

function getLocalStorePath(): string {
  if (process.env["DATA_PATH"]) return process.env["DATA_PATH"];
  if (process.env["VERCEL"] || process.env["AWS_LAMBDA_FUNCTION_NAME"]) {
    return path.join("/tmp", ".data", "mess_store_api.json");
  }
  return path.join(process.cwd(), ".data", "mess_store_api.json");
}

function createInitialStore(): LocalStore {
  const isTest = process.env["VITEST"] === "true" || process.env["TEST"] === "true";
  if (isTest) {
    return {
      users: [],
      messes: [],
      members: [],
      meals: [],
      expenses: [],
      payments: [],
      notifications: [],
      guestSessions: [],
      authSessions: [],
    };
  }

  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);
  const currentMonth = nowIso.slice(0, 7);
  const adminUserId = "usr_demo_admin_1";
  const messId = "mess_demo_central_1";
  const adminMemberId = "mem_admin";
  const rahimId = "mem_rahim";
  const tanvirId = "mem_tanvir";

  return {
    users: [
      {
        id: adminUserId,
        email: "admin@mess.com",
        password_hash: hashPassword("password123"),
        name: "Mess Admin",
        mess_id: messId,
        role: "admin",
        created_at: nowIso,
      },
    ],
    messes: [
      {
        id: messId,
        owner_id: adminUserId,
        name: "Dhaka Central Mess",
        address: "Block C, Bashundhara R/A, Dhaka",
        manager: "Mess Admin",
        start_day: 1,
        currency: "BDT (৳)",
        invite_code: "123456",
        show_invite_to_members: true,
        meal_categories: DEFAULT_MEAL_CATS,
        household_categories: DEFAULT_HOUSE_CATS,
        created_at: nowIso,
      },
    ],
    members: [
      {
        id: adminMemberId,
        mess_id: messId,
        user_id: adminUserId,
        role: "admin",
        name: "Mess Admin",
        phone: "01711-000000",
        room: "A-1",
        joined: todayDate,
        status: "active",
        tone: "primary",
        created_at: nowIso,
      },
      {
        id: rahimId,
        mess_id: messId,
        user_id: null,
        role: "member",
        name: "Rahim Uddin",
        phone: "01711-234567",
        room: "A-2",
        joined: todayDate,
        status: "active",
        tone: "mint",
        created_at: nowIso,
      },
      {
        id: tanvirId,
        mess_id: messId,
        user_id: null,
        role: "member",
        name: "Tanvir Hasan",
        phone: "01812-345678",
        room: "B-1",
        joined: todayDate,
        status: "active",
        tone: "peach",
        created_at: nowIso,
      },
    ],
    meals: [
      {
        id: "ml_demo_1",
        mess_id: messId,
        member_id: adminMemberId,
        date: `${currentMonth}-01`,
        breakfast: 1,
        lunch: 1,
        dinner: 1,
      },
      {
        id: "ml_demo_2",
        mess_id: messId,
        member_id: rahimId,
        date: `${currentMonth}-01`,
        breakfast: 1,
        lunch: 1,
        dinner: 1,
      },
      {
        id: "ml_demo_3",
        mess_id: messId,
        member_id: tanvirId,
        date: `${currentMonth}-01`,
        breakfast: 0,
        lunch: 1,
        dinner: 1,
      },
    ],
    expenses: [
      {
        id: "exp_demo_1",
        mess_id: messId,
        date: `${currentMonth}-01`,
        type: "meal",
        category: "Rice",
        description: "Miniket rice & daily bazar",
        amount: 1850,
        member_id: adminMemberId,
        method: "Cash",
        created_at: nowIso,
      },
      {
        id: "exp_demo_2",
        mess_id: messId,
        date: `${currentMonth}-01`,
        type: "household",
        category: "Wi-Fi",
        description: "Monthly fiber internet bill",
        amount: 1200,
        member_id: adminMemberId,
        method: "bKash",
        created_at: nowIso,
      },
    ],
    payments: [
      {
        id: "pay_demo_1",
        mess_id: messId,
        date: `${currentMonth}-01`,
        member_id: adminMemberId,
        amount: 4000,
        method: "Cash",
        kind: "Deposit",
        reference: "Monthly deposit",
        created_at: nowIso,
      },
      {
        id: "pay_demo_2",
        mess_id: messId,
        date: `${currentMonth}-01`,
        member_id: rahimId,
        amount: 3500,
        method: "bKash",
        kind: "Deposit",
        reference: "Monthly deposit",
        created_at: nowIso,
      },
      {
        id: "pay_demo_3",
        mess_id: messId,
        date: `${currentMonth}-01`,
        member_id: tanvirId,
        amount: 3500,
        method: "Nagad",
        kind: "Deposit",
        reference: "Monthly deposit",
        created_at: nowIso,
      },
    ],
    notifications: [
      {
        id: "ntf_demo_1",
        mess_id: messId,
        sender_id: adminMemberId,
        recipient_id: null,
        title: "Welcome to Mess Manager!",
        message:
          "Welcome everyone! You can view meals, bazar records, and monthly balances here anytime.",
        type: "notice",
        created_at: nowIso,
      },
    ],
    guestSessions: [],
    authSessions: [],
  };
}

function readLocalStore(): LocalStore {
  const filePath = getLocalStorePath();
  const holder = globalThis as unknown as GlobalStoreHolder;
  if (holder.__MESS_API_STORE__ && holder.__MESS_API_STORE__.path === filePath) {
    return holder.__MESS_API_STORE__.store;
  }
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<LocalStore>;
      const loaded: LocalStore = {
        users: parsed.users ?? [],
        messes: parsed.messes ?? [],
        members: parsed.members ?? [],
        meals: parsed.meals ?? [],
        expenses: parsed.expenses ?? [],
        payments: parsed.payments ?? [],
        notifications: parsed.notifications ?? [],
        guestSessions: parsed.guestSessions ?? [],
        authSessions: parsed.authSessions ?? [],
      };
      holder.__MESS_API_STORE__ = { path: filePath, store: loaded };
      return loaded;
    }
  } catch {
    // ignore corrupt file and reinitialize
  }
  const initial = createInitialStore();
  holder.__MESS_API_STORE__ = { path: filePath, store: initial };
  if (initial.messes.length > 0) {
    writeLocalStore(initial);
  }
  return initial;
}

function writeLocalStore(store: LocalStore): void {
  const filePath = getLocalStorePath();
  const holder = globalThis as unknown as GlobalStoreHolder;
  holder.__MESS_API_STORE__ = { path: filePath, store };
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(store, null, 2), "utf8");
  } catch {
    // ignore in read-only environments
  }
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let migrationPromise: Promise<void> | null = null;
let pgUnavailable = false;

function getDatabaseUrl(): string | undefined {
  return process.env["DATABASE_URL"] || process.env["POSTGRES_URL"] || undefined;
}

export function isPostgresConfigured(): boolean {
  return Boolean(getDatabaseUrl()) && !pgUnavailable;
}

export async function checkDatabaseStatus(): Promise<"postgresql" | "standalone"> {
  const sql = await getSql();
  return sql ? "postgresql" : "standalone";
}

async function getSql(): Promise<ReturnType<typeof postgres> | null> {
  const url = getDatabaseUrl();
  if (!url || pgUnavailable) return null;

  if (!sqlClient) {
    const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
    sqlClient = postgres(url, {
      ssl: isLocal ? false : "require",
      max: 5,
      idle_timeout: 20,
      connect_timeout: 2,
    });
  }

  try {
    if (!migrationPromise) {
      migrationPromise = runMigrations(sqlClient);
    }
    await migrationPromise;
    return sqlClient;
  } catch (err) {
    console.warn(
      "[DB] PostgreSQL unreachable — falling back to standalone store:",
      err instanceof Error ? err.message : String(err),
    );
    pgUnavailable = true;
    migrationPromise = null;
    try {
      await sqlClient?.end({ timeout: 1 });
    } catch {
      // ignore cleanup error
    }
    sqlClient = null;
    return null;
  }
}

async function runMigrations(sql: ReturnType<typeof postgres>): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS messes (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      owner_id VARCHAR(64) NOT NULL,
      name VARCHAR(80) NOT NULL,
      address VARCHAR(200) NOT NULL DEFAULT '',
      manager VARCHAR(80) NOT NULL DEFAULT '',
      start_day INT NOT NULL DEFAULT 1 CHECK (start_day BETWEEN 1 AND 28),
      currency VARCHAR(20) NOT NULL DEFAULT 'BDT (৳)',
      invite_code CHAR(6) NOT NULL UNIQUE,
      show_invite_to_members BOOLEAN NOT NULL DEFAULT TRUE,
      meal_categories TEXT[] NOT NULL DEFAULT ARRAY['Rice','Vegetables','Fish & meat','Eggs','Cooking oil','Spices','Other food'],
      household_categories TEXT[] NOT NULL DEFAULT ARRAY['Wi-Fi','Electricity','Gas','Water','Cleaning','Other household'],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS mess_members (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      user_id VARCHAR(64),
      role VARCHAR(20) NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
      name VARCHAR(80) NOT NULL,
      phone VARCHAR(30) NOT NULL DEFAULT '',
      room VARCHAR(30) NOT NULL DEFAULT '',
      joined DATE NOT NULL DEFAULT CURRENT_DATE,
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','new','rejected','left')),
      tone VARCHAR(20) NOT NULL DEFAULT 'primary',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mess_members_mess_id ON mess_members(mess_id);

    CREATE TABLE IF NOT EXISTS mess_meals (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) NOT NULL REFERENCES mess_members(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      breakfast NUMERIC NOT NULL DEFAULT 0 CHECK (breakfast >= 0 AND breakfast <= 10),
      lunch NUMERIC NOT NULL DEFAULT 0 CHECK (lunch >= 0 AND lunch <= 10),
      dinner NUMERIC NOT NULL DEFAULT 0 CHECK (dinner >= 0 AND dinner <= 10),
      UNIQUE (mess_id, member_id, date)
    );
    CREATE INDEX IF NOT EXISTS idx_mess_meals_mess_date ON mess_meals(mess_id, date);

    CREATE TABLE IF NOT EXISTS mess_expenses (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      type VARCHAR(20) NOT NULL CHECK (type IN ('meal','household')),
      category VARCHAR(60) NOT NULL,
      description VARCHAR(300) NOT NULL DEFAULT '',
      amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000),
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE SET NULL,
      method VARCHAR(40) NOT NULL DEFAULT 'Cash',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mess_expenses_mess_date ON mess_expenses(mess_id, date);

    CREATE TABLE IF NOT EXISTS payments (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      member_id VARCHAR(64) NOT NULL REFERENCES mess_members(id) ON DELETE CASCADE,
      amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000),
      method VARCHAR(40) NOT NULL DEFAULT 'Cash',
      kind VARCHAR(30) NOT NULL DEFAULT 'Deposit',
      reference VARCHAR(100) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_payments_mess_date ON payments(mess_id, date);

    CREATE TABLE IF NOT EXISTS mess_notifications (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      sender_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE SET NULL,
      recipient_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      title VARCHAR(120) NOT NULL,
      message VARCHAR(1000) NOT NULL,
      type VARCHAR(20) NOT NULL DEFAULT 'notice' CHECK (type IN ('notice','reminder','alert','info')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_mess ON mess_notifications(mess_id);

    CREATE TABLE IF NOT EXISTS mess_guest_sessions (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      token VARCHAR(128) NOT NULL UNIQUE,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'guest' CHECK (role IN ('guest','member')),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_guest_sessions_token ON mess_guest_sessions(token);

    CREATE TABLE IF NOT EXISTS mess_users (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      name VARCHAR(80) NOT NULL,
      mess_id VARCHAR(64) REFERENCES messes(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'admin',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON mess_users(email);

    CREATE TABLE IF NOT EXISTS mess_auth_sessions (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      user_id VARCHAR(64) NOT NULL,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'admin',
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_token_hash ON mess_auth_sessions(token_hash);
  `);
}

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === "string") return val.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "string") return val;
  return new Date().toISOString();
}

function mapMess(row: Record<string, unknown>): DbMess {
  return {
    id: String(row["id"]),
    owner_id: String(row["owner_id"]),
    name: String(row["name"]),
    address: String(row["address"] ?? ""),
    manager: String(row["manager"] ?? ""),
    start_day: Number(row["start_day"] ?? 1),
    currency: String(row["currency"] ?? "BDT (৳)"),
    invite_code: String(row["invite_code"] ?? "").trim(),
    show_invite_to_members: Boolean(row["show_invite_to_members"] ?? true),
    meal_categories: Array.isArray(row["meal_categories"])
      ? (row["meal_categories"] as string[])
      : DEFAULT_MEAL_CATS,
    household_categories: Array.isArray(row["household_categories"])
      ? (row["household_categories"] as string[])
      : DEFAULT_HOUSE_CATS,
    created_at: toIsoTimestamp(row["created_at"]),
  };
}

function monthRange(month: string): { start: string; end: string } {
  const [yStr, mStr] = month.split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const end = `${nextY}-${String(nextM).padStart(2, "0")}-01`;
  return { start, end };
}

export const dbRepo = {
  async getUserByEmail(email: string): Promise<DbUser | null> {
    const clean = email.trim().toLowerCase();
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, email, password_hash, name, mess_id, role, created_at
        FROM mess_users WHERE LOWER(email) = ${clean} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        email: String(r["email"]),
        password_hash: String(r["password_hash"]),
        name: String(r["name"]),
        mess_id: String(r["mess_id"]),
        role: String(r["role"]),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.users.find((u) => u.email.toLowerCase() === clean) ?? null;
  },

  async getUserById(id: string): Promise<DbUser | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, email, password_hash, name, mess_id, role, created_at
        FROM mess_users WHERE id = ${id} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        email: String(r["email"]),
        password_hash: String(r["password_hash"]),
        name: String(r["name"]),
        mess_id: String(r["mess_id"]),
        role: String(r["role"]),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.users.find((u) => u.id === id) ?? null;
  },

  async createUser(user: DbUser): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_users (id, email, password_hash, name, mess_id, role)
        VALUES (${user.id}, ${user.email.trim().toLowerCase()}, ${user.password_hash}, ${user.name}, ${user.mess_id}, ${user.role})
      `;
      return;
    }
    const store = readLocalStore();
    store.users.push({ ...user, email: user.email.trim().toLowerCase() });
    writeLocalStore(store);
  },

  async createMess(
    mess: Omit<DbMess, "meal_categories" | "household_categories"> &
      Partial<Pick<DbMess, "meal_categories" | "household_categories">>,
  ): Promise<DbMess> {
    const full: DbMess = {
      ...mess,
      meal_categories: mess.meal_categories ?? DEFAULT_MEAL_CATS,
      household_categories: mess.household_categories ?? DEFAULT_HOUSE_CATS,
    };
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO messes (id, owner_id, name, address, manager, start_day, currency, invite_code, show_invite_to_members, meal_categories, household_categories)
        VALUES (${full.id}, ${full.owner_id}, ${full.name}, ${full.address}, ${full.manager}, ${full.start_day}, ${full.currency}, ${full.invite_code}, ${full.show_invite_to_members}, ${full.meal_categories}, ${full.household_categories})
      `;
      return full;
    }
    const store = readLocalStore();
    store.messes.push(full);
    writeLocalStore(store);
    return full;
  },

  async getMessById(id: string): Promise<DbMess | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, owner_id, name, address, manager, start_day, currency, TRIM(invite_code) AS invite_code, show_invite_to_members, meal_categories, household_categories, created_at
        FROM messes WHERE id = ${id} LIMIT 1
      `;
      return rows[0] ? mapMess(rows[0] as Record<string, unknown>) : null;
    }
    const store = readLocalStore();
    return store.messes.find((m) => m.id === id) ?? null;
  },

  async getMessByInviteCode(code: string): Promise<DbMess | null> {
    const clean = code.trim();
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, owner_id, name, address, manager, start_day, currency, TRIM(invite_code) AS invite_code, show_invite_to_members, meal_categories, household_categories, created_at
        FROM messes WHERE TRIM(invite_code) = ${clean} LIMIT 1
      `;
      return rows[0] ? mapMess(rows[0] as Record<string, unknown>) : null;
    }
    const store = readLocalStore();
    return store.messes.find((m) => m.invite_code.trim() === clean) ?? null;
  },

  async updateMess(mess: DbMess): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`
        UPDATE messes
        SET name = ${mess.name},
            address = ${mess.address},
            manager = ${mess.manager},
            start_day = ${mess.start_day},
            currency = ${mess.currency},
            show_invite_to_members = ${mess.show_invite_to_members},
            meal_categories = ${mess.meal_categories},
            household_categories = ${mess.household_categories}
        WHERE id = ${mess.id}
      `;
      return;
    }
    const store = readLocalStore();
    const idx = store.messes.findIndex((m) => m.id === mess.id);
    if (idx >= 0) {
      store.messes[idx] = mess;
      writeLocalStore(store);
    }
  },

  async regenerateInviteCode(messId: string, newCode: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`UPDATE messes SET invite_code = ${newCode} WHERE id = ${messId}`;
      return;
    }
    const store = readLocalStore();
    const mess = store.messes.find((m) => m.id === messId);
    if (mess) {
      mess.invite_code = newCode;
      writeLocalStore(store);
    }
  },

  async getMembersByMessId(messId: string): Promise<DbMember[]> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, user_id, role, name, phone, room, joined, status, tone, created_at
        FROM mess_members WHERE mess_id = ${messId} ORDER BY created_at ASC
      `;
      return rows.map((r) => ({
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        user_id: r["user_id"] ? String(r["user_id"]) : null,
        role: (r["role"] as "admin" | "member") || "member",
        name: String(r["name"]),
        phone: String(r["phone"] ?? ""),
        room: String(r["room"] ?? ""),
        joined: toIsoDate(r["joined"]),
        status: (r["status"] as DbMember["status"]) || "active",
        tone: String(r["tone"] ?? "primary"),
        created_at: toIsoTimestamp(r["created_at"]),
      }));
    }
    const store = readLocalStore();
    return store.members.filter((m) => m.mess_id === messId);
  },

  async getMemberById(id: string): Promise<DbMember | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, user_id, role, name, phone, room, joined, status, tone, created_at
        FROM mess_members WHERE id = ${id} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        user_id: r["user_id"] ? String(r["user_id"]) : null,
        role: (r["role"] as "admin" | "member") || "member",
        name: String(r["name"]),
        phone: String(r["phone"] ?? ""),
        room: String(r["room"] ?? ""),
        joined: toIsoDate(r["joined"]),
        status: (r["status"] as DbMember["status"]) || "active",
        tone: String(r["tone"] ?? "primary"),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.members.find((m) => m.id === id) ?? null;
  },

  async addMember(member: DbMember): Promise<DbMember> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_members (id, mess_id, user_id, role, name, phone, room, joined, status, tone)
        VALUES (${member.id}, ${member.mess_id}, ${member.user_id}, ${member.role}, ${member.name}, ${member.phone}, ${member.room}, ${member.joined}, ${member.status}, ${member.tone})
      `;
      return member;
    }
    const store = readLocalStore();
    store.members.push(member);
    writeLocalStore(store);
    return member;
  },

  async updateMemberStatus(id: string, status: DbMember["status"]): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`UPDATE mess_members SET status = ${status} WHERE id = ${id}`;
      return;
    }
    const store = readLocalStore();
    const m = store.members.find((x) => x.id === id);
    if (m) {
      m.status = status;
      writeLocalStore(store);
    }
  },

  async deleteMember(id: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`DELETE FROM mess_members WHERE id = ${id}`;
      return;
    }
    const store = readLocalStore();
    store.members = store.members.filter((m) => m.id !== id);
    store.meals = store.meals.filter((m) => m.member_id !== id);
    store.payments = store.payments.filter((p) => p.member_id !== id);
    writeLocalStore(store);
  },

  async getMealsByMessAndMonth(messId: string, month: string): Promise<DbMeal[]> {
    const { start, end } = monthRange(month);
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, member_id, date, breakfast, lunch, dinner
        FROM mess_meals
        WHERE mess_id = ${messId} AND date >= ${start} AND date < ${end}
        ORDER BY date ASC
      `;
      return rows.map((r) => ({
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        member_id: String(r["member_id"]),
        date: toIsoDate(r["date"]),
        breakfast: Number(r["breakfast"] ?? 0),
        lunch: Number(r["lunch"] ?? 0),
        dinner: Number(r["dinner"] ?? 0),
      }));
    }
    const store = readLocalStore();
    return store.meals.filter((m) => m.mess_id === messId && m.date >= start && m.date < end);
  },

  async upsertMeals(meals: Array<Omit<DbMeal, "id"> & { id?: string }>): Promise<void> {
    const sql = await getSql();
    if (sql) {
      for (const m of meals) {
        const id = m.id || generateUuid();
        await sql`
          INSERT INTO mess_meals (id, mess_id, member_id, date, breakfast, lunch, dinner)
          VALUES (${id}, ${m.mess_id}, ${m.member_id}, ${m.date}, ${m.breakfast}, ${m.lunch}, ${m.dinner})
          ON CONFLICT (mess_id, member_id, date)
          DO UPDATE SET breakfast = EXCLUDED.breakfast, lunch = EXCLUDED.lunch, dinner = EXCLUDED.dinner
        `;
      }
      return;
    }
    const store = readLocalStore();
    for (const m of meals) {
      const idx = store.meals.findIndex(
        (x) => x.mess_id === m.mess_id && x.member_id === m.member_id && x.date === m.date,
      );
      if (idx >= 0) {
        const existing = store.meals[idx]!;
        store.meals[idx] = {
          ...existing,
          breakfast: m.breakfast,
          lunch: m.lunch,
          dinner: m.dinner,
        };
      } else {
        store.meals.push({ ...m, id: m.id || generateUuid() });
      }
    }
    writeLocalStore(store);
  },

  async getExpensesByMessAndMonth(messId: string, month: string): Promise<DbExpense[]> {
    const { start, end } = monthRange(month);
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, date, type, category, description, amount, member_id, method, created_at
        FROM mess_expenses
        WHERE mess_id = ${messId} AND date >= ${start} AND date < ${end}
        ORDER BY date DESC, created_at DESC
      `;
      return rows.map((r) => ({
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        date: toIsoDate(r["date"]),
        type: (r["type"] as "meal" | "household") || "meal",
        category: String(r["category"]),
        description: String(r["description"] ?? ""),
        amount: Number(r["amount"] ?? 0),
        member_id: r["member_id"] ? String(r["member_id"]) : null,
        method: String(r["method"] ?? "Cash"),
        created_at: toIsoTimestamp(r["created_at"]),
      }));
    }
    const store = readLocalStore();
    return store.expenses
      .filter((e) => e.mess_id === messId && e.date >= start && e.date < end)
      .sort((a, b) => b.date.localeCompare(a.date));
  },

  async getExpenseById(id: string): Promise<DbExpense | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, date, type, category, description, amount, member_id, method, created_at
        FROM mess_expenses WHERE id = ${id} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        date: toIsoDate(r["date"]),
        type: (r["type"] as "meal" | "household") || "meal",
        category: String(r["category"]),
        description: String(r["description"] ?? ""),
        amount: Number(r["amount"] ?? 0),
        member_id: r["member_id"] ? String(r["member_id"]) : null,
        method: String(r["method"] ?? "Cash"),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.expenses.find((e) => e.id === id) ?? null;
  },

  async addExpense(expense: DbExpense): Promise<DbExpense> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_expenses (id, mess_id, date, type, category, description, amount, member_id, method)
        VALUES (${expense.id}, ${expense.mess_id}, ${expense.date}, ${expense.type}, ${expense.category}, ${expense.description}, ${expense.amount}, ${expense.member_id}, ${expense.method})
      `;
      return expense;
    }
    const store = readLocalStore();
    store.expenses.unshift(expense);
    writeLocalStore(store);
    return expense;
  },

  async addExpenses(expenses: DbExpense[]): Promise<DbExpense[]> {
    if (expenses.length === 0) return [];
    const sql = await getSql();
    if (sql) {
      await sql.begin(async (tx) => {
        for (const expense of expenses) {
          await tx`
            INSERT INTO mess_expenses (id, mess_id, date, type, category, description, amount, member_id, method)
            VALUES (${expense.id}, ${expense.mess_id}, ${expense.date}, ${expense.type}, ${expense.category}, ${expense.description}, ${expense.amount}, ${expense.member_id}, ${expense.method})
          `;
        }
      });
      return expenses;
    }
    const store = readLocalStore();
    for (let i = expenses.length - 1; i >= 0; i--) {
      store.expenses.unshift(expenses[i]!);
    }
    writeLocalStore(store);
    return expenses;
  },

  async updateExpense(expense: DbExpense): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`
        UPDATE mess_expenses
        SET date = ${expense.date},
            type = ${expense.type},
            category = ${expense.category},
            description = ${expense.description},
            amount = ${expense.amount},
            member_id = ${expense.member_id},
            method = ${expense.method}
        WHERE id = ${expense.id}
      `;
      return;
    }
    const store = readLocalStore();
    const idx = store.expenses.findIndex((e) => e.id === expense.id);
    if (idx >= 0) {
      store.expenses[idx] = expense;
      writeLocalStore(store);
    }
  },

  async deleteExpense(id: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`DELETE FROM mess_expenses WHERE id = ${id}`;
      return;
    }
    const store = readLocalStore();
    store.expenses = store.expenses.filter((e) => e.id !== id);
    writeLocalStore(store);
  },

  async getPaymentsByMessAndMonth(messId: string, month: string): Promise<DbPayment[]> {
    const { start, end } = monthRange(month);
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, date, member_id, amount, method, kind, reference, created_at
        FROM payments
        WHERE mess_id = ${messId} AND date >= ${start} AND date < ${end}
        ORDER BY date DESC, created_at DESC
      `;
      return rows.map((r) => ({
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        date: toIsoDate(r["date"]),
        member_id: String(r["member_id"]),
        amount: Number(r["amount"] ?? 0),
        method: String(r["method"] ?? "Cash"),
        kind: String(r["kind"] ?? "Deposit"),
        reference: String(r["reference"] ?? ""),
        created_at: toIsoTimestamp(r["created_at"]),
      }));
    }
    const store = readLocalStore();
    return store.payments
      .filter((p) => p.mess_id === messId && p.date >= start && p.date < end)
      .sort((a, b) => b.date.localeCompare(a.date));
  },

  async getPaymentById(id: string): Promise<DbPayment | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, date, member_id, amount, method, kind, reference, created_at
        FROM payments WHERE id = ${id} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        date: toIsoDate(r["date"]),
        member_id: String(r["member_id"]),
        amount: Number(r["amount"] ?? 0),
        method: String(r["method"] ?? "Cash"),
        kind: String(r["kind"] ?? "Deposit"),
        reference: String(r["reference"] ?? ""),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.payments.find((p) => p.id === id) ?? null;
  },

  async addPayment(payment: DbPayment): Promise<DbPayment> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO payments (id, mess_id, date, member_id, amount, method, kind, reference)
        VALUES (${payment.id}, ${payment.mess_id}, ${payment.date}, ${payment.member_id}, ${payment.amount}, ${payment.method}, ${payment.kind}, ${payment.reference})
      `;
      return payment;
    }
    const store = readLocalStore();
    store.payments.unshift(payment);
    writeLocalStore(store);
    return payment;
  },

  async addPayments(payments: DbPayment[]): Promise<DbPayment[]> {
    if (payments.length === 0) return [];
    const sql = await getSql();
    if (sql) {
      await sql.begin(async (tx) => {
        for (const payment of payments) {
          await tx`
            INSERT INTO payments (id, mess_id, date, member_id, amount, method, kind, reference)
            VALUES (${payment.id}, ${payment.mess_id}, ${payment.date}, ${payment.member_id}, ${payment.amount}, ${payment.method}, ${payment.kind}, ${payment.reference})
          `;
        }
      });
      return payments;
    }
    const store = readLocalStore();
    for (let i = payments.length - 1; i >= 0; i--) {
      store.payments.unshift(payments[i]!);
    }
    writeLocalStore(store);
    return payments;
  },

  async deletePayment(id: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`DELETE FROM payments WHERE id = ${id}`;
      return;
    }
    const store = readLocalStore();
    store.payments = store.payments.filter((p) => p.id !== id);
    writeLocalStore(store);
  },

  async getNotifications(
    messId: string,
    memberId: string | undefined,
    isAdmin: boolean,
  ): Promise<DbNotification[]> {
    const sql = await getSql();
    if (sql) {
      const rows = memberId
        ? await sql`
            SELECT id, mess_id, sender_id, recipient_id, title, message, type, created_at
            FROM mess_notifications
            WHERE mess_id = ${messId} AND (recipient_id = ${memberId} OR sender_id = ${memberId} OR recipient_id IS NULL)
            ORDER BY created_at DESC
          `
        : isAdmin
          ? await sql`
              SELECT id, mess_id, sender_id, recipient_id, title, message, type, created_at
              FROM mess_notifications
              WHERE mess_id = ${messId}
              ORDER BY created_at DESC
            `
          : await sql`
              SELECT id, mess_id, sender_id, recipient_id, title, message, type, created_at
              FROM mess_notifications
              WHERE mess_id = ${messId} AND recipient_id IS NULL
              ORDER BY created_at DESC
            `;
      return rows.map((r) => ({
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        sender_id: r["sender_id"] ? String(r["sender_id"]) : null,
        recipient_id: r["recipient_id"] ? String(r["recipient_id"]) : null,
        title: String(r["title"]),
        message: String(r["message"]),
        type: (r["type"] as DbNotification["type"]) || "notice",
        created_at: toIsoTimestamp(r["created_at"]),
      }));
    }
    const store = readLocalStore();
    return store.notifications
      .filter((n) => {
        if (n.mess_id !== messId) return false;
        if (isAdmin || !n.recipient_id) return true;
        if (memberId && (n.recipient_id === memberId || n.sender_id === memberId)) return true;
        return false;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async getNotificationById(id: string): Promise<DbNotification | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, mess_id, sender_id, recipient_id, title, message, type, created_at
        FROM mess_notifications WHERE id = ${id} LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        mess_id: String(r["mess_id"]),
        sender_id: r["sender_id"] ? String(r["sender_id"]) : null,
        recipient_id: r["recipient_id"] ? String(r["recipient_id"]) : null,
        title: String(r["title"]),
        message: String(r["message"]),
        type: (r["type"] as DbNotification["type"]) || "notice",
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.notifications.find((n) => n.id === id) ?? null;
  },

  async addNotification(notif: DbNotification): Promise<DbNotification> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_notifications (id, mess_id, sender_id, recipient_id, title, message, type)
        VALUES (${notif.id}, ${notif.mess_id}, ${notif.sender_id}, ${notif.recipient_id}, ${notif.title}, ${notif.message}, ${notif.type})
      `;
      return notif;
    }
    const store = readLocalStore();
    store.notifications.unshift(notif);
    writeLocalStore(store);
    return notif;
  },

  async deleteNotification(id: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`DELETE FROM mess_notifications WHERE id = ${id}`;
      return;
    }
    const store = readLocalStore();
    store.notifications = store.notifications.filter((n) => n.id !== id);
    writeLocalStore(store);
  },

  async createGuestSession(session: DbGuestSession): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_guest_sessions (id, token, mess_id, member_id, role, expires_at)
        VALUES (${session.id}, ${session.token}, ${session.mess_id}, ${session.member_id}, ${session.role}, to_timestamp(${session.expires_at}))
      `;
      return;
    }
    const store = readLocalStore();
    store.guestSessions.push(session);
    writeLocalStore(store);
  },

  async getGuestSession(token: string): Promise<DbGuestSession | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, token, mess_id, member_id, role, EXTRACT(EPOCH FROM expires_at)::bigint AS expires_at_epoch, revoked, created_at
        FROM mess_guest_sessions
        WHERE token = ${token} AND revoked = FALSE AND expires_at > NOW()
        LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        token: String(r["token"]),
        mess_id: String(r["mess_id"]),
        member_id: r["member_id"] ? String(r["member_id"]) : null,
        role: String(r["role"] ?? "guest"),
        expires_at: Number(r["expires_at_epoch"] ?? 0),
        revoked: Boolean(r["revoked"] ?? false),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    const now = Math.floor(Date.now() / 1000);
    return (
      store.guestSessions.find((s) => s.token === token && !s.revoked && s.expires_at > now) ?? null
    );
  },

  async createAuthSession(session: DbAuthSession): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`
        INSERT INTO mess_auth_sessions (id, token_hash, user_id, mess_id, member_id, role, expires_at)
        VALUES (${session.id}, ${session.token_hash}, ${session.user_id}, ${session.mess_id}, ${session.member_id}, ${session.role}, to_timestamp(${session.expires_at}))
      `;
      return;
    }
    const store = readLocalStore();
    store.authSessions.push(session);
    writeLocalStore(store);
  },

  async getAuthSessionByTokenHash(tokenHash: string): Promise<DbAuthSession | null> {
    const sql = await getSql();
    if (sql) {
      const rows = await sql`
        SELECT id, token_hash, user_id, mess_id, member_id, role, EXTRACT(EPOCH FROM expires_at)::bigint AS expires_at_epoch, revoked, created_at
        FROM mess_auth_sessions
        WHERE token_hash = ${tokenHash}
        LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        id: String(r["id"]),
        token_hash: String(r["token_hash"]),
        user_id: String(r["user_id"]),
        mess_id: String(r["mess_id"]),
        member_id: r["member_id"] ? String(r["member_id"]) : null,
        role: String(r["role"] ?? "admin"),
        expires_at: Number(r["expires_at_epoch"] ?? 0),
        revoked: Boolean(r["revoked"] ?? false),
        created_at: toIsoTimestamp(r["created_at"]),
      };
    }
    const store = readLocalStore();
    return store.authSessions.find((s) => s.token_hash === tokenHash) ?? null;
  },

  async revokeSessionByToken(token: string, tokenHash: string): Promise<void> {
    const sql = await getSql();
    if (sql) {
      await sql`UPDATE mess_auth_sessions SET revoked = TRUE WHERE token_hash = ${tokenHash}`;
      await sql`UPDATE mess_guest_sessions SET revoked = TRUE WHERE token = ${token}`;
      return;
    }
    const store = readLocalStore();
    let dirty = false;
    for (const s of store.authSessions) {
      if (s.token_hash === tokenHash) {
        s.revoked = true;
        dirty = true;
      }
    }
    for (const s of store.guestSessions) {
      if (s.token === token) {
        s.revoked = true;
        dirty = true;
      }
    }
    if (dirty) writeLocalStore(store);
  },
};
