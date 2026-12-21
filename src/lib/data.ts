import { createContext, useContext } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/integrations/supabase/client";
import { apiClient, isNetworkOrConnectionError } from "./api-client";
import { buildLedger, mealRate } from "./accounting";
import type { Tone } from "@/components/app/ui";
import {
  getAdminSession,
  setAdminSession,
  clearAdminSession,
  ADMIN_SESSION_KEY,
  getMessDataById,
  getMessDataByCode,
  getStoredMess,
  addMemberToStore,
  updateMemberStatusInStore,
  deleteMemberFromStore,
  addExpenseToStore,
  updateExpenseInStore,
  deleteExpenseFromStore,
  addPaymentToStore,
  deletePaymentFromStore,
  upsertMealInStore,
  addNotificationToStore,
  deleteNotificationFromStore,
  updateMessSettingsInStore,
  mergeServerMonthIntoStore,
} from "./mess-store";
import {
  enqueueSyncOperation,
  cancelPendingOperationsForEntity,
  isEntityPendingSync,
  cacheWorkspaceToIndexedDB,
} from "./offline-db";
import { executePendingSync, registerBackgroundSync } from "./offline-sync";

export type MemberStatus = "active" | "new" | "rejected" | "left";

export type Member = {
  id: string;
  user_id: string | null;
  role: "admin" | "member";
  name: string;
  phone: string;
  room: string;
  joined: string;
  status: MemberStatus;
  tone: Tone;
};

export function canMemberMessage(status: MemberStatus): boolean {
  return status === "active";
}

export type Meal = {
  id: string;
  member_id: string;
  date: string;
  breakfast: number;
  lunch: number;
  dinner: number;
};

export type Expense = {
  id: string;
  date: string;
  type: "meal" | "household";
  category: string;
  description: string;
  amount: number;
  member_id: string | null;
  method: string;
  created_at: string;
};

export type Payment = {
  id: string;
  date: string;
  member_id: string;
  amount: number;
  method: string;
  kind: string;
  reference: string;
  created_at: string;
};

export type Mess = {
  id: string;
  owner_id: string;
  name: string;
  address: string;
  manager: string;
  start_day: number;
  currency: string;
  show_invite_to_members: boolean;
  meal_categories: string[];
  household_categories: string[];
  invite_code?: string | undefined;
};

export type Summary = {
  food: number;
  household: number;
  total_meals: number;
  deposits: number;
  active_members: number;
};

export type NotificationItem = {
  id: string;
  mess_id?: string;
  sender_id?: string | null;
  recipient_id?: string | null;
  title: string;
  message: string;
  type: "notice" | "reminder" | "alert" | "info";
  created_at: string;
};

export type MemberSession = {
  messId: string;
  code: string;
  memberId: string | null;
  memberName: string;
  messName?: string | undefined;
  token?: string | undefined;
};

export const MEMBER_SESSION_KEY = "mm_member_session";

export function getMemberSession(): MemberSession | null {
  if (typeof window === "undefined") return null;
  const raw =
    localStorage.getItem(MEMBER_SESSION_KEY) || sessionStorage.getItem(MEMBER_SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setMemberSession(session: MemberSession) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(session);
  localStorage.setItem(MEMBER_SESSION_KEY, serialized);
  sessionStorage.setItem(MEMBER_SESSION_KEY, serialized);
  try {
    localStorage.removeItem(ADMIN_SESSION_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function clearMemberSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(MEMBER_SESSION_KEY);
  sessionStorage.removeItem(MEMBER_SESSION_KEY);
}

export function broadcastWorkspaceSync(messId?: string) {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel("mess_workspace_sync");
    channel.postMessage({ messId: messId ?? null, ts: Date.now() });
    channel.close();
  } catch {
    // ignore
  }
}

export const MESS_COLUMNS =
  "id, owner_id, name, address, manager, start_day, currency, show_invite_to_members, meal_categories, household_categories";

/* ---------- month ---------- */
let activeAccountingMonth: string | null = null;
export function setActiveAccountingMonth(month: string) {
  if (/^\d{4}-\d{2}$/.test(month)) {
    activeAccountingMonth = month;
  }
}

export const MonthContext = createContext<{ month: string; setMonth: (m: string) => void }>({
  month: currentMonth(),
  setMonth: () => {},
});
export const useMonth = () => useContext(MonthContext);
export function currentMonth() {
  return formatLocalDate(new Date()).slice(0, 7);
}
export const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  return { start: `${m}-01`, end: `${next}-01` };
};
export const monthLabel = (m: string, short = false) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-US", {
    month: short ? "short" : "long",
    year: short ? undefined : "numeric",
  });
export const recentMonths = (n = 12) => {
  const d = new Date();
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
  });
};
export function formatLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const today = () => formatLocalDate(new Date());

export const shortMonthYear = (m: string) => {
  const parts = m.split("-").map(Number);
  const y = parts[0] ?? new Date().getFullYear();
  const mo = parts[1] ?? 1;
  const d = new Date(y, mo - 1, 1);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
};

const num = <T extends Record<string, unknown>>(rows: T[] | null, keys: (keyof T)[]) =>
  (rows ?? []).map((r) => {
    const o = { ...r };
    keys.forEach((k) => ((o[k] as unknown) = Number(r[k] ?? 0)));
    return o;
  });

function isBrowserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function syncStoreSnapshotToIndexedDB(messId: string, month: string) {
  try {
    const admin = getAdminSession();
    const member = getMemberSession();
    const monthsToSync = new Set<string>([month]);
    if (activeAccountingMonth && /^\d{4}-\d{2}$/.test(activeAccountingMonth)) {
      monthsToSync.add(activeAccountingMonth);
    }
    for (const mKey of monthsToSync) {
      const snap = getMessDataById(messId, mKey);
      if (!snap) continue;
      cacheWorkspaceToIndexedDB(messId, mKey, {
        ...snap,
        isAdmin: Boolean(admin && admin.messId === messId),
        userId: admin?.userId || member?.memberId || null,
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

async function queueOfflineMutation(op: {
  messId: string;
  table: string;
  action: "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  col?: string;
  val?: unknown;
}) {
  const uuid = `op_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  await enqueueSyncOperation({
    uuid,
    ...op,
  });

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    registerBackgroundSync();
  }
}

/* ---------- me ---------- */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    staleTime: 60_000,
    queryFn: async () => {
      const memberSession = getMemberSession();
      if (memberSession?.code) {
        return {
          user: {
            id: memberSession.memberId ?? "guest",
            email: "",
            name: memberSession.memberName || "Housemate",
            avatar: "",
          },
          member: memberSession.memberId
            ? ({
                id: memberSession.memberId,
                name: memberSession.memberName,
                role: "member",
                status: "active",
              } as Member)
            : null,
          isAdmin: false,
          isGuestMember: true,
        };
      }

      const adminSession = getAdminSession();
      if (adminSession) {
        const data = getMessDataById(adminSession.messId, currentMonth());
        const adminMember = data?.members?.find(
          (m) =>
            (adminSession.memberId && m.id === adminSession.memberId) ||
            m.role === "admin" ||
            m.user_id === adminSession.userId,
        ) || {
          id: adminSession.memberId || adminSession.userId,
          name: adminSession.name,
          role: "admin",
          status: "active",
        };
        return {
          user: {
            id: adminSession.userId,
            email: adminSession.email,
            name: adminSession.name,
            avatar: "",
          },
          member: adminMember as Member,
          isAdmin: true,
          isGuestMember: false,
        };
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return null;
      const { data: member, error } = await supabase
        .from("mess_members")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      const { data: role } = await supabase
        .from("mess_user_roles")
        .select("role")
        .eq("user_id", user.id)
        .maybeSingle();
      const name =
        (user.user_metadata?.["full_name"] as string) ||
        (user.user_metadata?.["name"] as string) ||
        user.email?.split("@")[0] ||
        "You";
      return {
        user: {
          id: user.id,
          email: user.email ?? "",
          name,
          avatar: (user.user_metadata?.["avatar_url"] as string) || "",
        },
        member: (member as Member | null) ?? null,
        isAdmin: role?.role === "admin",
        isGuestMember: false,
      };
    },
  });
}
export const useIsAdmin = () => !!useMe().data?.isAdmin;

/* ---------- reads ---------- */
export function useMess() {
  return useQuery({
    queryKey: ["mess"],
    queryFn: async () => {
      const adminSession = getAdminSession();
      const memberSession = getMemberSession();
      if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
        const res = adminSession
          ? await apiClient.workspace.getWorkspace(currentMonth())
          : memberSession?.code
            ? await apiClient.workspace.getWorkspaceByCode(
                memberSession.code,
                currentMonth(),
                memberSession.token,
              )
            : null;
        if (res?.data?.mess && !res.error) {
          return res.data.mess;
        }
      }
      if (adminSession) {
        const data = getMessDataById(adminSession.messId, currentMonth());
        if (data?.mess) return data.mess;
      }
      if (memberSession?.code) {
        const data = getMessDataByCode(memberSession.code, currentMonth());
        if (data?.mess) return data.mess;
      }
      const { data, error } = await supabase.from("messes").select(MESS_COLUMNS).maybeSingle();
      if (error) throw error;
      return data as Mess | null;
    },
  });
}

export function useInviteCode() {
  const adminSession = getAdminSession();
  const memberSession = getMemberSession();
  return useQuery({
    queryKey: ["invite", adminSession?.messId ?? memberSession?.messId ?? "authenticated"],
    queryFn: async () => {
      if ((adminSession || memberSession) && apiClient.isAvailable()) {
        try {
          const res = await apiClient.settings.getInviteCode();
          if (res.data?.code) {
            if (adminSession) {
              setAdminSession({ ...adminSession, inviteCode: res.data.code });
            } else if (memberSession && memberSession.code !== res.data.code) {
              setMemberSession({ ...memberSession, code: res.data.code });
            }
            return res.data.code;
          }
          if (res.status === 403 && memberSession && !adminSession) {
            return null;
          }
          if (
            res.error &&
            !res.isNetworkError &&
            !isNetworkOrConnectionError(res.error) &&
            isBrowserOnline()
          ) {
            if (memberSession?.code) return memberSession.code;
            throw new Error(res.error || "Could not load the current invitation code.");
          }
        } catch (err) {
          if (
            isBrowserOnline() &&
            err instanceof Error &&
            !isNetworkOrConnectionError(err.message)
          ) {
            throw err;
          }
        }
      }

      if (adminSession) {
        const data = getMessDataById(adminSession.messId, currentMonth());
        const code = (data?.mess as unknown as { invite_code?: string })?.invite_code;
        if (code) return code;
        return adminSession.inviteCode ?? null;
      }

      if (memberSession?.code) return memberSession.code;

      if (isSupabaseConfigured()) {
        const { data, error } = await supabase.rpc("mess_invite_code");
        if (error) throw error;
        return data;
      }

      return null;
    },
  });
}

export function useMembers() {
  return useQuery({
    queryKey: ["members"],
    queryFn: async () => {
      const adminSession = getAdminSession();
      const memberSession = getMemberSession();

      if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
        const res = await apiClient.members.list();
        if (res.data && !res.error) return res.data;
      }

      if (adminSession) {
        const data = getMessDataById(adminSession.messId, currentMonth());
        if (data?.members && data.members.length > 0) return data.members;
      }
      if (memberSession?.code) {
        const data = getMessDataByCode(memberSession.code, currentMonth());
        if (data?.members && data.members.length > 0) return data.members;
      }

      const { data, error } = await supabase.from("mess_members").select("*").order("created_at");
      if (error) throw error;
      return data as Member[];
    },
  });
}

export function useMeals(month: string) {
  return useQuery({
    queryKey: ["meals", month],
    queryFn: async () => {
      const adminSession = getAdminSession();
      const memberSession = getMemberSession();

      if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
        const res = await apiClient.meals.list(month);
        if (res.data && !res.error) return res.data;
      }

      if (adminSession) {
        const data = getMessDataById(adminSession.messId, month);
        if (data?.meals) return data.meals;
      }
      if (memberSession?.code) {
        const data = getMessDataByCode(memberSession.code, month);
        if (data?.meals) return data.meals;
      }

      const { start, end } = monthRange(month);
      const { data, error } = await supabase
        .from("mess_meals")
        .select("*")
        .gte("date", start)
        .lt("date", end)
        .order("date", { ascending: false });
      if (error) throw error;
      return num(data, ["breakfast", "lunch", "dinner"]) as Meal[];
    },
  });
}

export function useExpenses(month: string) {
  return useQuery({
    queryKey: ["expenses", month],
    queryFn: async () => {
      const adminSession = getAdminSession();
      const memberSession = getMemberSession();

      if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
        const res = await apiClient.expenses.list(month);
        if (res.data && !res.error) return res.data;
      }

      if (adminSession) {
        const data = getMessDataById(adminSession.messId, month);
        if (data?.expenses) return data.expenses;
      }
      if (memberSession?.code) {
        const data = getMessDataByCode(memberSession.code, month);
        if (data?.expenses) return data.expenses;
      }

      const { start, end } = monthRange(month);
      const { data, error } = await supabase
        .from("mess_expenses")
        .select("*")
        .gte("date", start)
        .lt("date", end)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return num(data, ["amount"]) as Expense[];
    },
  });
}

export function usePayments(month: string) {
  return useQuery({
    queryKey: ["payments", month],
    queryFn: async () => {
      const adminSession = getAdminSession();
      const memberSession = getMemberSession();

      if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
        const res = await apiClient.payments.list(month);
        if (res.data && !res.error) return res.data;
      }

      if (adminSession) {
        const data = getMessDataById(adminSession.messId, month);
        if (data?.payments) return data.payments;
      }
      if (memberSession?.code) {
        const data = getMessDataByCode(memberSession.code, month);
        if (data?.payments) return data.payments;
      }

      const { start, end } = monthRange(month);
      const { data, error } = await supabase
        .from("payments")
        .select("*")
        .gte("date", start)
        .lt("date", end)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return num(data, ["amount"]) as Payment[];
    },
  });
}

async function fetchSummary(month: string): Promise<Summary> {
  const adminSession = getAdminSession();
  const memberSession = getMemberSession();

  if ((adminSession || memberSession) && isBrowserOnline() && apiClient.isAvailable()) {
    const res = await apiClient.accounting.getSummary(month);
    if (res.data && !res.error) return res.data;
  }

  if (adminSession) {
    const data = getMessDataById(adminSession.messId, month);
    if (data?.summary) return data.summary;
  }
  if (memberSession?.code) {
    const data = getMessDataByCode(memberSession.code, month);
    if (data?.summary) return data.summary;
  }

  const { start, end } = monthRange(month);
  const { data, error } = await supabase.rpc("mess_month_summary", { _start: start, _end: end });
  if (error) throw error;
  const s = data as unknown as Summary;
  return {
    food: Number(s.food),
    household: Number(s.household),
    total_meals: Number(s.total_meals),
    deposits: Number(s.deposits),
    active_members: Number(s.active_members),
  };
}
export function useSummary(month: string) {
  return useQuery({ queryKey: ["summary", month], queryFn: () => fetchSummary(month) });
}
export function useTrend(months: string[]) {
  return useQuery({
    queryKey: ["trend", months.join()],
    queryFn: async () =>
      Promise.all(
        months.map(async (m) => ({
          month: monthLabel(m, true),
          key: m,
          ...(await fetchSummary(m)),
        })),
      ),
  });
}

/** Everything a page needs to show balances for the selected month. */
export function useMonthData() {
  const { month } = useMonth();
  const members = useMembers(),
    meals = useMeals(month),
    payments = usePayments(month),
    expenses = useExpenses(month),
    summary = useSummary(month);
  const loading =
    members.isLoading ||
    meals.isLoading ||
    payments.isLoading ||
    summary.isLoading ||
    expenses.isLoading;
  const s = summary.data ?? {
    food: 0,
    household: 0,
    total_meals: 0,
    deposits: 0,
    active_members: 0,
  };
  const rate = mealRate(s.food, s.total_meals);
  const sharedShare = s.active_members ? s.household / s.active_members : 0;
  const ledger = buildLedger(
    members.data ?? [],
    meals.data ?? [],
    payments.data ?? [],
    rate,
    sharedShare,
  );
  return {
    month,
    loading,
    members: members.data ?? [],
    meals: meals.data ?? [],
    payments: payments.data ?? [],
    expenses: expenses.data ?? [],
    summary: s,
    rate,
    sharedShare,
    ledger,
  };
}

/* ---------- writes (admin only; the database enforces it) ---------- */
export function useSave<T>(
  fn: (v: T) => Promise<{ error: { message: string } | null }>,
  success: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: T) => {
      const { error } = await fn(v);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success(success);
      qc.invalidateQueries();
      broadcastWorkspaceSync(getAdminSession()?.messId || getMemberSession()?.messId);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyData = any;

const storeDb = {
  from: (table: string) => ({
    select: (_cols?: string) => {
      const selectBuilder = {
        order: (_col?: string, _opts?: { ascending?: boolean }) => ({
          gte: (_col2?: string, _val2?: unknown) => ({
            lt: async (_col3?: string, _val3?: unknown) => {
              const admin = getAdminSession();
              if (admin) {
                const data = getMessDataById(admin.messId, currentMonth());
                if (data) {
                  if (table === "mess_meals") return { data: data.meals, error: null };
                  if (table === "mess_expenses") return { data: data.expenses, error: null };
                  if (table === "payments") return { data: data.payments, error: null };
                }
              }
              return (supabase.from(table as AnyData) as AnyData)
                .select(_cols)
                .order(_col, _opts)
                .gte(_col2, _val2)
                .lt(_col3, _val3);
            },
          }),
          limit: async (n: number) => {
            const admin = getAdminSession();
            if (admin && table === "mess_notifications") {
              const data = getMessDataById(admin.messId, currentMonth());
              return { data: (data?.notifications ?? []).slice(0, n), error: null };
            }
            return (supabase.from(table as AnyData) as AnyData)
              .select(_cols)
              .order(_col, _opts)
              .limit(n);
          },
        }),
        eq: (_col: string, _val: unknown) => ({
          maybeSingle: async () => {
            const admin = getAdminSession();
            if (admin) {
              const data = getMessDataById(admin.messId, currentMonth());
              if (data && table === "messes") return { data: data.mess, error: null };
              if (data && table === "mess_members") {
                const m = data.members.find((x) => x.user_id === _val || x.id === _val);
                return { data: m || null, error: null };
              }
              if (table === "mess_user_roles") {
                return { data: { role: "admin" }, error: null };
              }
            }
            return (supabase.from(table as AnyData) as AnyData)
              .select(_cols)
              .eq(_col, _val)
              .maybeSingle();
          },
        }),
        maybeSingle: async () => {
          const admin = getAdminSession();
          if (admin && table === "messes") {
            const data = getMessDataById(admin.messId, currentMonth());
            return { data: data?.mess || null, error: null };
          }
          return (supabase.from(table as AnyData) as AnyData).select(_cols).maybeSingle();
        },
      };
      return selectBuilder;
    },

    insert: async (payload: AnyData) => {
      const admin = getAdminSession();
      const member = getMemberSession();
      const messId = payload?.mess_id || admin?.messId || member?.messId;

      if (apiClient.isAvailable() && (admin || member)) {
        if (table === "mess_expenses" && Array.isArray(payload)) {
          const itemsData = payload.map((row) => ({
            date: row.date || today(),
            type: (row.type as "meal" | "household") || "meal",
            category: row.category || "General",
            description: row.description || "",
            amount: Number(row.amount || 0),
            member_id: row.member_id || null,
            method: row.method || "Cash",
          }));
          const res = await apiClient.expenses.addBulk(itemsData);
          if (res.data && !res.error) {
            const created: Expense[] = itemsData.map((item, idx) => ({
              id:
                res.data?.ids?.[idx] ||
                res.data?.items?.[idx]?.id ||
                payload[idx]?.id ||
                `exp_${Date.now()}_${idx}`,
              ...item,
              created_at:
                res.data?.items?.[idx]?.created_at ||
                payload[idx]?.created_at ||
                new Date().toISOString(),
            }));
            if (messId) {
              const syncedMonths = new Set<string>();
              for (let i = created.length - 1; i >= 0; i--) {
                const added = created[i]!;
                addExpenseToStore(messId, added);
                syncedMonths.add(added.date.slice(0, 7));
              }
              for (const mKey of syncedMonths) {
                syncStoreSnapshotToIndexedDB(messId, mKey);
              }
            }
            return { data: created, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        if (table === "mess_expenses" && !Array.isArray(payload)) {
          const expenseData = {
            date: payload.date || today(),
            type: (payload.type as "meal" | "household") || "meal",
            category: payload.category || "General",
            description: payload.description || "",
            amount: Number(payload.amount || 0),
            member_id: payload.member_id || null,
            method: payload.method || "Cash",
          };
          const res = await apiClient.expenses.add(expenseData);
          if (res.data && !res.error) {
            const added: Expense = {
              id: res.data.id || payload.id || `exp_${Date.now()}`,
              ...expenseData,
              created_at: payload.created_at || new Date().toISOString(),
            };
            if (messId) {
              addExpenseToStore(messId, added);
              syncStoreSnapshotToIndexedDB(messId, added.date.slice(0, 7));
            }
            return { data: added, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        if (table === "payments" && Array.isArray(payload)) {
          const itemsData = payload.map((row) => ({
            date: row.date || today(),
            member_id: row.member_id,
            amount: Number(row.amount || 0),
            method: row.method || "Cash",
            reference: row.reference || "",
          }));
          const res = await apiClient.payments.recordBulk(itemsData);
          if (res.data && !res.error) {
            const created: Payment[] = itemsData.map((item, idx) => ({
              id:
                res.data?.ids?.[idx] ||
                res.data?.items?.[idx]?.id ||
                payload[idx]?.id ||
                `pay_${Date.now()}_${idx}`,
              ...item,
              kind: payload[idx]?.kind || "Deposit",
              created_at:
                res.data?.items?.[idx]?.created_at ||
                payload[idx]?.created_at ||
                new Date().toISOString(),
            }));
            if (messId) {
              const syncedMonths = new Set<string>();
              for (let i = created.length - 1; i >= 0; i--) {
                const added = created[i]!;
                addPaymentToStore(messId, added);
                syncedMonths.add(added.date.slice(0, 7));
              }
              for (const mKey of syncedMonths) {
                syncStoreSnapshotToIndexedDB(messId, mKey);
              }
            }
            return { data: created, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        if (table === "payments" && !Array.isArray(payload)) {
          const paymentData = {
            date: payload.date || today(),
            member_id: payload.member_id,
            amount: Number(payload.amount || 0),
            method: payload.method || "Cash",
            reference: payload.reference || "",
          };
          const res = await apiClient.payments.record(paymentData);
          if (res.data && !res.error) {
            const added: Payment = {
              id: res.data.id || payload.id || `pay_${Date.now()}`,
              ...paymentData,
              kind: payload.kind || "Deposit",
              created_at: payload.created_at || new Date().toISOString(),
            };
            if (messId) {
              addPaymentToStore(messId, added);
              syncStoreSnapshotToIndexedDB(messId, added.date.slice(0, 7));
            }
            return { data: added, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        if (table === "mess_members") {
          const memberData = {
            name: (payload.name || "").trim(),
            phone: (payload.phone || "").trim(),
            room: (payload.room || "").trim(),
          };
          const res = await apiClient.members.add(memberData);
          if (res.data && !res.error) {
            const added: Member = {
              id: res.data.id || payload.id || `mem_${Date.now()}`,
              user_id: payload.user_id ?? null,
              role: payload.role || "member",
              ...memberData,
              joined: payload.joined || today(),
              status: (payload.status as MemberStatus) || "active",
              tone: payload.tone || "primary",
            };
            if (messId) {
              addMemberToStore(messId, added);
              syncStoreSnapshotToIndexedDB(messId, currentMonth());
            }
            return { data: added, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        if (table === "mess_notifications") {
          const notifData = {
            title: payload.title || "Notice",
            message: payload.message || "",
            type: payload.type || "notice",
            recipient_id: payload.recipient_id ?? null,
          };
          const res = await apiClient.notifications.send(notifData);
          if (res.data && !res.error) {
            const item: NotificationItem = {
              id: res.data.id || payload.id || `ntf_${Date.now()}`,
              mess_id: messId || "",
              sender_id: payload.sender_id ?? (admin ? admin.userId : member?.memberId) ?? null,
              ...notifData,
              created_at: payload.created_at || new Date().toISOString(),
            };
            if (messId) {
              addNotificationToStore(messId, item);
              syncStoreSnapshotToIndexedDB(messId, currentMonth());
            }
            return { data: item, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }
      }

      // Offline / network-error fallback path (persists locally + queues for automatic sync)
      if (table === "mess_notifications" && messId) {
        const notifPayload = payload as Partial<NotificationItem>;
        const item: NotificationItem = {
          id: notifPayload.id || `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          mess_id: messId,
          sender_id: notifPayload.sender_id ?? (admin ? admin.userId : member?.memberId) ?? null,
          recipient_id: notifPayload.recipient_id ?? null,
          title: notifPayload.title || "Notice",
          message: notifPayload.message || "",
          type: notifPayload.type || "notice",
          created_at: notifPayload.created_at || new Date().toISOString(),
        };

        addNotificationToStore(messId, item);
        syncStoreSnapshotToIndexedDB(messId, currentMonth());
        await queueOfflineMutation({
          messId,
          table: "mess_notifications",
          action: "insert",
          payload: item,
        });
        return { data: item, error: null };
      }

      if (admin && messId) {
        if (table === "mess_expenses" && Array.isArray(payload)) {
          const addedList: Expense[] = [];
          const syncedMonths = new Set<string>();
          for (const row of payload) {
            const added = addExpenseToStore(messId, row);
            addedList.push(added);
            syncedMonths.add(String(added.date || today()).slice(0, 7));
          }
          for (const mKey of syncedMonths) {
            syncStoreSnapshotToIndexedDB(messId, mKey);
          }
          for (const added of addedList) {
            await queueOfflineMutation({
              messId,
              table: "mess_expenses",
              action: "insert",
              payload: added,
            });
          }
          return { data: addedList, error: null };
        }

        if (table === "payments" && Array.isArray(payload)) {
          const addedList: Payment[] = [];
          const syncedMonths = new Set<string>();
          for (const row of payload) {
            const added = addPaymentToStore(messId, row);
            addedList.push(added);
            syncedMonths.add(String(added.date || today()).slice(0, 7));
          }
          for (const mKey of syncedMonths) {
            syncStoreSnapshotToIndexedDB(messId, mKey);
          }
          for (const added of addedList) {
            await queueOfflineMutation({
              messId,
              table: "payments",
              action: "insert",
              payload: added,
            });
          }
          return { data: addedList, error: null };
        }

        let added: AnyData = null;
        let monthKey = currentMonth();
        if (table === "mess_members") {
          added = addMemberToStore(messId, payload);
        } else if (table === "mess_expenses") {
          added = addExpenseToStore(messId, payload);
          monthKey = String(added.date || today()).slice(0, 7);
        } else if (table === "payments") {
          added = addPaymentToStore(messId, payload);
          monthKey = String(added.date || today()).slice(0, 7);
        }

        if (added) {
          syncStoreSnapshotToIndexedDB(messId, monthKey);
          await queueOfflineMutation({
            messId,
            table,
            action: "insert",
            payload: added,
          });
          return { data: added, error: null };
        }
      }

      return (supabase.from(table as AnyData) as AnyData).insert(payload);
    },

    upsert: async (payload: AnyData, _opts?: AnyData) => {
      const admin = getAdminSession();
      const member = getMemberSession();
      const messId = admin?.messId || member?.messId;

      if (table === "mess_meals") {
        const rawItems = Array.isArray(payload) ? payload : [payload];
        const meals: Meal[] = rawItems.map((item) => ({
          id: item.id || `ml_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          member_id: item.member_id,
          date: item.date,
          breakfast: Number(item.breakfast ?? 0),
          lunch: Number(item.lunch ?? 0),
          dinner: Number(item.dinner ?? 0),
        }));

        if (apiClient.isAvailable() && (admin || member)) {
          const res = await apiClient.meals.upsertDaily(meals);
          if (res.data && !res.error) {
            if (messId) {
              for (const m of meals) {
                upsertMealInStore(messId, m);
              }
              const monthKey = meals[0]?.date?.slice(0, 7) || currentMonth();
              syncStoreSnapshotToIndexedDB(messId, monthKey);
            }
            return { data: meals, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return { data: null, error: { message: res.error } };
          }
        }

        // Offline fallback path
        if (messId) {
          const results = meals.map((item) => upsertMealInStore(messId, item));
          const monthKey = results[0]?.date?.slice(0, 7) || currentMonth();
          syncStoreSnapshotToIndexedDB(messId, monthKey);
          for (const item of results) {
            await queueOfflineMutation({
              messId,
              table: "mess_meals",
              action: "upsert",
              payload: item,
            });
          }
          return { data: results, error: null };
        }
      }
      return (supabase.from(table as AnyData) as AnyData).upsert(payload, _opts);
    },

    update: (payload: AnyData) => ({
      eq: async (col: string, val: AnyData) => {
        const admin = getAdminSession();
        const member = getMemberSession();
        const messId = admin?.messId || member?.messId;

        if (table === "mess_members" && col === "id") {
          if (apiClient.isAvailable() && (admin || member)) {
            const res = await apiClient.members.updateStatus(String(val), payload.status);
            if (res.data && !res.error) {
              if (messId) {
                updateMemberStatusInStore(messId, String(val), payload.status);
                syncStoreSnapshotToIndexedDB(messId, currentMonth());
              }
              return { data: null, error: null };
            }
            if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
              return { data: null, error: { message: res.error } };
            }
          }

          if (messId) {
            updateMemberStatusInStore(messId, String(val), payload.status);
            syncStoreSnapshotToIndexedDB(messId, currentMonth());
            await queueOfflineMutation({
              messId,
              table: "mess_members",
              action: "update",
              payload,
              col,
              val,
            });
            return { data: null, error: null };
          }
        }

        if (table === "mess_expenses" && col === "id") {
          const expenseId = String(val);
          const prevMonth = messId
            ? getMessDataById(messId, currentMonth())
                ?.expenses?.find((e) => e.id === expenseId)
                ?.date?.slice(0, 7) ||
              getStoredMess(messId)
                ?.expenses?.find((e) => e.id === expenseId)
                ?.date?.slice(0, 7)
            : undefined;
          if (apiClient.isAvailable() && (admin || member)) {
            const res = await apiClient.expenses.update(expenseId, payload);
            if (res.data && !res.error) {
              if (messId) {
                updateExpenseInStore(messId, expenseId, payload);
                const monthKey = String(payload.date || today()).slice(0, 7);
                syncStoreSnapshotToIndexedDB(messId, monthKey);
                if (prevMonth && prevMonth !== monthKey) {
                  syncStoreSnapshotToIndexedDB(messId, prevMonth);
                }
              }
              return { data: payload, error: null };
            }
            if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
              return { data: null, error: { message: res.error } };
            }
          }

          if (messId) {
            updateExpenseInStore(messId, expenseId, payload);
            const monthKey = String(payload.date || today()).slice(0, 7);
            syncStoreSnapshotToIndexedDB(messId, monthKey);
            if (prevMonth && prevMonth !== monthKey) {
              syncStoreSnapshotToIndexedDB(messId, prevMonth);
            }
            await queueOfflineMutation({
              messId,
              table: "mess_expenses",
              action: "update",
              payload,
              col: "id",
              val: expenseId,
            });
            return { data: payload, error: null };
          }
        }

        if (table === "messes") {
          if (apiClient.isAvailable() && (admin || member)) {
            const res = await apiClient.settings.update(payload);
            if (res.data && !res.error) {
              if (messId) {
                updateMessSettingsInStore(messId, payload);
                syncStoreSnapshotToIndexedDB(messId, currentMonth());
              }
              return { data: payload, error: null };
            }
            if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
              return { data: null, error: { message: res.error } };
            }
          }

          if (messId) {
            const updated = updateMessSettingsInStore(messId, payload);
            syncStoreSnapshotToIndexedDB(messId, currentMonth());
            await queueOfflineMutation({
              messId,
              table: "messes",
              action: "update",
              payload,
            });
            return { data: updated, error: null };
          }
        }
        return (supabase.from(table as AnyData) as AnyData).update(payload).eq(col, val);
      },
    }),

    delete: () => ({
      eq: async (col: string, val: AnyData) => {
        const admin = getAdminSession();
        const member = getMemberSession();
        const messId = admin?.messId || member?.messId;
        const targetId = String(val);

        if (col === "id" && messId) {
          const storedBeforeDelete = getStoredMess(messId);
          const itemMonthKey =
            table === "mess_expenses"
              ? storedBeforeDelete?.expenses?.find((e) => e.id === targetId)?.date?.slice(0, 7) ||
                currentMonth()
              : table === "payments"
                ? storedBeforeDelete?.payments?.find((p) => p.id === targetId)?.date?.slice(0, 7) ||
                  currentMonth()
                : activeAccountingMonth || currentMonth();

          // If the record only exists in the offline sync queue (not yet on the server),
          // cancel the pending queued creation and remove it locally without calling the API.
          const isPending = await isEntityPendingSync(targetId);
          if (isPending) {
            const cancelled = await cancelPendingOperationsForEntity(table, targetId);
            if (cancelled > 0) {
              if (table === "mess_members") deleteMemberFromStore(messId, targetId);
              else if (table === "mess_expenses") deleteExpenseFromStore(messId, targetId);
              else if (table === "payments") deletePaymentFromStore(messId, targetId);
              else if (table === "mess_notifications")
                deleteNotificationFromStore(messId, targetId);
              syncStoreSnapshotToIndexedDB(messId, itemMonthKey);
              return { data: null, error: null };
            }
          }

          if (apiClient.isAvailable() && (admin || member)) {
            let res: { data: unknown; error: string | null; isNetworkError?: boolean } = {
              data: null,
              error: null,
            };
            if (table === "mess_members") {
              res = await apiClient.members.delete(targetId);
            } else if (table === "mess_expenses") {
              res = await apiClient.expenses.delete(targetId);
            } else if (table === "payments") {
              res = await apiClient.payments.delete(targetId);
            } else if (table === "mess_notifications") {
              res = await apiClient.notifications.delete(targetId);
            }

            if (res.data && !res.error) {
              if (table === "mess_members") deleteMemberFromStore(messId, targetId);
              else if (table === "mess_expenses") deleteExpenseFromStore(messId, targetId);
              else if (table === "payments") deletePaymentFromStore(messId, targetId);
              else if (table === "mess_notifications")
                deleteNotificationFromStore(messId, targetId);
              syncStoreSnapshotToIndexedDB(messId, itemMonthKey);
              return { data: null, error: null };
            }
            if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
              return { data: null, error: { message: res.error } };
            }
          }

          // Offline / network-error fallback path
          if (table === "mess_members") {
            deleteMemberFromStore(messId, targetId);
          } else if (table === "mess_expenses") {
            deleteExpenseFromStore(messId, targetId);
          } else if (table === "payments") {
            deletePaymentFromStore(messId, targetId);
          } else if (table === "mess_notifications") {
            deleteNotificationFromStore(messId, targetId);
          }
          syncStoreSnapshotToIndexedDB(messId, itemMonthKey);

          await queueOfflineMutation({
            messId,
            table,
            action: "delete",
            col: "id",
            val: targetId,
          });

          return { data: null, error: null };
        }

        return (supabase.from(table as AnyData) as AnyData).delete().eq(col, val);
      },
    }),
  }),

  rpc: async (fn: string, args?: AnyData) => {
    if (fn === "create_mess") {
      const { createMessFn } = await import("./mess.functions");
      const res = await createMessFn({
        data: {
          name: args?._name || "My Mess",
          manager: args?._manager || "Admin",
          address: args?._address || "",
          currency: args?._currency || "BDT (৳)",
        },
      });
      return { data: res, error: null };
    }
    if (fn === "get_mess_by_invite_code") {
      const { lookupMessByCodeFn } = await import("./mess.functions");
      const res = await lookupMessByCodeFn({
        data: { code: String(args?.invite_code || args?._code || "") },
      });
      return { data: res, error: null };
    }
    if (fn === "get_workspace_by_invite_code") {
      const { loadWorkspaceByCodeFn } = await import("./mess.functions");
      const res = await loadWorkspaceByCodeFn({
        data: {
          code: String(args?.invite_code || args?._code || ""),
          month: String(args?.p_month || currentMonth()),
        },
      });
      return { data: res, error: null };
    }
    if (fn === "join_mess_by_code") {
      const { lookupMessByCodeFn } = await import("./mess.functions");
      const res = await lookupMessByCodeFn({
        data: { code: String(args?._code || args?.invite_code || "") },
      });
      return { data: res?.id || null, error: null };
    }

    const admin = getAdminSession();
    if (admin) {
      if (fn === "regenerate_invite_code") {
        if (apiClient.isAvailable()) {
          const res = await apiClient.settings.regenerateCode();
          if (res.data?.code) {
            setAdminSession({ ...admin, inviteCode: res.data.code });
            updateMessSettingsInStore(admin.messId, { invite_code: res.data.code });
            return { data: res.data.code, error: null };
          }
          if (res.isNetworkError || isNetworkOrConnectionError(res.error)) {
            return {
              data: null,
              error: {
                message: "You are offline. Reconnect to generate a new invitation code.",
              },
            };
          }
          return {
            data: null,
            error: {
              message:
                res.error ||
                "The invitation code could not be changed on the server. Please try again.",
            },
          };
        }
      }
      if (fn === "mess_invite_code") {
        if (apiClient.isAvailable()) {
          const res = await apiClient.settings.getInviteCode();
          if (res.data?.code) {
            return { data: res.data.code, error: null };
          }
          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            return {
              data: null,
              error: { message: res.error || "Could not load the current invitation code." },
            };
          }
        }
        const data = getMessDataById(admin.messId, currentMonth());
        const code = (data?.mess as AnyData)?.invite_code;
        return { data: code || admin.inviteCode || null, error: null };
      }
      if (fn === "mess_month_summary") {
        const data = getMessDataById(admin.messId, currentMonth());
        return { data: data?.summary || null, error: null };
      }
    }
    if (fn === "mess_invite_code") {
      const member = getMemberSession();
      if (member?.code) {
        return { data: member.code, error: null };
      }
      return { data: null, error: null };
    }
    if (isSupabaseConfigured()) {
      return (supabase.rpc as AnyData)(fn, args);
    }
    return { data: null, error: null };
  },
};

export const db = storeDb as unknown as typeof supabase;

export async function signOut(qc: ReturnType<typeof useQueryClient>) {
  try {
    await apiClient.auth.logout();
  } catch {
    // ignore logout revocation failures when offline
  }
  await qc.cancelQueries();
  qc.clear();
  clearMemberSession();
  clearAdminSession();
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore
  }
}

export const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
export const pendingCodeKey = "mm_pending_invite";

// Suppress unused import warning if executePendingSync or mergeServerMonthIntoStore is referenced dynamically
export { executePendingSync, mergeServerMonthIntoStore };
