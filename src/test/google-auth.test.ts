import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApiRequest } from "@/server/api-router";
import { dbRepo } from "@/server/db";
import { generateUuid, sha256 } from "@/server/auth-crypto";
import {
  decodeStateCookie,
  encodeStateCookie,
  verifyGoogleIdTokenWithJwks,
} from "@/server/google-auth";

const CLIENT_ID = "test-client.apps.googleusercontent.com";

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function makeIdToken(
  privateKey: crypto.KeyObject,
  kid: string,
  claims: Record<string, unknown>,
): string {
  const header = b64url({ alg: "RS256", kid, typ: "JWT" });
  const payload = b64url({
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-sub-123",
    email: "Person@Example.com",
    email_verified: true,
    name: "Test Person",
    nonce: "nonce-1",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  });
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey)
    .toString("base64url");
  return `${header}.${payload}.${signature}`;
}

describe("Google ID token verification", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", alg: "RS256" };

  it("accepts a valid token and normalizes the email", () => {
    const profile = verifyGoogleIdTokenWithJwks(makeIdToken(privateKey, "test-kid", {}), [jwk], {
      clientId: CLIENT_ID,
      nonce: "nonce-1",
    });
    expect(profile.email).toBe("person@example.com");
    expect(profile.name).toBe("Test Person");
  });

  it("rejects wrong audience, unverified email, expiry, nonce and tampering", () => {
    const opts = { clientId: CLIENT_ID, nonce: "nonce-1" };
    expect(() =>
      verifyGoogleIdTokenWithJwks(
        makeIdToken(privateKey, "test-kid", { aud: "someone-else" }),
        [jwk],
        opts,
      ),
    ).toThrow();
    expect(() =>
      verifyGoogleIdTokenWithJwks(
        makeIdToken(privateKey, "test-kid", { email_verified: false }),
        [jwk],
        opts,
      ),
    ).toThrow();
    expect(() =>
      verifyGoogleIdTokenWithJwks(
        makeIdToken(privateKey, "test-kid", { exp: Math.floor(Date.now() / 1000) - 10 }),
        [jwk],
        opts,
      ),
    ).toThrow();
    expect(() =>
      verifyGoogleIdTokenWithJwks(makeIdToken(privateKey, "test-kid", {}), [jwk], {
        clientId: CLIENT_ID,
        nonce: "different",
      }),
    ).toThrow();
    const [h, p] = makeIdToken(privateKey, "test-kid", {}).split(".");
    expect(() => verifyGoogleIdTokenWithJwks(`${h}.${p}.AAAA`, [jwk], opts)).toThrow();
  });

  it("state cookie round-trips and rejects tampering", () => {
    const value = encodeStateCookie({
      state: "s1",
      nonce: "n1",
      messName: "Shapla Mess",
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    expect(decodeStateCookie(value)?.messName).toBe("Shapla Mess");
    expect(decodeStateCookie(`${value}x`)).toBeNull();
    expect(decodeStateCookie(null)).toBeNull();
  });
});

describe("Google sign-in API routes", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-google-test-"));
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of ["DATA_PATH", "DATABASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) {
      saved[key] = process.env[key];
    }
    process.env["DATA_PATH"] = path.join(tempDir, "store.json");
    delete process.env["DATABASE_URL"];
    delete process.env["GOOGLE_CLIENT_ID"];
    delete process.env["GOOGLE_CLIENT_SECRET"];
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value !== undefined) process.env[key] = value;
      else delete process.env[key];
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function req(
    pathname: string,
    options: { method?: string; body?: unknown; token?: string } = {},
  ) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.token) headers["Authorization"] = `Bearer ${options.token}`;
    return new Request(`http://localhost:3000${pathname}`, {
      method: options.method ?? "GET",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  }

  it("fails gracefully when Google is not configured", async () => {
    const status = await handleApiRequest(req("/api/auth/google/status"));
    expect(await status.json()).toEqual({ configured: false });

    const start = await handleApiRequest(req("/api/auth/google"));
    expect(start.status).toBe(302);
    expect(start.headers.get("location")).toContain("/auth?error=google_not_configured");
  });

  it("redirects to Google with state cookie when configured, and handles cancel", async () => {
    process.env["GOOGLE_CLIENT_ID"] = CLIENT_ID;
    process.env["GOOGLE_CLIENT_SECRET"] = "test-secret";
    try {
      const start = await handleApiRequest(req("/api/auth/google?messName=Shapla%20Mess"));
      expect(start.status).toBe(302);
      const location = start.headers.get("location") ?? "";
      expect(location).toContain("https://accounts.google.com/o/oauth2/v2/auth");
      expect(location).toContain("scope=openid+email+profile");
      expect(location).toContain(
        encodeURIComponent("http://localhost:3000/api/auth/google/callback"),
      );
      expect(start.headers.get("set-cookie")).toContain("google_oauth_state=");

      const cancelled = await handleApiRequest(
        req("/api/auth/google/callback?error=access_denied"),
      );
      expect(cancelled.headers.get("location")).toContain("/auth?error=google_cancelled");

      const badState = await handleApiRequest(
        req("/api/auth/google/callback?code=abc&state=wrong"),
      );
      expect(badState.headers.get("location")).toContain("/auth?error=google_failed");
    } finally {
      delete process.env["GOOGLE_CLIENT_ID"];
      delete process.env["GOOGLE_CLIENT_SECRET"];
    }
  });

  it("one-time exchange code issues a real session exactly once", async () => {
    const register = await handleApiRequest(
      req("/api/auth/register", {
        method: "POST",
        body: {
          email: "google-user@example.com",
          password: "password123",
          name: "Google User",
          messName: "Google Mess",
          currency: "BDT (৳)",
        },
      }),
    );
    expect(register.status).toBe(200);
    const registered = (await register.json()) as {
      userId: string;
      messId: string;
      memberId: string;
    };

    const exchangeCode = "one-time-google-code-for-test";
    await dbRepo.createAuthSession({
      id: generateUuid(),
      token_hash: sha256(exchangeCode),
      user_id: registered.userId,
      mess_id: registered.messId,
      member_id: registered.memberId,
      role: "google_exchange_new",
      expires_at: Math.floor(Date.now() / 1000) + 120,
      revoked: false,
      created_at: new Date().toISOString(),
    });

    // The exchange code itself must not work as an API credential.
    const misuse = await handleApiRequest(req("/api/auth/me", { token: exchangeCode }));
    expect(misuse.status).toBe(401);

    const exchanged = await handleApiRequest(
      req("/api/auth/google/exchange", { method: "POST", body: { code: exchangeCode } }),
    );
    expect(exchanged.status).toBe(200);
    const session = (await exchanged.json()) as {
      token: string;
      email: string;
      isNewUser: boolean;
    };
    expect(session.email).toBe("google-user@example.com");
    expect(session.isNewUser).toBe(true);

    const me = await handleApiRequest(req("/api/auth/me", { token: session.token }));
    expect(me.status).toBe(200);

    const replay = await handleApiRequest(
      req("/api/auth/google/exchange", { method: "POST", body: { code: exchangeCode } }),
    );
    expect(replay.status).toBe(401);
  });
});
