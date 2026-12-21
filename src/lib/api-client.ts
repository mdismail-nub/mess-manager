// Centralized TypeScript REST Backend API Client
// Communicates with the built-in /api/* backend with automatic offline fallback support.

import { clearAdminSession, getAdminSession } from "./mess-store";
import { getMemberSession, setMemberSession } from "./data";
import type {
  Mess,
  Member,
  MemberStatus,
  Meal,
  Expense,
  Payment,
  Summary,
  NotificationItem,
} from "./data";
import type { WorkspacePayload } from "./workspace";

const isBrowser = typeof window !== "undefined";

export function isProductionDeployment(): boolean {
  if (!isBrowser) {
    return process.env["NODE_ENV"] === "production";
  }
  const host = window.location.hostname;
  return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
}

export function getApiBaseUrl(): string | null {
  const envUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta.env as Record<string, string | undefined>)?.["VITE_API_URL"]) ||
    (typeof process !== "undefined" && process.env?.["VITE_API_URL"]);

  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }

  // Same-origin TypeScript REST API served by Vercel / Nitro (/api/*)
  if (isBrowser) {
    return "";
  }

  return "http://localhost:3000";
}

export interface BackendConfigStatus {
  isConfigured: boolean;
  isProduction: boolean;
  url: string | null;
  errorMessage?: string;
}

export function getBackendConfigStatus(): BackendConfigStatus {
  const isProd = isProductionDeployment();
  const url = getApiBaseUrl();

  return {
    isConfigured: url !== null,
    isProduction: isProd,
    url,
  };
}

export function isBackendAvailable(): boolean {
  return getApiBaseUrl() !== null;
}

export function isNetworkOrConnectionError(error: string | null | undefined): boolean {
  if (!error) return false;
  const lower = error.toLowerCase();
  return (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("connection refused") ||
    lower.includes("failed to connect") ||
    lower.includes("not configured") ||
    lower.includes("not available") ||
    lower.includes("aborted") ||
    lower.includes("timeout") ||
    lower.includes("load failed") ||
    lower.includes("err_connection") ||
    lower.includes("offline")
  );
}

function getAuthToken(): string | undefined {
  const admin = getAdminSession();
  if (admin?.token) return admin.token;
  const member = getMemberSession();
  if (member?.token) return member.token;
  return undefined;
}

export interface ApiResponse<T> {
  data: T | null;
  error: string | null;
  status?: number;
  isNetworkError?: boolean;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
  const config = getBackendConfigStatus();
  if (!config.isConfigured || config.url === null) {
    return {
      data: null,
      error: config.errorMessage || "Backend API is not configured.",
      isNetworkError: true,
    };
  }

  if (isBrowser && typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    };
  }

  const token = getAuthToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
    headers["X-Guest-Token"] = token;
  }

  try {
    const url = `${config.url}${endpoint}`;
    const controller = new AbortController();
    // Render free tier can take ~60s to wake from spin-down; keep the
    // request alive long enough for a cold start to finish instead of
    // failing in front of the user.
    const timeoutId = setTimeout(() => controller.abort(), 75000);

    const response = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      let errorMsg = `Server error ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson?.error) errorMsg = errJson.error;
      } catch {
        // ignore
      }

      if (response.status === 401 && isBrowser && !endpoint.startsWith("/api/auth/")) {
        const admin = getAdminSession();
        const member = getMemberSession();
        if (admin) {
          clearAdminSession();
          const path = window.location.pathname;
          if (!path.startsWith("/auth") && !path.startsWith("/join") && path !== "/") {
            window.location.href = "/auth";
          }
        } else if (member && member.token) {
          // Clear expired guest token without discarding member's mess code so session can auto-refresh
          setMemberSession({ ...member, token: undefined });
        }
      }

      return { data: null, error: errorMsg, status: response.status, isNetworkError: false };
    }

    const data = (await response.json()) as T;
    return { data, error: null, status: response.status, isNetworkError: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to reach server";
    return {
      data: null,
      error: msg,
      isNetworkError: true,
    };
  }
}

export const apiClient = {
  isAvailable: isBackendAvailable,
  isConfigured: () => getBackendConfigStatus().isConfigured,
  getConfigStatus: getBackendConfigStatus,
  isProduction: isProductionDeployment,
  getUrl: getApiBaseUrl,

  // 0. Health
  health: {
    async check() {
      return request<{
        status: string;
        service: string;
        framework: string;
        version: string;
        database: string;
        uptime_seconds: number;
      }>("/api/health", { method: "GET" });
    },
  },

  // 1. Authentication
  auth: {
    async register(data: {
      email: string;
      password: string;
      name: string;
      messName: string;
      currency?: string;
    }) {
      return request<{
        success?: boolean;
        userId: string;
        email: string;
        name: string;
        messId: string;
        role: string;
        memberId?: string | null;
        token: string;
        inviteCode?: string;
        createdAt?: string;
      }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    async login(credentials: { email: string; password: string }) {
      return request<{
        userId: string;
        email: string;
        name: string;
        messId: string;
        role: string;
        memberId?: string | null;
        token: string;
        inviteCode?: string;
        createdAt?: string;
      }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(credentials),
      });
    },
    async googleStatus() {
      return request<{ configured: boolean }>("/api/auth/google/status", { method: "GET" });
    },
    // Firebase Google sign-in (admins only). The backend verifies the
    // Firebase ID token and returns the same session payload as email
    // login, or a 403 for unknown/member accounts.
    async loginWithFirebase(idToken: string) {
      return request<{
        userId: string;
        email: string;
        name: string;
        messId: string;
        role: string;
        memberId?: string | null;
        token: string;
        inviteCode?: string;
        createdAt?: string;
      }>("/api/auth/google/firebase", {
        method: "POST",
        body: JSON.stringify({ idToken }),
      });
    },
    async logout() {
      return request<{ success: boolean }>("/api/auth/logout", {
        method: "POST",
      });
    },
    async createGuestSession(data: {
      code: string;
      memberId?: string | undefined;
      name?: string | undefined;
      phone?: string | undefined;
      room?: string | undefined;
    }) {
      return request<{
        token: string;
        mess_id: string;
        member_id?: string | null;
        role: string;
        expires_at: number;
      }>("/api/auth/guest-session", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
  },

  // 2. Workspace
  workspace: {
    async getWorkspace(month: string) {
      return request<WorkspacePayload>(`/api/workspace?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async getWorkspaceByCode(code: string, month: string, token?: string) {
      return request<WorkspacePayload>("/api/workspace/by-code", {
        method: "POST",
        body: JSON.stringify({ code, month, token }),
      });
    },
    async previewMess(code: string) {
      return request<{
        id: string;
        name: string;
        manager: string;
        address: string;
        currency: string;
        members: Member[];
      }>(`/api/workspace/preview/${encodeURIComponent(code)}`, {
        method: "GET",
      });
    },
  },

  // 3. Members
  members: {
    async list() {
      return request<Member[]>("/api/members", { method: "GET" });
    },
    async add(member: { name: string; phone?: string; room?: string }) {
      return request<{ success: boolean; id: string }>("/api/members", {
        method: "POST",
        body: JSON.stringify(member),
      });
    },
    async updateStatus(id: string, status: MemberStatus) {
      return request<{ success: boolean }>(`/api/members/${id}/status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
    },
    async delete(id: string) {
      return request<{ success: boolean }>(`/api/members/${id}`, {
        method: "DELETE",
      });
    },
  },

  // 4. Meals
  meals: {
    async list(month: string) {
      return request<Meal[]>(`/api/meals?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async upsertDaily(meals: Meal[]) {
      return request<{ success: boolean; count: number }>("/api/meals/daily", {
        method: "POST",
        body: JSON.stringify(meals),
      });
    },
  },

  // 5. Expenses
  expenses: {
    async list(month: string) {
      return request<Expense[]>(`/api/expenses?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async add(expense: {
      date: string;
      type: "meal" | "household";
      category: string;
      description?: string;
      amount: number;
      member_id?: string | null;
      method?: string;
    }) {
      return request<{ success: boolean; id: string }>("/api/expenses", {
        method: "POST",
        body: JSON.stringify(expense),
      });
    },
    async addBulk(
      items: Array<{
        date: string;
        type: "meal" | "household";
        category: string;
        description?: string;
        amount: number;
        member_id?: string | null;
        method?: string;
      }>,
    ) {
      return request<{ success: boolean; count: number; ids: string[]; items?: Expense[] }>(
        "/api/expenses/bulk",
        {
          method: "POST",
          body: JSON.stringify({ items }),
        },
      );
    },
    async update(
      id: string,
      expense: {
        date?: string;
        type?: "meal" | "household";
        category?: string;
        description?: string;
        amount?: number;
        member_id?: string | null;
        method?: string;
      },
    ) {
      return request<{ success: boolean; id: string }>(`/api/expenses/${id}`, {
        method: "PUT",
        body: JSON.stringify(expense),
      });
    },
    async delete(id: string) {
      return request<{ success: boolean }>(`/api/expenses/${id}`, {
        method: "DELETE",
      });
    },
  },

  // 6. Payments
  payments: {
    async list(month: string) {
      return request<Payment[]>(`/api/payments?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async record(payment: {
      date: string;
      member_id: string;
      amount: number;
      method?: string;
      reference?: string;
    }) {
      return request<{ success: boolean; id: string }>("/api/payments", {
        method: "POST",
        body: JSON.stringify(payment),
      });
    },
    async recordBulk(
      payments: Array<{
        date: string;
        member_id: string;
        amount: number;
        method?: string;
        reference?: string;
      }>,
    ) {
      return request<{
        success: boolean;
        count: number;
        ids: string[];
        items?: Payment[];
      }>("/api/payments/bulk", {
        method: "POST",
        body: JSON.stringify({ items: payments }),
      });
    },
    async delete(id: string) {
      return request<{ success: boolean }>(`/api/payments/${id}`, {
        method: "DELETE",
      });
    },
  },

  // 7. Accounting
  accounting: {
    async getLedger(month: string) {
      return request<unknown[]>(`/api/accounting/ledger?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async getSummary(month: string) {
      return request<Summary>(`/api/accounting/summary?month=${encodeURIComponent(month)}`, {
        method: "GET",
      });
    },
    async getStatement(memberId: string, month: string) {
      return request<unknown>(
        `/api/accounting/statement/${memberId}?month=${encodeURIComponent(month)}`,
        { method: "GET" },
      );
    },
  },

  // 8. Notifications
  notifications: {
    async list() {
      return request<NotificationItem[]>("/api/notifications", { method: "GET" });
    },
    async send(notif: {
      title: string;
      message: string;
      type?: "notice" | "reminder" | "alert" | "info";
      recipient_id?: string | null;
    }) {
      return request<{ success: boolean; id: string }>("/api/notifications", {
        method: "POST",
        body: JSON.stringify(notif),
      });
    },
    async delete(id: string) {
      return request<{ success: boolean }>(`/api/notifications/${id}`, {
        method: "DELETE",
      });
    },
  },

  // 9. Settings
  settings: {
    async update(settings: Partial<Mess>) {
      return request<{ success: boolean }>("/api/settings", {
        method: "PUT",
        body: JSON.stringify(settings),
      });
    },
    async regenerateCode() {
      return request<{ success: boolean; code: string }>("/api/settings/regenerate-code", {
        method: "POST",
      });
    },
    async getInviteCode() {
      return request<{ success: boolean; code: string; show_invite_to_members?: boolean }>(
        "/api/settings/invite-code",
        { method: "GET" },
      );
    },
  },
};
