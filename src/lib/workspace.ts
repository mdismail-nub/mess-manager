import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { loadWorkspace } from "./workspace.functions";
import {
  currentMonth,
  useMonth,
  getMemberSession,
  setMemberSession,
  type Mess,
  type Member,
  type Meal,
  type Expense,
  type Payment,
  type Summary,
  type NotificationItem,
} from "./data";
import { buildLedger, mealRate } from "./accounting";
import { supabase, isSupabaseConfigured } from "@/integrations/supabase/client";
import {
  getAdminSession,
  getMessDataById,
  getMessDataByCode,
  mergeServerMonthIntoStore,
  MESS_STORE_PREFIX,
} from "./mess-store";
import { cacheWorkspaceToIndexedDB, getCachedWorkspaceFromIndexedDB } from "./offline-db";
import { apiClient, isNetworkOrConnectionError } from "./api-client";

export interface WorkspacePayload {
  mess: Mess;
  members: Member[];
  isAdmin: boolean;
  isGuestMember?: boolean;
  meals: Meal[];
  expenses: Expense[];
  payments: Payment[];
  summary: Summary;
  notifications: NotificationItem[];
  userId: string | null;
  own?: string | null;
  myMemberId?: string | null;
  ledger?: WorkspaceLedgerEntry[];
}

export interface WorkspaceLedgerEntry {
  id: string;
  name: string;
  status: Member["status"];
  room: string;
  tone: Member["tone"];
  meals: number;
  mealCost: number;
  shared: number;
  due: number;
  deposits: number;
  balance: number;
}

function workspaceScope(): string {
  const memberSession = getMemberSession();
  if (memberSession) return `member:${memberSession.messId || memberSession.code}`;
  const adminSession = getAdminSession();
  if (adminSession) return `admin:${adminSession.messId}`;
  return "authenticated";
}

function hasStoredMess(messId: string): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    return !!localStorage.getItem(`${MESS_STORE_PREFIX}${messId}`);
  } catch {
    return false;
  }
}

export const workspaceOptions = (month = currentMonth()) =>
  queryOptions<WorkspacePayload>({
    queryKey: ["workspace", workspaceScope(), month],
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<WorkspacePayload> => {
      const isOnline = typeof navigator === "undefined" || navigator.onLine;
      const memberSession = getMemberSession();

      if (memberSession && (memberSession.code || memberSession.token || memberSession.messId)) {
        if (isOnline && apiClient.isAvailable()) {
          let activeToken = memberSession.token;
          if (!activeToken && memberSession.code) {
            const refreshRes = await apiClient.auth.createGuestSession({
              code: memberSession.code,
              memberId: memberSession.memberId || undefined,
              name: memberSession.memberName || undefined,
            });
            if (refreshRes.data?.token) {
              activeToken = refreshRes.data.token;
              setMemberSession({
                ...memberSession,
                messId: refreshRes.data.mess_id || memberSession.messId,
                memberId: refreshRes.data.member_id ?? memberSession.memberId,
                token: activeToken,
              });
            }
          }

          let res = activeToken
            ? await apiClient.workspace.getWorkspace(month)
            : await apiClient.workspace.getWorkspaceByCode(memberSession.code, month, activeToken);

          // Retry once with a fresh guest session if server rejected a stale token
          if (res.status === 401 && memberSession.code) {
            const refreshRes = await apiClient.auth.createGuestSession({
              code: memberSession.code,
              memberId: memberSession.memberId || undefined,
              name: memberSession.memberName || undefined,
            });
            if (refreshRes.data?.token) {
              activeToken = refreshRes.data.token;
              setMemberSession({
                ...memberSession,
                messId: refreshRes.data.mess_id || memberSession.messId,
                memberId: refreshRes.data.member_id ?? memberSession.memberId,
                token: activeToken,
              });
              res = await apiClient.workspace.getWorkspace(month);
            }
          }

          if (res.data && !res.error) {
            const latestSession = getMemberSession();
            if (latestSession && !getAdminSession()) {
              const serverInviteCode =
                typeof res.data.mess?.invite_code === "string" &&
                /^\d{6}$/.test(res.data.mess.invite_code)
                  ? res.data.mess.invite_code
                  : latestSession.code;
              const resolvedMemId =
                res.data.myMemberId ??
                (typeof res.data.own === "string" ? res.data.own : latestSession.memberId);
              const matchedMem = resolvedMemId
                ? (res.data.members ?? []).find((m) => m.id === resolvedMemId)
                : undefined;
              const nextName = matchedMem?.name || latestSession.memberName;
              const nextMessName = res.data.mess?.name || latestSession.messName;
              const nextMessId = res.data.mess?.id || latestSession.messId;
              if (
                serverInviteCode !== latestSession.code ||
                resolvedMemId !== latestSession.memberId ||
                nextName !== latestSession.memberName ||
                nextMessName !== latestSession.messName ||
                nextMessId !== latestSession.messId
              ) {
                setMemberSession({
                  ...latestSession,
                  messId: nextMessId,
                  code: serverInviteCode,
                  memberId: resolvedMemId,
                  memberName: nextName,
                  messName: nextMessName,
                });
              }
            }

            mergeServerMonthIntoStore(res.data.mess.id, month, {
              mess: res.data.mess,
              members: (res.data.members ?? []) as Member[],
              meals: (res.data.meals ?? []) as Meal[],
              expenses: (res.data.expenses ?? []) as Expense[],
              payments: (res.data.payments ?? []) as Payment[],
              notifications: (res.data.notifications ?? []) as NotificationItem[],
            });
            cacheWorkspaceToIndexedDB(res.data.mess.id, month, res.data).catch(() => {});
            return res.data;
          }

          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            throw new Error(res.error);
          }
        }

        // Offline / network-error fallback: return cached IndexedDB or local mess-store data
        const cachedWs = await getCachedWorkspaceFromIndexedDB<WorkspacePayload>(
          memberSession.messId || memberSession.code,
          month,
        );
        const storeData = getMessDataByCode(
          memberSession.code,
          month,
          memberSession.memberId || undefined,
        );

        if (storeData) {
          const payload: WorkspacePayload = {
            mess: storeData.mess,
            members: storeData.members,
            isAdmin: false,
            meals: storeData.meals,
            expenses: storeData.expenses,
            payments: storeData.payments,
            summary: storeData.summary,
            notifications: storeData.notifications,
            userId: memberSession.memberId,
          };
          return payload;
        }

        if (cachedWs) {
          return cachedWs;
        }

        // Safe minimal fallback so offline UI renders gracefully without crashing
        return {
          mess: {
            id: memberSession.messId || `mess_${memberSession.code}`,
            name: memberSession.messName || "Shared Mess",
            manager: "Admin",
            address: "Dhaka, Bangladesh",
            start_day: 1,
            currency: "BDT (৳)",
            show_invite_to_members: true,
            meal_categories: [
              "Rice",
              "Vegetables",
              "Fish & meat",
              "Eggs",
              "Cooking oil",
              "Spices",
              "Other food",
            ],
            household_categories: [
              "Wi-Fi",
              "Electricity",
              "Gas",
              "Water",
              "Cleaning",
              "Other household",
            ],
            owner_id: "usr_guest",
          },
          members: [
            {
              id: memberSession.memberId || "mem_guest",
              user_id: null,
              role: "member",
              name: memberSession.memberName || "Member",
              phone: "",
              room: "Unassigned",
              joined: new Date().toISOString().slice(0, 10),
              status: "active",
              tone: "primary",
            },
          ],
          isAdmin: false,
          meals: [],
          expenses: [],
          payments: [],
          summary: {
            food: 0,
            household: 0,
            total_meals: 0,
            deposits: 0,
            active_members: 1,
          },
          notifications: [],
          userId: memberSession.memberId,
        };
      }

      const adminSession = getAdminSession();
      if (adminSession) {
        if (isOnline && apiClient.isAvailable()) {
          const res = await apiClient.workspace.getWorkspace(month);
          if (res.data && !res.error) {
            const fullRecord = {
              mess: res.data.mess,
              members: (res.data.members ?? []) as Member[],
              meals: (res.data.meals ?? []) as Meal[],
              expenses: (res.data.expenses ?? []) as Expense[],
              payments: (res.data.payments ?? []) as Payment[],
              notifications: (res.data.notifications ?? []) as NotificationItem[],
            };
            mergeServerMonthIntoStore(adminSession.messId, month, fullRecord);
            if (res.data.mess?.id && res.data.mess.id !== adminSession.messId) {
              mergeServerMonthIntoStore(res.data.mess.id, month, fullRecord);
            }
            cacheWorkspaceToIndexedDB(adminSession.messId, month, res.data).catch(() => {});
            return res.data;
          }

          if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
            throw new Error(res.error);
          }
        }

        // Offline / network-error fallback: prefer local mess-store if populated (reflects offline edits)
        // or IndexedDB cached snapshot
        const cachedAdminWs = await getCachedWorkspaceFromIndexedDB<WorkspacePayload>(
          adminSession.messId,
          month,
        );
        if (hasStoredMess(adminSession.messId)) {
          const storeData = getMessDataById(adminSession.messId, month);
          if (storeData) {
            return {
              mess: storeData.mess,
              members: storeData.members,
              isAdmin: true,
              meals: storeData.meals,
              expenses: storeData.expenses,
              payments: storeData.payments,
              summary: storeData.summary,
              notifications: storeData.notifications,
              userId: adminSession.userId,
            };
          }
        }

        if (cachedAdminWs) {
          return cachedAdminWs;
        }

        const healedStoreData = getMessDataById(adminSession.messId, month);
        if (healedStoreData) {
          const payload: WorkspacePayload = {
            mess: healedStoreData.mess,
            members: healedStoreData.members,
            isAdmin: true,
            meals: healedStoreData.meals,
            expenses: healedStoreData.expenses,
            payments: healedStoreData.payments,
            summary: healedStoreData.summary,
            notifications: healedStoreData.notifications,
            userId: adminSession.userId,
          };
          cacheWorkspaceToIndexedDB(adminSession.messId, month, payload).catch(() => {});
          return payload;
        }
      }

      if (isSupabaseConfigured()) {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (user) {
            try {
              const res = (await loadWorkspace({ data: { month } })) as unknown as WorkspacePayload;
              if (res?.mess) {
                cacheWorkspaceToIndexedDB(res.mess.id, month, res).catch(() => {});
                return res;
              }
            } catch {
              const cachedUserWs = await getCachedWorkspaceFromIndexedDB<WorkspacePayload>(
                user.id,
                month,
              );
              if (cachedUserWs) return cachedUserWs;
            }
          }
        } catch {
          // ignore
        }
      }

      if (typeof window !== "undefined") {
        window.location.replace("/");
      }

      return {
        mess: {
          id: "mess_none",
          owner_id: "usr_none",
          name: "Mess Manager",
          manager: "Admin",
          address: "Dhaka, Bangladesh",
          start_day: 1,
          currency: "BDT (৳)",
          show_invite_to_members: true,
          meal_categories: [],
          household_categories: [],
        },
        members: [],
        isAdmin: false,
        meals: [],
        expenses: [],
        payments: [],
        summary: { food: 0, household: 0, total_meals: 0, deposits: 0, active_members: 0 },
        notifications: [],
        userId: null,
      };
    },
  });

export function useWorkspace() {
  const { month } = useMonth();
  const { data } = useSuspenseQuery(workspaceOptions(month));

  const summary = (data?.summary ?? {
    food: 0,
    household: 0,
    total_meals: 0,
    deposits: 0,
    active_members: 0,
  }) as Summary;

  const rate = mealRate(Number(summary?.food ?? 0), Number(summary?.total_meals ?? 0));
  const activeMembersCount = Number(summary?.active_members ?? 0);
  const shared = activeMembersCount > 0 ? Number(summary?.household ?? 0) / activeMembersCount : 0;
  const members = (data?.members ?? []) as Member[];
  const meals = (data?.meals ?? []) as Meal[];
  const payments = (data?.payments ?? []) as Payment[];
  const rawNotifications = (data?.notifications ?? []) as NotificationItem[];
  const ledger = data?.ledger ?? buildLedger(members, meals, payments, rate, shared);

  const targetMemberId =
    data?.myMemberId ||
    (typeof data?.own === "string" ? data.own : null) ||
    (!data?.isAdmin ? getMemberSession()?.memberId : null) ||
    null;
  const targetUserId = data?.userId || null;
  const ownMember = members.find((m) =>
    targetMemberId
      ? m.id === targetMemberId
      : targetUserId
        ? m.id === targetUserId || m.user_id === targetUserId
        : false,
  );
  const ownLedger = ownMember ? ledger.find((m) => m.id === ownMember.id) : undefined;
  const own = ownMember ? { ...ownMember, ...ownLedger } : undefined;

  const myMemberId =
    own?.id ||
    targetMemberId ||
    (data?.userId && members.some((m) => m.id === data.userId) ? data.userId : undefined);
  const myUserId = own?.user_id;

  // Filter notifications: normal members only see broadcasts, notices sent specifically to them, or messages they sent
  const seenNotifKeys = new Set<string>();
  const notifications = rawNotifications.filter((n) => {
    const dedupeKey = `${n.id}_${n.recipient_id ?? "all"}_${n.title}_${n.created_at.slice(0, 16)}`;
    if (seenNotifKeys.has(dedupeKey)) return false;
    seenNotifKeys.add(dedupeKey);

    if (data?.isAdmin) return true;
    if (!n.recipient_id || n.recipient_id === "" || n.recipient_id === "all") return true;
    if (myMemberId && n.recipient_id === myMemberId) return true;
    if (myUserId && n.recipient_id === myUserId) return true;
    if (myMemberId && n.sender_id === myMemberId) return true;
    if (myUserId && n.sender_id === myUserId) return true;
    if (own?.id && (n.recipient_id === own.id || n.sender_id === own.id)) return true;
    return false;
  });

  return {
    ...data,
    month,
    summary,
    rate,
    shared,
    members,
    ledger,
    notifications,
    own,
    myMemberId: myMemberId ?? null,
  };
}
