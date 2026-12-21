import crypto from "node:crypto";

export interface JwtClaims {
  userId: string;
  role: string;
  messId: string;
  memberId?: string | undefined;
  issuedAt: number;
  expiresAt: number;
}

export function getSigningSecret(): string {
  return getJwtSecret();
}

function getJwtSecret(): string {
  const configured = process.env["JWT_SECRET"]?.trim();
  if (configured) return configured;

  const g = globalThis as unknown as { __MESS_EPHEMERAL_JWT_SECRET__?: string };
  if (!g.__MESS_EPHEMERAL_JWT_SECRET__) {
    g.__MESS_EPHEMERAL_JWT_SECRET__ = crypto.randomBytes(32).toString("hex");
  }
  return g.__MESS_EPHEMERAL_JWT_SECRET__;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, hexHash] = parts;
    if (!salt || !hexHash) return false;
    try {
      const derived = crypto.scryptSync(password, salt, 64);
      const expected = Buffer.from(hexHash, "hex");
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  // Legacy 64-char SHA-256 hex support for seeded demo fixture
  const candidate = Buffer.from(sha256(password), "utf8");
  const target = Buffer.from(storedHash, "utf8");
  return candidate.length === target.length && crypto.timingSafeEqual(candidate, target);
}

export function generateUuid(): string {
  return crypto.randomUUID();
}

export function generateInviteCode(): string {
  const num = crypto.randomInt(0, 1000000);
  return String(num).padStart(6, "0");
}

export function generateSecureToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function createJwtToken(params: {
  userId: string;
  role: string;
  messId: string;
  memberId?: string | undefined;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + (params.ttlSeconds ?? 30 * 24 * 3600);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadObj: Record<string, unknown> = {
    sub: params.userId,
    role: params.role,
    mess_id: params.messId,
    iat: now,
    exp,
  };
  if (params.memberId) {
    payloadObj["member_id"] = params.memberId;
  }
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", getJwtSecret()).update(signingInput).digest("base64url");
  return `${signingInput}.${sig}`;
}

export function verifyJwtToken(token: string): JwtClaims | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    if (!header || !payload || !sig) return null;

    const signingInput = `${header}.${payload}`;
    const expectedSig = crypto
      .createHmac("sha256", getJwtSecret())
      .update(signingInput)
      .digest("base64url");

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(base64UrlDecode(payload)) as {
      sub?: string;
      role?: string;
      mess_id?: string;
      member_id?: string;
      iat?: number;
      exp?: number;
    };

    const now = Math.floor(Date.now() / 1000);
    if (!decoded.sub || !decoded.mess_id || !decoded.exp || decoded.exp <= now) {
      return null;
    }

    return {
      userId: decoded.sub,
      role: decoded.role || "member",
      messId: decoded.mess_id,
      memberId: decoded.member_id,
      issuedAt: decoded.iat ?? now,
      expiresAt: decoded.exp,
    };
  } catch {
    return null;
  }
}
