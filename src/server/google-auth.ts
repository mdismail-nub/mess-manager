import crypto from "node:crypto";
import { getSigningSecret } from "./auth-crypto.ts";

// Google Sign-In (OpenID Connect authorization-code flow) for the custom
// JWT/session auth system in api-router.ts. No extra dependency: the ID token
// is verified directly against Google's published JWKS.

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture?: string | undefined;
}

export interface GoogleStatePayload {
  state: string;
  nonce: string;
  messName?: string | undefined;
  currency?: string | undefined;
  exp: number;
}

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const VALID_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

export function getGoogleConfig(request: Request): GoogleConfig | null {
  const clientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
  if (!clientId || !clientSecret) return null;
  const configuredRedirect = process.env["GOOGLE_REDIRECT_URI"]?.trim();
  const redirectUri =
    configuredRedirect || `${new URL(request.url).origin}/api/auth/google/callback`;
  return { clientId, clientSecret, redirectUri };
}

export function isGoogleConfigured(): boolean {
  return Boolean(
    process.env["GOOGLE_CLIENT_ID"]?.trim() && process.env["GOOGLE_CLIENT_SECRET"]?.trim(),
  );
}

export function buildGoogleAuthUrl(config: GoogleConfig, state: string, nonce: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    prompt: "select_account",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// --- Signed state cookie (CSRF protection + carries signup context) ---

function sign(value: string): string {
  return crypto.createHmac("sha256", getSigningSecret()).update(value).digest("base64url");
}

export function encodeStateCookie(payload: GoogleStatePayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function decodeStateCookie(value: string | null | undefined): GoogleStatePayload | null {
  if (!value) return null;
  const [body, signature] = value.split(".");
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as GoogleStatePayload;
    if (!payload.state || !payload.nonce || payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

// --- Token exchange + ID-token verification ---

export async function exchangeCodeForIdToken(
  config: GoogleConfig,
  code: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchFn(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  if (!response.ok) {
    throw new Error("Google token exchange failed");
  }
  const data = (await response.json()) as { id_token?: string };
  if (!data.id_token) throw new Error("Google did not return an ID token");
  return data.id_token;
}

interface Jwk {
  kid?: string;
  kty?: string;
  alg?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

let jwksCache: { keys: Jwk[]; expiresAt: number } | null = null;

async function fetchGoogleJwks(fetchFn: typeof fetch): Promise<Jwk[]> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const response = await fetchFn(GOOGLE_JWKS_URL);
  if (!response.ok) throw new Error("Could not fetch Google signing keys");
  const data = (await response.json()) as { keys?: Jwk[] };
  const keys = data.keys ?? [];
  const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "");
  const ttlMs = maxAge ? Number(maxAge[1]) * 1000 : 60 * 60 * 1000;
  jwksCache = { keys, expiresAt: Date.now() + ttlMs };
  return keys;
}

function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as Record<string, unknown>;
}

/**
 * Verify a Google ID token against a JWKS key set. Exported separately from
 * the network fetch so tests can verify with a locally generated key pair.
 */
export function verifyGoogleIdTokenWithJwks(
  idToken: string,
  keys: Jwk[],
  options: { clientId: string; nonce?: string | undefined },
): GoogleProfile {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed Google ID token");
  const [headerSegment, payloadSegment, signatureSegment] = parts as [string, string, string];

  const header = decodeSegment(headerSegment);
  if (header["alg"] !== "RS256") throw new Error("Unexpected Google ID token algorithm");
  const key =
    keys.find((k) => k.kid === header["kid"]) ?? (keys.length === 1 ? keys[0] : undefined);
  if (!key) throw new Error("Unknown Google signing key");

  const publicKey = crypto.createPublicKey({
    key: key as crypto.JsonWebKey,
    format: "jwk",
  });
  const verified = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${headerSegment}.${payloadSegment}`),
    publicKey,
    Buffer.from(signatureSegment, "base64url"),
  );
  if (!verified) throw new Error("Invalid Google ID token signature");

  const claims = decodeSegment(payloadSegment);
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims["iss"] !== "string" || !VALID_ISSUERS.has(claims["iss"])) {
    throw new Error("Invalid Google ID token issuer");
  }
  if (claims["aud"] !== options.clientId) throw new Error("Invalid Google ID token audience");
  if (typeof claims["exp"] !== "number" || claims["exp"] <= now) {
    throw new Error("Google ID token has expired");
  }
  if (options.nonce && claims["nonce"] !== options.nonce) {
    throw new Error("Google ID token nonce mismatch");
  }
  const email = typeof claims["email"] === "string" ? claims["email"].trim().toLowerCase() : "";
  // Only a Google-verified email may sign in or link to an existing account;
  // this is what prevents account takeover via an unverified address.
  if (!email || claims["email_verified"] !== true) {
    throw new Error("Google account email is not verified");
  }
  const sub = typeof claims["sub"] === "string" ? claims["sub"] : "";
  if (!sub) throw new Error("Google ID token is missing a subject");
  const name =
    typeof claims["name"] === "string" && claims["name"].trim()
      ? claims["name"].trim()
      : email.split("@")[0] || "Mess Admin";

  return {
    sub,
    email,
    name,
    picture: typeof claims["picture"] === "string" ? claims["picture"] : undefined,
  };
}

export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; nonce?: string | undefined },
  fetchFn: typeof fetch = fetch,
): Promise<GoogleProfile> {
  const keys = await fetchGoogleJwks(fetchFn);
  return verifyGoogleIdTokenWithJwks(idToken, keys, options);
}
