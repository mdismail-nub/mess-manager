export interface InviteMemberSummary {
  id: string;
  name: string;
  role?: "admin" | "member";
  room?: string;
  phone?: string;
  status?: "active" | "new" | "rejected" | "left";
  tone?: string;
}

export interface InvitePayload {
  id: string;
  name: string;
  manager: string;
  code: string;
  currency?: string | undefined;
  memberCount?: number | undefined;
  members?: InviteMemberSummary[] | undefined;
  timestamp?: number | undefined;
}

/**
 * Encodes mess invite data into a URL-safe base64 token.
 */
export function encodeInviteToken(payload: InvitePayload): string {
  try {
    const json = JSON.stringify(payload);
    if (typeof window !== "undefined") {
      const utf8 = encodeURIComponent(json).replace(/%([0-9A-F]{2})/g, (_, p1) =>
        String.fromCharCode(parseInt(p1, 16)),
      );
      return btoa(utf8).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }
    return Buffer.from(json).toString("base64url");
  } catch {
    return "";
  }
}

/**
 * Decodes a URL-safe base64 token into mess invite data.
 */
export function decodeInviteToken(token: string): InvitePayload | null {
  if (!token) return null;
  try {
    let base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) base64 += "=";
    let json = "";
    if (typeof window !== "undefined") {
      const binary = atob(base64);
      json = decodeURIComponent(
        Array.from(binary)
          .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
          .join(""),
      );
    } else {
      json = Buffer.from(base64, "base64").toString("utf-8");
    }
    const data = JSON.parse(json);
    if (data && (data.id || data.name)) {
      if (Array.isArray(data.members) && (!data.memberCount || data.memberCount <= 0)) {
        data.memberCount = data.members.filter(
          (m: { status?: string }) => m.status === "active",
        ).length;
      }
      return data as InvitePayload;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates a short shareable invite URL for a mess.
 * Format: /join?code=XXXXXX
 * The join page performs a server lookup to resolve mess details from the code.
 */
export function createMessInviteLink(params: {
  id?: string;
  name?: string;
  manager?: string;
  code: string;
  currency?: string | undefined;
  memberCount?: number | undefined;
  members?:
    | Array<{
        id: string;
        name: string;
        role?: "admin" | "member";
        room?: string;
        phone?: string;
        status?: "active" | "new" | "rejected" | "left";
        tone?: string;
      }>
    | undefined;
}): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  // Short link — just the 6-digit code. The join page looks up mess details.
  return `${origin}/join?code=${encodeURIComponent(params.code)}`;
}

/**
 * Parses invite parameters from any URL query string.
 * Returns null when only a bare ?code= is present (no id/name/token) —
 * the join page will perform a server lookup for those short links.
 */
export function parseInviteFromUrl(search: string): InvitePayload | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);

    // 1. Try the encoded base64 token (legacy full links)
    const token = params.get("t") || params.get("token") || params.get("d");
    if (token) {
      const decoded = decodeInviteToken(token);
      if (decoded) return decoded;
    }

    const id = params.get("id");
    const name = params.get("name");
    const manager = params.get("mgr") || params.get("manager");
    const code = params.get("code");
    const currency = params.get("cur") || params.get("currency") || "BDT (৳)";
    const mc = params.get("mc");
    const memberCount = mc ? Number(mc) : undefined;

    // 2. Full query params (legacy links with id + name + code)
    if (id && name) {
      return {
        id,
        name,
        manager: manager || "Admin",
        code: code || "",
        currency,
        memberCount:
          typeof memberCount === "number" && !isNaN(memberCount) ? memberCount : undefined,
        timestamp: Date.now(),
      };
    }

    // 3. Short link (/join?code=XXXXXX) — return null so join page does a lookup
    // The mount effect in JoinMessPage handles ?code= via handleLookupCode()
    return null;
  } catch {
    return null;
  }
}

export function getInviteCodeFromSearch(search: string): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const rawCode = params.get("code")?.trim();
  const code = rawCode || parseInviteFromUrl(search)?.code?.trim();
  return code && /^\d{6}$/.test(code) ? code : null;
}

export interface MessInvitationLookupResult {
  id: string;
  name: string;
  manager: string;
  address?: string;
  currency?: string;
  meal_categories?: string[];
  household_categories?: string[];
  code: string;
  memberCount?: number;
  members: InviteMemberSummary[];
  source: "api" | "server" | "local";
}

/**
 * Single authoritative invitation lookup used by both URL-link (/join?code=...)
 * and manual-code entry (/). Preserves leading zeros as a 6-character string.
 */
export async function lookupMessInvitation(code: string): Promise<MessInvitationLookupResult> {
  const clean = (code || "").trim().replace(/\D/g, "").slice(0, 6);
  if (!/^\d{6}$/.test(clean)) {
    throw new Error("Enter a valid 6-digit invitation code.");
  }

  const { apiClient } = await import("./api-client");

  // 1. Primary: TypeScript REST Backend
  if (apiClient.isAvailable()) {
    try {
      const apiRes = await apiClient.workspace.previewMess(clean);
      if (apiRes.data && !apiRes.error) {
        const activeMembers = (apiRes.data.members ?? []).filter(
          (m) => m.status !== "left" && m.status !== "rejected",
        );
        return {
          id: apiRes.data.id,
          name: apiRes.data.name,
          manager: apiRes.data.manager,
          address: apiRes.data.address,
          currency: apiRes.data.currency,
          code: clean,
          memberCount: activeMembers.filter((m) => m.status === "active").length,
          members: activeMembers.map((m) => ({
            id: m.id,
            name: m.name,
            room: m.room,
            tone: m.tone,
            role: m.role,
            status: m.status,
          })),
          source: "api",
        };
      }
    } catch {
      // Fall through to server-function / local store fallback
    }
  }

  // 2. Try TypeScript server function fallback
  try {
    const { lookupMessByCodeFn } = await import("./mess.functions");
    const serverResult = await lookupMessByCodeFn({ data: { code: clean } });
    if (serverResult) {
      const activeMembers = (serverResult.members ?? []).filter(
        (m) => m.status !== "left" && m.status !== "rejected",
      );
      return {
        id: serverResult.id,
        name: serverResult.name,
        manager: serverResult.manager,
        address: serverResult.address,
        currency: serverResult.currency,
        meal_categories: serverResult.meal_categories,
        household_categories: serverResult.household_categories,
        code: clean,
        memberCount: activeMembers.filter((m) => m.status === "active").length,
        members: activeMembers.map((m) => ({
          id: m.id,
          name: m.name,
          room: m.room,
          tone: m.tone,
          role: m.role,
          status: m.status,
        })),
        source: "server",
      };
    }
  } catch {
    // Fall through to local store fallback
  }

  // 3. Check local mess store fallback (browser/offline cache)
  if (typeof window !== "undefined") {
    const { findMessByInviteCode } = await import("./mess-store");
    const local = findMessByInviteCode(clean);
    if (local) {
      const activeMembers = (local.members ?? []).filter(
        (m) => m.status !== "left" && m.status !== "rejected",
      );
      return {
        id: local.mess.id,
        name: local.mess.name,
        manager: local.mess.manager,
        address: local.mess.address,
        currency: local.mess.currency,
        meal_categories: local.mess.meal_categories,
        household_categories: local.mess.household_categories,
        code: clean,
        memberCount: activeMembers.filter((m) => m.status === "active").length,
        members: activeMembers.map((m) => ({
          id: m.id,
          name: m.name,
          room: m.room,
          tone: m.tone,
          role: m.role,
          status: m.status,
        })),
        source: "local",
      };
    }
  }

  throw new Error(
    "This invitation code is invalid or expired. Ask the mess admin for the current code.",
  );
}
