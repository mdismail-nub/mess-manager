import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { MessRecord } from "./mess-store";
import type { WorkspacePayload } from "./workspace";

function extractRequestToken(): string | undefined {
  try {
    const request = getRequest();
    if (!request?.headers) return undefined;
    const authHeader = request.headers.get("authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      return authHeader.slice(7).trim();
    }
    const guestHeader = request.headers.get("x-guest-token");
    if (guestHeader) {
      return guestHeader.trim();
    }
  } catch {
    // In environments where getRequest is unavailable
  }
  return undefined;
}

async function callInternalApi(
  pathname: string,
  options: { method?: string; body?: unknown; token?: string | undefined } = {},
): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const { handleApiRequest } = await import("../server/api-router");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
    headers["X-Guest-Token"] = options.token;
  }
  const req = new Request(`http://localhost:3000${pathname}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const res = await handleApiRequest(req);
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, data };
}

export const lookupMessByCodeFn = createServerFn({ method: "POST" })
  .validator((d: { code: string }) => {
    if (!/^\d{6}$/.test((d?.code || "").trim())) {
      throw new Error("Invalid 6-digit invitation code.");
    }
    return d;
  })
  .handler(async ({ data }) => {
    const { dbRepo } = await import("../server/db");
    const mess = await dbRepo.getMessByInviteCode(data.code.trim());
    if (!mess) return null;
    const members = await dbRepo.getMembersByMessId(mess.id);
    const sanitizedMembers = members
      .filter((m) => m.status !== "left" && m.status !== "rejected")
      .map((m) => ({
        id: m.id,
        name: m.name,
        room: m.room,
        tone: m.tone,
        role: m.role,
        status: m.status,
      }));
    return {
      id: mess.id,
      name: mess.name,
      manager: mess.manager,
      address: mess.address,
      currency: mess.currency,
      meal_categories: mess.meal_categories,
      household_categories: mess.household_categories,
      members: sanitizedMembers,
    };
  });

export const createGuestSessionFn = createServerFn({ method: "POST" })
  .validator(
    (d: { code: string; memberId?: string; name?: string; phone?: string; room?: string }) => {
      if (!/^\d{6}$/.test((d?.code || "").trim())) {
        throw new Error("Invalid 6-digit invitation code.");
      }
      return d;
    },
  )
  .handler(async ({ data }) => {
    const res = await callInternalApi("/api/auth/guest-session", {
      method: "POST",
      body: data,
    });
    if (res.status >= 400 || !res.data) {
      throw new Error(
        String(res.data?.["error"] || "Unable to create member session for this code."),
      );
    }
    return {
      token: String(res.data["token"] ?? ""),
      messId: String(res.data["mess_id"] ?? ""),
      role: String(res.data["role"] ?? "guest") as "member" | "guest",
      memberId: res.data["member_id"] ? String(res.data["member_id"]) : undefined,
    };
  });

export const createMessFn = createServerFn({ method: "POST" })
  .validator(
    (d: {
      name: string;
      manager: string;
      address?: string | undefined;
      currency?: string | undefined;
      owner_id?: string | undefined;
      token?: string | undefined;
    }) => d,
  )
  .handler(async ({ data }) => {
    const { dbRepo } = await import("../server/db");
    const { createJwtToken, generateInviteCode, generateUuid } =
      await import("../server/auth-crypto");
    const messId = generateUuid();
    const ownerId = data.owner_id || generateUuid();
    const memberId = generateUuid();
    const inviteCode = generateInviteCode();
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.slice(0, 10);

    await dbRepo.createMess({
      id: messId,
      owner_id: ownerId,
      name: data.name.trim(),
      address: data.address?.trim() || "Dhaka, Bangladesh",
      manager: data.manager.trim(),
      start_day: 1,
      currency: data.currency || "BDT (৳)",
      invite_code: inviteCode,
      show_invite_to_members: true,
      created_at: nowIso,
    });

    await dbRepo.addMember({
      id: memberId,
      mess_id: messId,
      user_id: ownerId,
      role: "admin",
      name: data.manager.trim(),
      phone: "",
      room: "A-1",
      joined: todayDate,
      status: "active",
      tone: "primary",
      created_at: nowIso,
    });

    const token = createJwtToken({
      userId: ownerId,
      role: "admin",
      messId,
      memberId,
    });

    return {
      id: messId,
      name: data.name.trim(),
      invite_code: inviteCode,
      owner_id: ownerId,
      token,
    };
  });

export const loadWorkspaceByCodeFn = createServerFn({ method: "POST" })
  .validator(
    (d: {
      code: string;
      month: string;
      memberId?: string | undefined;
      token?: string | undefined;
    }) => d,
  )
  .handler(async ({ data }): Promise<WorkspacePayload | null> => {
    const token = data.token || extractRequestToken();
    const res = await callInternalApi("/api/workspace/by-code", {
      method: "POST",
      body: { code: data.code, month: data.month, token },
      token,
    });
    if (res.status >= 400 || !res.data) return null;
    return res.data as unknown as WorkspacePayload;
  });

export const loadWorkspaceByIdFn = createServerFn({ method: "POST" })
  .validator((d: { messId: string; month: string; token?: string | undefined }) => d)
  .handler(async ({ data }): Promise<WorkspacePayload | null> => {
    const token = data.token || extractRequestToken();
    if (!token) return null;
    const res = await callInternalApi(`/api/workspace?month=${encodeURIComponent(data.month)}`, {
      method: "GET",
      token,
    });
    if (res.status >= 400 || !res.data) return null;
    return res.data as unknown as WorkspacePayload;
  });

export const saveRecordFn = createServerFn({ method: "POST" })
  .validator(
    (d: {
      messId: string;
      table: string;
      action: "insert" | "update" | "upsert" | "delete";
      payload?: unknown;
      col?: string | undefined;
      val?: unknown;
      token?: string | undefined;
    }) => d,
  )
  .handler(async ({ data }) => {
    const token = data.token || extractRequestToken();
    if (!token) {
      return { error: "Unauthorized: You must be authenticated to perform modifications." };
    }

    let endpoint = "";
    let method = "POST";
    let body: unknown = data.payload;

    if (data.table === "mess_expenses") {
      if (data.action === "insert") {
        endpoint = "/api/expenses";
        method = "POST";
      } else if (data.action === "update") {
        endpoint = `/api/expenses/${encodeURIComponent(String(data.val ?? ""))}`;
        method = "PUT";
      } else if (data.action === "delete") {
        endpoint = `/api/expenses/${encodeURIComponent(String(data.val ?? ""))}`;
        method = "DELETE";
        body = undefined;
      }
    } else if (data.table === "payments") {
      if (data.action === "insert") {
        endpoint = "/api/payments";
        method = "POST";
      } else if (data.action === "delete") {
        endpoint = `/api/payments/${encodeURIComponent(String(data.val ?? ""))}`;
        method = "DELETE";
        body = undefined;
      }
    } else if (data.table === "mess_members") {
      if (data.action === "insert") {
        endpoint = "/api/members";
        method = "POST";
      } else if (data.action === "update") {
        endpoint = `/api/members/${encodeURIComponent(String(data.val ?? ""))}/status`;
        method = "PUT";
      } else if (data.action === "delete") {
        endpoint = `/api/members/${encodeURIComponent(String(data.val ?? ""))}`;
        method = "DELETE";
        body = undefined;
      }
    } else if (data.table === "mess_meals" && data.action === "upsert") {
      endpoint = "/api/meals/daily";
      method = "POST";
      body = Array.isArray(data.payload) ? data.payload : [data.payload];
    } else if (data.table === "mess_notifications") {
      if (data.action === "insert") {
        endpoint = "/api/notifications";
        method = "POST";
      } else if (data.action === "delete") {
        endpoint = `/api/notifications/${encodeURIComponent(String(data.val ?? ""))}`;
        method = "DELETE";
        body = undefined;
      }
    } else if (data.table === "messes" && data.action === "update") {
      endpoint = "/api/settings";
      method = "PUT";
    }

    if (!endpoint) {
      return { error: `Unsupported operation: ${data.table}.${data.action}` };
    }

    const res = await callInternalApi(endpoint, { method, body, token });
    if (res.status >= 400) {
      return { error: String(res.data?.["error"] || "Failed to save record.") };
    }
    return { ok: true };
  });

export const syncMessToServerFn = createServerFn({ method: "POST" })
  .validator((d: { record: MessRecord; token?: string | undefined }) => d)
  .handler(async ({ data }) => {
    void data;
    return { ok: true };
  });
