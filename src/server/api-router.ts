import { buildLedger, mealRate } from "../lib/accounting.ts";
import {
  createJwtToken,
  generateInviteCode,
  generateSecureToken,
  generateUuid,
  hashPassword,
  sha256,
  verifyJwtToken,
  verifyPassword,
  type JwtClaims,
} from "./auth-crypto.ts";
import { checkDatabaseStatus, dbRepo, type DbMess } from "./db.ts";
import {
  buildGoogleAuthUrl,
  decodeStateCookie,
  encodeStateCookie,
  exchangeCodeForIdToken,
  getGoogleConfig,
  isGoogleConfigured,
  readCookie,
  verifyGoogleIdToken,
} from "./google-auth.ts";

const GOOGLE_STATE_COOKIE = "google_oauth_state";
const GOOGLE_EXCHANGE_ROLES = new Set(["google_exchange", "google_exchange_new"]);

const startedAt = Date.now();

type MessEventListener = (payload: { type: string; ts: number }) => void;

const sseHolder = globalThis as unknown as {
  __MESS_SSE_LISTENERS__?: Map<string, Set<MessEventListener>> | undefined;
};

function getSseMap(): Map<string, Set<MessEventListener>> {
  if (!sseHolder.__MESS_SSE_LISTENERS__) {
    sseHolder.__MESS_SSE_LISTENERS__ = new Map();
  }
  return sseHolder.__MESS_SSE_LISTENERS__;
}

export function emitMessEvent(messId: string, type: string): void {
  if (!messId) return;
  const listeners = getSseMap().get(messId);
  if (!listeners || listeners.size === 0) return;
  const payload = { type, ts: Date.now() };
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {
      // ignore closed listener
    }
  }
}

function isOriginAllowed(request: Request, origin: string): boolean {
  try {
    const reqUrl = new URL(request.url);
    if (origin === reqUrl.origin) return true;
  } catch {
    // ignore
  }
  const allowedEnv = process.env["CORS_ALLOWED_ORIGINS"];
  if (allowedEnv) {
    const list = allowedEnv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.includes(origin)) return true;
  }
  if (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")) {
    return true;
  }
  return false;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Guest-Token, X-Requested-With, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && isOriginAllowed(request, origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}

function jsonResponse(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...corsHeaders(request),
    },
  });
}

function errResponse(request: Request, message: string, status = 400): Response {
  return jsonResponse(request, { error: message }, status);
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function currentDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isValidMonth(month: string): boolean {
  return /^\d{4}-\d{2}$/.test(month);
}

function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function extractToken(request: Request, allowQueryToken = false): string | null {
  const auth = request.headers.get("authorization");
  if (auth && auth.startsWith("Bearer ")) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const guest = request.headers.get("x-guest-token");
  if (guest && guest.trim()) {
    return guest.trim();
  }
  if (allowQueryToken) {
    try {
      const q = new URL(request.url).searchParams.get("token")?.trim();
      if (q) return q;
    } catch {
      // ignore
    }
  }
  return null;
}

async function authenticate(
  request: Request,
  options: { allowQueryToken?: boolean } = {},
): Promise<JwtClaims | null> {
  const token = extractToken(request, Boolean(options.allowQueryToken));
  if (!token) return null;

  const tokenHash = sha256(token);
  const authSession = await dbRepo.getAuthSessionByTokenHash(tokenHash);
  if (authSession) {
    const now = Math.floor(Date.now() / 1000);
    // One-time Google exchange codes are not API credentials.
    if (
      authSession.revoked ||
      authSession.expires_at <= now ||
      GOOGLE_EXCHANGE_ROLES.has(authSession.role)
    ) {
      return null;
    }
    return {
      userId: authSession.user_id,
      role: authSession.role,
      messId: authSession.mess_id,
      memberId: authSession.member_id ?? undefined,
      issuedAt: Math.floor(Date.now() / 1000),
      expiresAt: authSession.expires_at,
    };
  }

  const jwtClaims = verifyJwtToken(token);
  if (jwtClaims) return jwtClaims;

  const guest = await dbRepo.getGuestSession(token);
  if (guest) {
    return {
      userId: guest.token,
      role: guest.role,
      messId: guest.mess_id,
      memberId: guest.member_id ?? undefined,
      issuedAt: Math.floor(Date.now() / 1000),
      expiresAt: guest.expires_at,
    };
  }
  return null;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const data = await request.json();
    if (data && typeof data === "object") {
      return data as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function readJsonAny(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function computeSummary(messId: string, month: string) {
  const [members, meals, expenses, payments] = await Promise.all([
    dbRepo.getMembersByMessId(messId),
    dbRepo.getMealsByMessAndMonth(messId, month),
    dbRepo.getExpensesByMessAndMonth(messId, month),
    dbRepo.getPaymentsByMessAndMonth(messId, month),
  ]);

  const food = expenses
    .filter((e) => e.type === "meal")
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  const household = expenses
    .filter((e) => e.type === "household")
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  const total_meals = meals.reduce(
    (s, m) => s + Number(m.breakfast || 0) + Number(m.lunch || 0) + Number(m.dinner || 0),
    0,
  );
  const deposits = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const active_members = members.filter((m) => m.status === "active").length;
  const rate = mealRate(food, total_meals);
  const sharedPerActive = active_members > 0 ? household / active_members : 0;

  return {
    mess: undefined as DbMess | undefined,
    members,
    meals,
    expenses,
    payments,
    rate,
    sharedPerActive,
    summary: {
      food,
      household,
      total_meals,
      deposits,
      active_members,
    },
  };
}

async function buildWorkspacePayload(mess: DbMess, month: string, claims: JwtClaims | null) {
  const data = await computeSummary(mess.id, month);
  const isAdmin = claims?.role === "admin" && claims.messId === mess.id;
  const isGuestMember = !isAdmin && claims?.messId === mess.id;
  const myMemberId = claims?.memberId ?? null;
  const notifications = await dbRepo.getNotifications(mess.id, myMemberId ?? undefined, isAdmin);

  const visibleMess = isAdmin
    ? mess
    : mess.show_invite_to_members
      ? mess
      : { ...mess, invite_code: "" };

  const sanitizedMembers = isAdmin
    ? data.members
    : data.members.map((m) => ({
        ...m,
        phone: m.id === myMemberId ? m.phone : "",
      }));

  return {
    mess: visibleMess,
    members: sanitizedMembers,
    meals: data.meals,
    expenses: data.expenses,
    payments: data.payments,
    summary: data.summary,
    notifications,
    isAdmin,
    isGuestMember,
    own: myMemberId,
    myMemberId,
    userId: isGuestMember ? myMemberId : (claims?.userId ?? myMemberId ?? null),
  };
}

function redirectResponse(location: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(null, { status: 302, headers: { Location: location, ...extraHeaders } });
}

function googleErrorRedirect(request: Request, error: string): Response {
  const origin = new URL(request.url).origin;
  return redirectResponse(`${origin}/auth?error=${encodeURIComponent(error)}`, {
    "Set-Cookie": `${GOOGLE_STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0`,
  });
}

async function issueAdminSession(user: {
  id: string;
  role: string;
  mess_id: string;
  memberId?: string | null | undefined;
}): Promise<string> {
  const token = createJwtToken({
    userId: user.id,
    role: user.role,
    messId: user.mess_id,
    memberId: user.memberId ?? undefined,
  });
  await dbRepo.createAuthSession({
    id: generateUuid(),
    token_hash: sha256(token),
    user_id: user.id,
    mess_id: user.mess_id,
    member_id: user.memberId ?? null,
    role: user.role,
    expires_at: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
    revoked: false,
    created_at: new Date().toISOString(),
  });
  return token;
}

export async function handleApiRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  try {
    // 0. Health check
    if (pathname === "/api/health" && method === "GET") {
      const database = await checkDatabaseStatus();
      return jsonResponse(request, {
        status: "ok",
        service: "Shared Table Ledger API",
        framework: "TypeScript / Node.js",
        version: "2.0.0",
        database,
        uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
      });
    }

    // 1. Auth: Register Admin
    if (
      (pathname === "/api/auth/register" || pathname === "/api/auth/register-admin") &&
      method === "POST"
    ) {
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const email = String(body["email"] ?? "")
        .trim()
        .toLowerCase();
      const password = String(body["password"] ?? "");
      const name = String(body["name"] ?? "").trim();
      const messName = String(body["messName"] ?? "").trim() || "My Mess";
      const currency = String(body["currency"] ?? "").trim() || "BDT (৳)";

      if (!email || !password || !name) {
        return errResponse(request, "Please fill in all required fields", 400);
      }
      if (password.length < 6) {
        return errResponse(request, "Password must be at least 6 characters", 400);
      }
      if (messName.length < 2 || messName.length > 80) {
        return errResponse(request, "Mess name must be between 2 and 80 characters.", 400);
      }

      const existing = await dbRepo.getUserByEmail(email);
      if (existing) {
        return errResponse(request, "An account with this email already exists.", 400);
      }

      const userId = generateUuid();
      const messId = generateUuid();
      const memberId = generateUuid();
      const code = generateInviteCode();
      const nowDate = currentDate();
      const nowIso = new Date().toISOString();

      await dbRepo.createMess({
        id: messId,
        owner_id: userId,
        name: messName,
        address: "",
        manager: name,
        start_day: 1,
        currency,
        invite_code: code,
        show_invite_to_members: true,
        created_at: nowIso,
      });

      await dbRepo.addMember({
        id: memberId,
        mess_id: messId,
        user_id: userId,
        role: "admin",
        name,
        phone: "",
        room: "A-1",
        joined: nowDate,
        status: "active",
        tone: "primary",
        created_at: nowIso,
      });

      await dbRepo.createUser({
        id: userId,
        email,
        password_hash: hashPassword(password),
        name,
        mess_id: messId,
        role: "admin",
        created_at: nowIso,
      });

      const token = createJwtToken({
        userId,
        role: "admin",
        messId,
        memberId,
      });
      const expiresAt = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
      await dbRepo.createAuthSession({
        id: generateUuid(),
        token_hash: sha256(token),
        user_id: userId,
        mess_id: messId,
        member_id: memberId,
        role: "admin",
        expires_at: expiresAt,
        revoked: false,
        created_at: nowIso,
      });

      return jsonResponse(request, {
        success: true,
        userId,
        email,
        name,
        messId,
        role: "admin",
        memberId,
        token,
        inviteCode: code,
        createdAt: nowDate,
      });
    }

    // 2. Auth: Login
    if (pathname === "/api/auth/login" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const email = String(body["email"] ?? "")
        .trim()
        .toLowerCase();
      const password = String(body["password"] ?? "");
      if (!email || !password) {
        return errResponse(request, "Email and password are required", 400);
      }

      const user = await dbRepo.getUserByEmail(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return errResponse(request, "Invalid email or password", 401);
      }

      const [mess, members] = await Promise.all([
        dbRepo.getMessById(user.mess_id),
        dbRepo.getMembersByMessId(user.mess_id),
      ]);
      const adminMember = members.find((m) => m.user_id === user.id || m.role === "admin");
      const token = createJwtToken({
        userId: user.id,
        role: user.role,
        messId: user.mess_id,
        memberId: adminMember?.id,
      });
      const nowIso = new Date().toISOString();
      const expiresAt = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
      await dbRepo.createAuthSession({
        id: generateUuid(),
        token_hash: sha256(token),
        user_id: user.id,
        mess_id: user.mess_id,
        member_id: adminMember?.id ?? null,
        role: user.role,
        expires_at: expiresAt,
        revoked: false,
        created_at: nowIso,
      });

      return jsonResponse(request, {
        userId: user.id,
        email: user.email,
        name: user.name,
        messId: user.mess_id,
        role: user.role,
        memberId: adminMember?.id ?? null,
        token,
        inviteCode: mess?.invite_code ?? "",
        createdAt: user.created_at,
      });
    }

    // 2b. Auth: Logout (revoke active token)
    if (pathname === "/api/auth/logout" && method === "POST") {
      const token = extractToken(request);
      if (token) {
        await dbRepo.revokeSessionByToken(token, sha256(token));
      }
      return jsonResponse(request, { success: true });
    }

    // 2c. Auth: Google Sign-In status (lets the UI explain setup state)
    if (pathname === "/api/auth/google/status" && method === "GET") {
      return jsonResponse(request, { configured: isGoogleConfigured() });
    }

    // 2d. Auth: Start Google Sign-In (OpenID Connect authorization code flow)
    if (pathname === "/api/auth/google" && method === "GET") {
      const config = getGoogleConfig(request);
      if (!config) return googleErrorRedirect(request, "google_not_configured");

      const messNameParam = url.searchParams.get("messName")?.trim().slice(0, 80);
      const currencyParam = url.searchParams.get("currency")?.trim().slice(0, 20);
      const state = generateSecureToken(24);
      const nonce = generateSecureToken(24);
      const cookieValue = encodeStateCookie({
        state,
        nonce,
        messName: messNameParam || undefined,
        currency: currencyParam || undefined,
        exp: Math.floor(Date.now() / 1000) + 600,
      });
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      return redirectResponse(buildGoogleAuthUrl(config, state, nonce), {
        "Set-Cookie": `${GOOGLE_STATE_COOKIE}=${encodeURIComponent(cookieValue)}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600${secure}`,
      });
    }

    // 2e. Auth: Google Sign-In callback
    if (pathname === "/api/auth/google/callback" && method === "GET") {
      const config = getGoogleConfig(request);
      if (!config) return googleErrorRedirect(request, "google_not_configured");
      if (url.searchParams.get("error")) {
        return googleErrorRedirect(request, "google_cancelled");
      }
      const code = url.searchParams.get("code");
      const stateParam = url.searchParams.get("state");
      const statePayload = decodeStateCookie(readCookie(request, GOOGLE_STATE_COOKIE));
      if (!code || !statePayload || statePayload.state !== stateParam) {
        return googleErrorRedirect(request, "google_failed");
      }

      let profile;
      try {
        const idToken = await exchangeCodeForIdToken(config, code);
        profile = await verifyGoogleIdToken(idToken, {
          clientId: config.clientId,
          nonce: statePayload.nonce,
        });
      } catch {
        return googleErrorRedirect(request, "google_failed");
      }

      // Existing account with this (Google-verified) email: sign in to it.
      // No duplicate account is created and linking only ever happens on a
      // verified email, so this cannot be used to take over an account.
      let user = await dbRepo.getUserByEmail(profile.email);
      let isNewUser = false;
      let memberId: string | null = null;

      if (!user) {
        isNewUser = true;
        const userId = generateUuid();
        const messId = generateUuid();
        memberId = generateUuid();
        const firstName = profile.name.split(/\s+/)[0] || "My";
        const messName =
          statePayload.messName && statePayload.messName.length >= 2
            ? statePayload.messName
            : `${firstName}'s Mess`;
        const currency = statePayload.currency || "BDT (৳)";
        const nowIso = new Date().toISOString();

        await dbRepo.createMess({
          id: messId,
          owner_id: userId,
          name: messName,
          address: "",
          manager: profile.name,
          start_day: 1,
          currency,
          invite_code: generateInviteCode(),
          show_invite_to_members: true,
          created_at: nowIso,
        });
        await dbRepo.addMember({
          id: memberId,
          mess_id: messId,
          user_id: userId,
          role: "admin",
          name: profile.name,
          phone: "",
          room: "A-1",
          joined: currentDate(),
          status: "active",
          tone: "primary",
          created_at: nowIso,
        });
        await dbRepo.createUser({
          id: userId,
          email: profile.email,
          // Random unusable password: Google accounts sign in with Google.
          password_hash: hashPassword(generateSecureToken(32)),
          name: profile.name,
          mess_id: messId,
          role: "admin",
          created_at: nowIso,
        });
        user = await dbRepo.getUserByEmail(profile.email);
        if (!user) return googleErrorRedirect(request, "google_failed");
      } else {
        const members = await dbRepo.getMembersByMessId(user.mess_id);
        memberId = members.find((m) => m.user_id === user!.id || m.role === "admin")?.id ?? null;
      }

      // Hand the browser a one-time, 2-minute exchange code instead of the
      // session token itself, so no credential sits in the URL/history.
      const exchangeCode = generateSecureToken(32);
      await dbRepo.createAuthSession({
        id: generateUuid(),
        token_hash: sha256(exchangeCode),
        user_id: user.id,
        mess_id: user.mess_id,
        member_id: memberId,
        role: isNewUser ? "google_exchange_new" : "google_exchange",
        expires_at: Math.floor(Date.now() / 1000) + 120,
        revoked: false,
        created_at: new Date().toISOString(),
      });

      const origin = new URL(request.url).origin;
      return redirectResponse(`${origin}/auth?google_code=${exchangeCode}`, {
        "Set-Cookie": `${GOOGLE_STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0`,
      });
    }

    // 2f. Auth: Exchange the one-time Google code for a normal session
    if (pathname === "/api/auth/google/exchange" && method === "POST") {
      const body = await readJsonBody(request);
      const code = String(body?.["code"] ?? "").trim();
      if (!code) return errResponse(request, "Missing sign-in code", 400);

      const exchange = await dbRepo.getAuthSessionByTokenHash(sha256(code));
      const now = Math.floor(Date.now() / 1000);
      if (
        !exchange ||
        exchange.revoked ||
        exchange.expires_at <= now ||
        !GOOGLE_EXCHANGE_ROLES.has(exchange.role)
      ) {
        return errResponse(request, "This Google sign-in link has expired. Please try again.", 401);
      }
      // Single use: revoke before issuing the real session.
      await dbRepo.revokeSessionByToken(code, sha256(code));

      const user = await dbRepo.getUserById(exchange.user_id);
      if (!user) return errResponse(request, "Account not found", 401);
      const mess = await dbRepo.getMessById(user.mess_id);
      const token = await issueAdminSession({
        id: user.id,
        role: user.role,
        mess_id: user.mess_id,
        memberId: exchange.member_id,
      });

      return jsonResponse(request, {
        userId: user.id,
        email: user.email,
        name: user.name,
        messId: user.mess_id,
        role: user.role,
        memberId: exchange.member_id,
        token,
        inviteCode: mess?.invite_code ?? "",
        messName: mess?.name ?? "",
        currency: mess?.currency ?? "BDT (৳)",
        isNewUser: exchange.role === "google_exchange_new",
        createdAt: user.created_at,
      });
    }

    // 3. Auth: Create Guest/Member Session
    if (
      (pathname === "/api/auth/guest-session" || pathname === "/api/guest/session") &&
      method === "POST"
    ) {
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const code = String(body["code"] ?? "").trim();
      if (!/^\d{6}$/.test(code)) {
        return errResponse(request, "Invitation code must be exactly 6 numeric digits.", 400);
      }

      const mess = await dbRepo.getMessByInviteCode(code);
      if (!mess) {
        return errResponse(
          request,
          "This invitation code is invalid or expired. Ask the mess admin for the current code.",
          404,
        );
      }

      const rawMemberId = body["memberId"];
      let resolvedMemberId: string | null =
        typeof rawMemberId === "string" && rawMemberId.trim() && rawMemberId !== "new"
          ? rawMemberId.trim()
          : null;
      const name = typeof body["name"] === "string" ? body["name"].trim() : "";
      const phone = typeof body["phone"] === "string" ? body["phone"].trim().slice(0, 30) : "";
      const room =
        typeof body["room"] === "string" && body["room"].trim()
          ? body["room"].trim().slice(0, 30)
          : "Unassigned";

      if (resolvedMemberId) {
        const existing = await dbRepo.getMemberById(resolvedMemberId);
        if (
          !existing ||
          existing.mess_id !== mess.id ||
          existing.role !== "member" ||
          existing.status === "left" ||
          existing.status === "rejected"
        ) {
          if (name) {
            resolvedMemberId = null;
          } else {
            return errResponse(
              request,
              "This member invitation is no longer available. Ask the mess admin for a current invitation.",
              404,
            );
          }
        }
      }

      if (!resolvedMemberId && name) {
        if (name.length < 1 || name.length > 80) {
          return errResponse(request, "Member name must be between 1 and 80 characters.", 400);
        }
        const currentMembers = await dbRepo.getMembersByMessId(mess.id);
        const normalizedName = name.toLowerCase();
        const normalizedPhone = phone.replace(/\s+/g, "");
        const existingMatch = currentMembers.find((m) => {
          if (m.role !== "member" || m.status === "left" || m.status === "rejected") return false;
          if (m.name.trim().toLowerCase() !== normalizedName) return false;
          const existingPhone = (m.phone || "").replace(/\s+/g, "");
          if (normalizedPhone && existingPhone) return normalizedPhone === existingPhone;
          return true;
        });

        if (existingMatch) {
          resolvedMemberId = existingMatch.id;
        } else {
          const tones = ["mint", "peach", "lime", "cyan"] as const;
          const tone = tones[currentMembers.length % tones.length] || "mint";
          const newId = generateUuid();

          await dbRepo.addMember({
            id: newId,
            mess_id: mess.id,
            user_id: null,
            role: "member",
            name,
            phone,
            room,
            joined: currentDate(),
            status: "new",
            tone,
            created_at: new Date().toISOString(),
          });
          resolvedMemberId = newId;

          await dbRepo.addNotification({
            id: generateUuid(),
            mess_id: mess.id,
            sender_id: newId,
            recipient_id: null,
            title: "New Member Joined",
            message: `${name} joined the mess via invite link.`,
            type: "notice",
            created_at: new Date().toISOString(),
          });
          emitMessEvent(mess.id, "member-joined");
        }
      }

      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + 365 * 24 * 3600;
      const guestToken = `gst_${generateSecureToken(24)}`;
      const role = resolvedMemberId ? "member" : "guest";

      await dbRepo.createGuestSession({
        id: generateUuid(),
        token: guestToken,
        mess_id: mess.id,
        member_id: resolvedMemberId,
        role,
        expires_at: expiresAt,
        revoked: false,
        created_at: new Date().toISOString(),
      });

      return jsonResponse(request, {
        token: guestToken,
        mess_id: mess.id,
        member_id: resolvedMemberId,
        role,
        expires_at: expiresAt,
      });
    }

    // 4. Public Invite Preview: /api/workspace/preview/:code, /api/invites/:code, /api/invite/:code
    const previewMatch =
      pathname.match(/^\/api\/workspace\/preview\/([^/]+)$/) ||
      pathname.match(/^\/api\/invites?\/([^/]+)$/);
    if (previewMatch && method === "GET") {
      const code = decodeURIComponent(previewMatch[1] ?? "").trim();
      if (!/^\d{6}$/.test(code)) {
        return errResponse(request, "Invitation code must be exactly 6 numeric digits.", 400);
      }
      const mess = await dbRepo.getMessByInviteCode(code);
      if (!mess) {
        return errResponse(
          request,
          "No mess found for that invitation code. It may be invalid, expired, or replaced by a newer code.",
          404,
        );
      }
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

      return jsonResponse(request, {
        id: mess.id,
        name: mess.name,
        manager: mess.manager,
        address: mess.address,
        currency: mess.currency,
        members: sanitizedMembers,
      });
    }

    // 5. Public/Token Workspace by Code
    if (pathname === "/api/workspace/by-code" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const code = String(body["code"] ?? "").trim();
      const rawMonth = String(body["month"] ?? "");
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();

      if (!/^\d{6}$/.test(code)) {
        return errResponse(request, "Invitation code must be exactly 6 numeric digits.", 400);
      }

      const mess = await dbRepo.getMessByInviteCode(code);
      if (!mess) {
        return errResponse(request, "Mess not found with provided code", 404);
      }

      let claims: JwtClaims | null = null;
      if (typeof body["token"] === "string" && body["token"].trim()) {
        const fakeReq = new Request(request.url, {
          headers: { Authorization: `Bearer ${body["token"].trim()}` },
        });
        claims = await authenticate(fakeReq);
      } else {
        claims = await authenticate(request);
      }

      const payload = await buildWorkspacePayload(mess, month, claims);
      return jsonResponse(request, payload);
    }

    // All routes below require authentication
    const claims = await authenticate(request, {
      allowQueryToken: pathname === "/api/events" && method === "GET",
    });
    if (!claims) {
      return errResponse(request, "Unauthorized: Missing or invalid authentication token", 401);
    }

    const mess = await dbRepo.getMessById(claims.messId);
    if (!mess) {
      return errResponse(request, "Mess not found", 404);
    }
    const isAdmin = claims.role === "admin";

    // 5b. Real-time Server-Sent Events (SSE) stream for instant admin -> member sync
    if (pathname === "/api/events" && method === "GET") {
      const encoder = new TextEncoder();
      let cleanup: (() => void) | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const listeners = getSseMap();
          let set = listeners.get(mess.id);
          if (!set) {
            set = new Set();
            listeners.set(mess.id, set);
          }

          const send = (eventName: string, data: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          };

          const listener: MessEventListener = (payload) => {
            send("mess-updated", payload);
          };
          set.add(listener);

          send("connected", { messId: mess.id, ts: Date.now() });

          const keepAlive = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
            } catch {
              clearInterval(keepAlive);
            }
          }, 25000);

          cleanup = () => {
            clearInterval(keepAlive);
            set?.delete(listener);
            if (set && set.size === 0) {
              listeners.delete(mess.id);
            }
          };

          request.signal?.addEventListener("abort", () => {
            cleanup?.();
            try {
              controller.close();
            } catch {
              // already closed
            }
          });
        },
        cancel() {
          cleanup?.();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          ...corsHeaders(request),
        },
      });
    }

    // 6. Auth: /api/auth/me
    if (pathname === "/api/auth/me" && method === "GET") {
      const user = await dbRepo.getUserById(claims.userId);
      return jsonResponse(request, {
        id: claims.userId,
        role: claims.role,
        mess_id: claims.messId,
        ...(claims.memberId ? { member_id: claims.memberId } : {}),
        ...(user ? { email: user.email, name: user.name } : {}),
      });
    }

    // 7. Workspace
    if (pathname === "/api/workspace" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const payload = await buildWorkspacePayload(mess, month, claims);
      return jsonResponse(request, payload);
    }

    // 8. Members
    if (pathname === "/api/members" && method === "GET") {
      const members = await dbRepo.getMembersByMessId(mess.id);
      return jsonResponse(
        request,
        isAdmin
          ? members
          : members.map((m) => ({
              ...m,
              phone: m.id === claims.memberId ? m.phone : "",
            })),
      );
    }

    if (pathname === "/api/members" && method === "POST") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const name = String(body["name"] ?? "").trim();
      if (name.length < 1 || name.length > 80) {
        return errResponse(request, "Member name must be between 1 and 80 characters.", 400);
      }
      const phone = String(body["phone"] ?? "")
        .trim()
        .slice(0, 30);
      const room = String(body["room"] ?? "")
        .trim()
        .slice(0, 30);
      const currentMembers = await dbRepo.getMembersByMessId(mess.id);
      const tones = ["mint", "peach", "lime", "cyan"] as const;
      const tone =
        String(body["tone"] ?? "") || tones[currentMembers.length % tones.length] || "mint";
      const id = generateUuid();

      await dbRepo.addMember({
        id,
        mess_id: mess.id,
        user_id: null,
        role: "member",
        name,
        phone,
        room,
        joined: currentDate(),
        status: "active",
        tone,
        created_at: new Date().toISOString(),
      });
      emitMessEvent(mess.id, "member-added");
      return jsonResponse(request, { success: true, id });
    }

    const memberStatusMatch = pathname.match(/^\/api\/members\/([^/]+)\/status$/);
    if (memberStatusMatch && method === "PUT") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const memberId = decodeURIComponent(memberStatusMatch[1] ?? "");
      const body = await readJsonBody(request);
      const status = String(body?.["status"] ?? "");
      if (status !== "active" && status !== "new" && status !== "left" && status !== "rejected") {
        return errResponse(
          request,
          "Member status must be 'active', 'new', 'rejected', or 'left'.",
          400,
        );
      }
      const target = await dbRepo.getMemberById(memberId);
      if (!target || target.mess_id !== mess.id) {
        return errResponse(request, "Member not found in your mess", 404);
      }
      await dbRepo.updateMemberStatus(memberId, status);
      if (status === "active" && target.status !== "active") {
        await dbRepo.addNotification({
          id: generateUuid(),
          mess_id: mess.id,
          sender_id: claims.memberId ?? null,
          recipient_id: target.id,
          title: "Membership approved",
          message: `${target.name} has been verified by the mess admin.`,
          type: "info",
          created_at: new Date().toISOString(),
        });
      }
      emitMessEvent(mess.id, "member-status-updated");
      return jsonResponse(request, { success: true });
    }

    const memberDeleteMatch = pathname.match(/^\/api\/members\/([^/]+)$/);
    if (memberDeleteMatch && method === "DELETE") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const memberId = decodeURIComponent(memberDeleteMatch[1] ?? "");
      const target = await dbRepo.getMemberById(memberId);
      if (!target || target.mess_id !== mess.id) {
        return errResponse(request, "Member not found in your mess", 404);
      }
      if (target.role === "admin") {
        return errResponse(request, "Cannot delete the mess admin.", 400);
      }
      await dbRepo.deleteMember(memberId);
      emitMessEvent(mess.id, "member-deleted");
      return jsonResponse(request, { success: true });
    }

    // 9. Meals
    if (pathname === "/api/meals" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const meals = await dbRepo.getMealsByMessAndMonth(mess.id, month);
      return jsonResponse(request, meals);
    }

    if (pathname === "/api/meals/daily" && method === "POST") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const raw = await readJsonAny(request);
      const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const toSave = [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const member_id = String(row["member_id"] ?? "");
        const date = String(row["date"] ?? currentDate()).slice(0, 10);
        if (!isValidDate(date)) {
          return errResponse(request, "Please provide a valid meal date (YYYY-MM-DD).", 400);
        }
        const breakfast = Number(row["breakfast"] ?? 0);
        const lunch = Number(row["lunch"] ?? 0);
        const dinner = Number(row["dinner"] ?? 0);
        if (!member_id) continue;
        if (
          breakfast < 0 ||
          breakfast > 10 ||
          lunch < 0 ||
          lunch > 10 ||
          dinner < 0 ||
          dinner > 10
        ) {
          return errResponse(request, "Meal count must be between 0 and 10 per slot.", 400);
        }
        const member = await dbRepo.getMemberById(member_id);
        if (!member || member.mess_id !== mess.id) {
          return errResponse(request, "Member does not belong to your mess.", 403);
        }
        toSave.push({
          mess_id: mess.id,
          member_id,
          date,
          breakfast,
          lunch,
          dinner,
        });
      }
      await dbRepo.upsertMeals(toSave);
      emitMessEvent(mess.id, "meals-updated");
      return jsonResponse(request, { success: true, count: toSave.length });
    }

    // 10. Expenses
    if (pathname === "/api/expenses" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const expenses = await dbRepo.getExpensesByMessAndMonth(mess.id, month);
      return jsonResponse(request, expenses);
    }

    if ((pathname === "/api/expenses" || pathname === "/api/expenses/bulk") && method === "POST") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const raw = await readJsonAny(request);
      if (!raw || typeof raw !== "object") return errResponse(request, "Invalid JSON body", 400);

      const isBulkEndpoint = pathname === "/api/expenses/bulk";
      const rawItems = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as Record<string, unknown>)["items"])
          ? ((raw as Record<string, unknown>)["items"] as unknown[])
          : isBulkEndpoint
            ? null
            : [raw];

      if (!rawItems || rawItems.length === 0) {
        return errResponse(request, "Please provide at least one expense to save.", 400);
      }
      if (rawItems.length > 100) {
        return errResponse(request, "You can add up to 100 expenses at once.", 400);
      }

      const isBatch =
        isBulkEndpoint ||
        Array.isArray(raw) ||
        Array.isArray((raw as Record<string, unknown>)["items"]);
      const nowIso = new Date().toISOString();
      const validated: Array<{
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
      }> = [];

      for (let idx = 0; idx < rawItems.length; idx++) {
        const entry = rawItems[idx];
        if (!entry || typeof entry !== "object") {
          return errResponse(request, `Expense row #${idx + 1} is invalid.`, 400);
        }
        const body = entry as Record<string, unknown>;
        const type = String(body["type"] ?? "meal");
        if (type !== "meal" && type !== "household") {
          return errResponse(
            request,
            isBatch
              ? `Row #${idx + 1}: Expense type must be either 'meal' or 'household'.`
              : "Expense type must be either 'meal' or 'household'.",
            400,
          );
        }
        const amount = Number(body["amount"] ?? 0);
        if (!Number.isFinite(amount) || amount <= 0 || amount >= 10000000) {
          return errResponse(
            request,
            isBatch
              ? `Row #${idx + 1}: Amount must be greater than ৳0 and less than ৳10,000,000.`
              : "Amount must be greater than ৳0 and less than ৳10,000,000.",
            400,
          );
        }
        const category =
          String(body["category"] ?? "")
            .trim()
            .slice(0, 60) || "Other";
        const description = String(body["description"] ?? "")
          .trim()
          .slice(0, 300);
        const date = String(body["date"] ?? currentDate()).slice(0, 10);
        if (!isValidDate(date)) {
          return errResponse(
            request,
            isBatch
              ? `Row #${idx + 1}: Please provide a valid expense date (YYYY-MM-DD).`
              : "Please provide a valid expense date (YYYY-MM-DD).",
            400,
          );
        }
        const methodName =
          String(body["method"] ?? "Cash")
            .trim()
            .slice(0, 40) || "Cash";
        const member_id =
          typeof body["member_id"] === "string" && body["member_id"].trim()
            ? body["member_id"].trim()
            : null;

        if (member_id) {
          const mem = await dbRepo.getMemberById(member_id);
          if (!mem || mem.mess_id !== mess.id) {
            return errResponse(request, "Member does not belong to your mess.", 403);
          }
        }

        validated.push({
          id: generateUuid(),
          mess_id: mess.id,
          date,
          type,
          category,
          description,
          amount,
          member_id,
          method: methodName,
          created_at: nowIso,
        });
      }

      if (!isBatch && validated.length === 1) {
        const single = validated[0]!;
        await dbRepo.addExpense(single);
        emitMessEvent(mess.id, "expense-added");
        return jsonResponse(request, { success: true, id: single.id });
      }

      await dbRepo.addExpenses(validated);
      emitMessEvent(mess.id, "expense-added");
      return jsonResponse(request, {
        success: true,
        count: validated.length,
        ids: validated.map((e) => e.id),
        items: validated,
      });
    }

    const expenseIdMatch = pathname.match(/^\/api\/expenses\/([^/]+)$/);
    if (expenseIdMatch && method === "PUT") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const expenseId = decodeURIComponent(expenseIdMatch[1] ?? "");
      const existing = await dbRepo.getExpenseById(expenseId);
      if (!existing || existing.mess_id !== mess.id) {
        return errResponse(request, "Expense not found in your mess", 404);
      }
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const type = body["type"] !== undefined ? String(body["type"]) : existing.type;
      if (type !== "meal" && type !== "household") {
        return errResponse(request, "Expense type must be either 'meal' or 'household'.", 400);
      }
      const amount = body["amount"] !== undefined ? Number(body["amount"]) : existing.amount;
      if (!Number.isFinite(amount) || amount <= 0 || amount >= 10000000) {
        return errResponse(
          request,
          "Amount must be greater than ৳0 and less than ৳10,000,000.",
          400,
        );
      }

      const nextDate =
        body["date"] !== undefined ? String(body["date"]).slice(0, 10) : existing.date;
      if (!isValidDate(nextDate)) {
        return errResponse(request, "Please provide a valid expense date (YYYY-MM-DD).", 400);
      }

      await dbRepo.updateExpense({
        ...existing,
        date: nextDate,
        type,
        category:
          body["category"] !== undefined
            ? String(body["category"]).trim().slice(0, 60)
            : existing.category,
        description:
          body["description"] !== undefined
            ? String(body["description"]).trim().slice(0, 300)
            : existing.description,
        amount,
        method:
          body["method"] !== undefined
            ? String(body["method"]).trim().slice(0, 40)
            : existing.method,
        member_id:
          body["member_id"] !== undefined
            ? typeof body["member_id"] === "string" && body["member_id"].trim()
              ? body["member_id"].trim()
              : null
            : existing.member_id,
      });
      emitMessEvent(mess.id, "expense-updated");
      return jsonResponse(request, { success: true, id: expenseId });
    }

    if (expenseIdMatch && method === "DELETE") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const expenseId = decodeURIComponent(expenseIdMatch[1] ?? "");
      const existing = await dbRepo.getExpenseById(expenseId);
      if (!existing || existing.mess_id !== mess.id) {
        return errResponse(request, "Expense not found in your mess", 404);
      }
      await dbRepo.deleteExpense(expenseId);
      emitMessEvent(mess.id, "expense-deleted");
      return jsonResponse(request, { success: true });
    }

    // 11. Payments
    if (pathname === "/api/payments" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const payments = await dbRepo.getPaymentsByMessAndMonth(mess.id, month);
      return jsonResponse(request, payments);
    }

    if ((pathname === "/api/payments" || pathname === "/api/payments/bulk") && method === "POST") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const rawBody = await readJsonAny(request);
      if (!rawBody) return errResponse(request, "Invalid JSON body", 400);

      const isBatch =
        pathname === "/api/payments/bulk" ||
        Array.isArray(rawBody) ||
        (typeof rawBody === "object" &&
          rawBody !== null &&
          Array.isArray((rawBody as Record<string, unknown>)["items"]));

      const rawItems = Array.isArray(rawBody)
        ? rawBody
        : typeof rawBody === "object" &&
            rawBody !== null &&
            Array.isArray((rawBody as Record<string, unknown>)["items"])
          ? ((rawBody as Record<string, unknown>)["items"] as unknown[])
          : [rawBody];

      if (rawItems.length === 0) {
        return errResponse(request, "Please provide at least one payment.", 400);
      }
      if (rawItems.length > 100) {
        return errResponse(request, "You can add up to 100 payments at once.", 400);
      }

      const nowIso = new Date().toISOString();
      const validated: Array<{
        id: string;
        mess_id: string;
        date: string;
        member_id: string;
        amount: number;
        method: string;
        kind: string;
        reference: string;
        created_at: string;
      }> = [];

      const memberCache = new Map<string, boolean>();

      for (let idx = 0; idx < rawItems.length; idx++) {
        const entry = rawItems[idx];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          return errResponse(request, `Row #${idx + 1}: Invalid payment payload.`, 400);
        }
        const body = entry as Record<string, unknown>;
        const member_id = String(body["member_id"] ?? "").trim();
        const amount = Number(body["amount"] ?? 0);
        if (!member_id) {
          return errResponse(
            request,
            isBatch ? `Row #${idx + 1}: Member is required.` : "Member is required.",
            400,
          );
        }
        if (!Number.isFinite(amount) || amount <= 0 || amount >= 10000000) {
          return errResponse(
            request,
            isBatch
              ? `Row #${idx + 1}: Amount must be greater than ৳0 and less than ৳10,000,000.`
              : "Amount must be greater than ৳0 and less than ৳10,000,000.",
            400,
          );
        }

        if (!memberCache.has(member_id)) {
          const member = await dbRepo.getMemberById(member_id);
          memberCache.set(member_id, Boolean(member && member.mess_id === mess.id));
        }
        if (!memberCache.get(member_id)) {
          return errResponse(request, "Member does not belong to your mess.", 403);
        }

        const paymentDate = String(body["date"] ?? currentDate()).slice(0, 10);
        if (!isValidDate(paymentDate)) {
          return errResponse(
            request,
            isBatch
              ? `Row #${idx + 1}: Please provide a valid payment date (YYYY-MM-DD).`
              : "Please provide a valid payment date (YYYY-MM-DD).",
            400,
          );
        }

        validated.push({
          id: generateUuid(),
          mess_id: mess.id,
          date: paymentDate,
          member_id,
          amount,
          method:
            String(body["method"] ?? "Cash")
              .trim()
              .slice(0, 40) || "Cash",
          kind:
            String(body["kind"] ?? "Deposit")
              .trim()
              .slice(0, 30) || "Deposit",
          reference: String(body["reference"] ?? "")
            .trim()
            .slice(0, 100),
          created_at: nowIso,
        });
      }

      if (!isBatch && validated.length === 1) {
        const single = validated[0]!;
        await dbRepo.addPayment(single);
        emitMessEvent(mess.id, "payment-added");
        return jsonResponse(request, { success: true, id: single.id });
      }

      await dbRepo.addPayments(validated);
      emitMessEvent(mess.id, "payment-added");
      return jsonResponse(request, {
        success: true,
        count: validated.length,
        ids: validated.map((p) => p.id),
        items: validated,
      });
    }

    const paymentIdMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (paymentIdMatch && method === "DELETE") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const paymentId = decodeURIComponent(paymentIdMatch[1] ?? "");
      const existing = await dbRepo.getPaymentById(paymentId);
      if (!existing || existing.mess_id !== mess.id) {
        return errResponse(request, "Payment not found in your mess", 404);
      }
      await dbRepo.deletePayment(paymentId);
      emitMessEvent(mess.id, "payment-deleted");
      return jsonResponse(request, { success: true });
    }

    // 12. Accounting
    if (pathname === "/api/accounting/summary" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const data = await computeSummary(mess.id, month);
      return jsonResponse(request, data.summary);
    }

    if (pathname === "/api/accounting/ledger" && method === "GET") {
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const data = await computeSummary(mess.id, month);
      const ledger = buildLedger(
        data.members,
        data.meals,
        data.payments,
        data.rate,
        data.sharedPerActive,
      );
      return jsonResponse(request, ledger);
    }

    const statementMatch = pathname.match(/^\/api\/accounting\/statement\/([^/]+)$/);
    if (statementMatch && method === "GET") {
      const memberId = decodeURIComponent(statementMatch[1] ?? "");
      const rawMonth = url.searchParams.get("month") ?? "";
      const month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      const data = await computeSummary(mess.id, month);
      const ledger = buildLedger(
        data.members,
        data.meals,
        data.payments,
        data.rate,
        data.sharedPerActive,
      );
      const entry = ledger.find((l) => l.id === memberId);
      if (!entry) return errResponse(request, "Member not found", 404);
      return jsonResponse(request, {
        ...entry,
        month,
        meal_rate: data.rate,
      });
    }

    // 13. Notifications
    if (pathname === "/api/notifications" && method === "GET") {
      const notifications = await dbRepo.getNotifications(
        mess.id,
        claims.memberId ?? undefined,
        isAdmin,
      );
      return jsonResponse(request, notifications);
    }

    if (pathname === "/api/notifications" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const title = String(body["title"] ?? "")
        .trim()
        .slice(0, 120);
      const message = String(body["message"] ?? "")
        .trim()
        .slice(0, 1000);
      if (!title || !message) {
        return errResponse(request, "Title and message are required.", 400);
      }
      const rawType = String(body["type"] ?? "notice");
      const type =
        rawType === "notice" || rawType === "reminder" || rawType === "alert" || rawType === "info"
          ? rawType
          : "notice";

      let senderId: string | null = claims.memberId ?? null;
      let recipientId: string | null =
        typeof body["recipient_id"] === "string" && body["recipient_id"].trim()
          ? body["recipient_id"].trim()
          : null;

      if (!isAdmin) {
        if (!claims.memberId) {
          return errResponse(
            request,
            "Only verified mess members can send messages to the admin.",
            403,
          );
        }
        const callerMember = await dbRepo.getMemberById(claims.memberId);
        if (
          !callerMember ||
          callerMember.mess_id !== mess.id ||
          callerMember.status === "left" ||
          callerMember.status === "rejected"
        ) {
          return errResponse(
            request,
            "Only active mess members can send messages to the admin.",
            403,
          );
        }
        senderId = callerMember.id;
        // Members can message the admin only
        const members = await dbRepo.getMembersByMessId(mess.id);
        const adminMember = members.find((m) => m.role === "admin");
        if (!adminMember) {
          return errResponse(request, "Mess admin not found.", 404);
        }
        if (recipientId && recipientId !== adminMember.id) {
          return errResponse(request, "Members can only send messages to the mess admin.", 403);
        }
        recipientId = adminMember.id;
      }

      const id = generateUuid();
      await dbRepo.addNotification({
        id,
        mess_id: mess.id,
        sender_id: senderId,
        recipient_id: recipientId,
        title,
        message,
        type,
        created_at: new Date().toISOString(),
      });
      emitMessEvent(mess.id, "notification-added");
      return jsonResponse(request, { success: true, id });
    }

    const notifIdMatch = pathname.match(/^\/api\/notifications\/([^/]+)$/);
    if (notifIdMatch && method === "DELETE") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const notifId = decodeURIComponent(notifIdMatch[1] ?? "");
      const existing = await dbRepo.getNotificationById(notifId);
      if (!existing || existing.mess_id !== mess.id) {
        return errResponse(request, "Notification not found in your mess", 404);
      }
      await dbRepo.deleteNotification(notifId);
      emitMessEvent(mess.id, "notification-deleted");
      return jsonResponse(request, { success: true });
    }

    // 14. Settings
    if (pathname === "/api/settings" && method === "PUT") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const body = await readJsonBody(request);
      if (!body) return errResponse(request, "Invalid JSON body", 400);

      const updated: DbMess = {
        ...mess,
        name:
          body["name"] !== undefined
            ? String(body["name"]).trim().slice(0, 80) || mess.name
            : mess.name,
        address:
          body["address"] !== undefined
            ? String(body["address"]).trim().slice(0, 200)
            : mess.address,
        manager:
          body["manager"] !== undefined
            ? String(body["manager"]).trim().slice(0, 80) || mess.manager
            : mess.manager,
        start_day:
          body["start_day"] !== undefined
            ? Math.min(28, Math.max(1, Number(body["start_day"]) || mess.start_day))
            : mess.start_day,
        currency:
          body["currency"] !== undefined
            ? String(body["currency"]).trim().slice(0, 20) || mess.currency
            : mess.currency,
        show_invite_to_members:
          body["show_invite_to_members"] !== undefined
            ? Boolean(body["show_invite_to_members"])
            : mess.show_invite_to_members,
        meal_categories: Array.isArray(body["meal_categories"])
          ? (body["meal_categories"] as string[]).map((s) => String(s).trim()).filter(Boolean)
          : mess.meal_categories,
        household_categories: Array.isArray(body["household_categories"])
          ? (body["household_categories"] as string[]).map((s) => String(s).trim()).filter(Boolean)
          : mess.household_categories,
      };
      await dbRepo.updateMess(updated);
      emitMessEvent(mess.id, "settings-updated");
      return jsonResponse(request, { success: true });
    }

    if (pathname === "/api/settings/regenerate-code" && method === "POST") {
      if (!isAdmin) return errResponse(request, "Forbidden: Admin privileges required", 403);
      const newCode = generateInviteCode();
      await dbRepo.regenerateInviteCode(mess.id, newCode);
      emitMessEvent(mess.id, "invite-code-regenerated");
      return jsonResponse(request, { success: true, code: newCode });
    }

    if (pathname === "/api/settings/invite-code" && method === "GET") {
      if (!isAdmin && !mess.show_invite_to_members) {
        return errResponse(request, "Invitation code is hidden by admin.", 403);
      }
      return jsonResponse(request, {
        code: mess.invite_code,
        show_invite_to_members: mess.show_invite_to_members,
      });
    }

    return errResponse(request, `Route not found: ${method} ${pathname}`, 404);
  } catch (err) {
    console.error("[API Error]", err);
    return errResponse(request, err instanceof Error ? err.message : "Internal server error", 500);
  }
}
