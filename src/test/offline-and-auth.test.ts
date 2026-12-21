import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { db, currentMonth, setMemberSession } from "@/lib/data";
import { setAdminSession, getMessDataById, clearAdminSession } from "@/lib/mess-store";
import {
  getPendingSyncQueue,
  removeSyncQueueItem,
  cacheWorkspaceToIndexedDB,
} from "@/lib/offline-db";
import * as offlineSync from "@/lib/offline-sync";
import { workspaceOptions } from "@/lib/workspace";
import { handleApiRequest } from "@/server/api-router";

async function clearQueue() {
  const existing = await getPendingSyncQueue();
  for (const item of existing) {
    if (item.id) await removeSyncQueueItem(item.id);
  }
}

describe("Offline Queueing, Auto-Sync & Auth Flows", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    try {
      localStorage?.clear?.();
      sessionStorage?.clear?.();
    } catch {
      // ignore
    }
    clearAdminSession();
    await clearQueue();
  });

  it("queues expenses, payments, and meals offline when apiClient returns isNetworkError", async () => {
    const messId = "mess_offline_test_1";
    const month = currentMonth();
    setAdminSession({
      userId: "usr_off_1",
      email: "off@test.com",
      name: "Offline Admin",
      messId,
      memberId: "mem_off_admin",
      token: "tok_off",
      createdAt: "2026-11-01",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.expenses, "add").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });
    vi.spyOn(apiClient.payments, "record").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });
    vi.spyOn(apiClient.meals, "upsertDaily").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });

    const expRes = await db.from("mess_expenses").insert({
      date: `${month}-05`,
      type: "meal",
      category: "Rice",
      amount: 550,
    });
    expect(expRes.error).toBeNull();
    expect((expRes.data as unknown as { amount: number }).amount).toBe(550);

    const payRes = await db.from("payments").insert({
      member_id: "mem_2",
      date: `${month}-05`,
      amount: 1200,
    });
    expect(payRes.error).toBeNull();

    const mealRes = await db.from("mess_meals").upsert([
      {
        member_id: "mem_2",
        date: `${month}-05`,
        breakfast: 1,
        lunch: 1,
        dinner: 1,
      },
    ]);
    expect(mealRes.error).toBeNull();

    const queue = await getPendingSyncQueue(messId);
    expect(queue).toHaveLength(3);
    expect(queue.map((q) => q.table)).toEqual(["mess_expenses", "payments", "mess_meals"]);

    // Verify local store reflects offline edits immediately
    const stored = getMessDataById(messId, month);
    expect(stored?.summary.food).toBe(550);
    expect(stored?.summary.deposits).toBe(1200);
    expect(stored?.summary.total_meals).toBe(3);

    // Verify offline create -> offline delete cancels the pending sync item
    const createdId = (expRes.data as unknown as { id: string }).id;
    const delRes = await db.from("mess_expenses").delete().eq("id", createdId);
    expect(delRes.error).toBeNull();

    const queueAfterDelete = await getPendingSyncQueue(messId);
    expect(queueAfterDelete).toHaveLength(2);
    expect(getMessDataById(messId, month)?.summary.food).toBe(0);
  });

  it("does NOT queue mutations when the backend returns a real 403/400 error", async () => {
    const messId = "mess_err_test_1";
    setAdminSession({
      userId: "usr_err_1",
      email: "err@test.com",
      name: "Admin",
      messId,
      token: "tok_err",
      createdAt: "2026-11-01",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.expenses, "add").mockResolvedValue({
      data: null,
      error: "Admin access required.",
      status: 403,
      isNetworkError: false,
    });

    const res = await db.from("mess_expenses").insert({
      date: "2026-11-05",
      type: "meal",
      category: "Rice",
      amount: 100,
    });
    expect(res.error?.message).toBe("Admin access required.");
    expect(await getPendingSyncQueue(messId)).toHaveLength(0);
  });

  it("replays queued offline operations through apiClient when connectivity returns", async () => {
    const messId = "mess_sync_test_1";
    setAdminSession({
      userId: "usr_sync_1",
      email: "sync@test.com",
      name: "Sync Admin",
      messId,
      token: "tok_sync",
      createdAt: "2026-11-01",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.expenses, "add")
      .mockResolvedValueOnce({
        data: null,
        error: "Browser is currently offline.",
        isNetworkError: true,
      })
      .mockResolvedValueOnce({
        data: { success: true, id: "exp_synced_server_1" },
        error: null,
      });

    await db.from("mess_expenses").insert({
      date: "2026-11-06",
      type: "meal",
      category: "Vegetables",
      amount: 320,
    });

    expect(await getPendingSyncQueue(messId)).toHaveLength(1);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
    );

    const syncResult = await offlineSync.executePendingSync(messId);
    expect(syncResult.success).toBe(1);
    expect(syncResult.failed).toBe(0);
    expect(await getPendingSyncQueue(messId)).toHaveLength(0);
  });

  it("loads cached workspace data cleanly offline for both admin and member sessions", async () => {
    const month = currentMonth();
    const messId = "mess_cache_test_1";

    setAdminSession({
      userId: "usr_cache_1",
      email: "cache@test.com",
      name: "Cache Admin",
      messId,
      token: "tok_cache",
      createdAt: "2026-11-01",
    });

    await cacheWorkspaceToIndexedDB(messId, month, {
      mess: {
        id: messId,
        owner_id: "usr_cache_1",
        name: "Cached Mess",
        address: "Dhaka",
        manager: "Cache Admin",
        start_day: 1,
        currency: "BDT (৳)",
        show_invite_to_members: true,
        meal_categories: ["Rice"],
        household_categories: ["Wi-Fi"],
      },
      members: [],
      isAdmin: true,
      meals: [],
      expenses: [
        {
          id: "exp_cached_1",
          date: `${month}-02`,
          type: "meal",
          category: "Rice",
          description: "Cached rice",
          amount: 900,
          member_id: null,
          method: "Cash",
          created_at: new Date().toISOString(),
        },
      ],
      payments: [],
      summary: { food: 900, household: 0, total_meals: 0, deposits: 0, active_members: 1 },
      notifications: [],
      userId: "usr_cache_1",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.workspace, "getWorkspace").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });

    const qc = new QueryClient();
    const opts = workspaceOptions(month);
    const adminWs = await opts.queryFn!({
      queryKey: opts.queryKey,
      signal: new AbortController().signal,
      meta: undefined,
      client: qc,
    });
    expect(adminWs.mess.name).toBe("Cached Mess");
    expect(adminWs.expenses).toHaveLength(1);

    // Also test member offline fallback
    clearAdminSession();
    setMemberSession({
      messId: "mess_member_cache",
      code: "778899",
      memberId: "mem_cached_1",
      memberName: "Cached Member",
      messName: "Member Cached Mess",
    });
    vi.spyOn(apiClient.auth, "createGuestSession").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });
    vi.spyOn(apiClient.workspace, "getWorkspaceByCode").mockResolvedValue({
      data: null,
      error: "Browser is currently offline.",
      isNetworkError: true,
    });

    const memOpts = workspaceOptions(month);
    const memWs = await memOpts.queryFn!({
      queryKey: memOpts.queryKey,
      signal: new AbortController().signal,
      meta: undefined,
      client: qc,
    });
    expect(memWs.isAdmin).toBe(false);
    expect(memWs.mess.name).toBe("Member Cached Mess");
  });

  it("supports admin logout revocation and eligible member login without selecting admin", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-auth-test-"));
    const prevDataPath = process.env["DATA_PATH"];
    const prevDbUrl = process.env["DATABASE_URL"];
    process.env["DATA_PATH"] = path.join(tempDir, "store.json");
    delete process.env["DATABASE_URL"];

    try {
      const regRes = await handleApiRequest(
        new Request("http://localhost:3000/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "admin-auth@mess.com",
            password: "password123",
            name: "Admin Test",
            messName: "Auth Mess",
          }),
        }),
      );
      expect(regRes.status).toBe(200);

      const loginRes = await handleApiRequest(
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "admin-auth@mess.com", password: "password123" }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as { token: string; inviteCode: string };
      expect(loginJson.token).toBeTruthy();

      // Add a regular member so preview lists both admin & eligible member
      const addMemRes = await handleApiRequest(
        new Request("http://localhost:3000/api/members", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${loginJson.token}`,
          },
          body: JSON.stringify({ name: "Rahim Member", room: "A-2" }),
        }),
      );
      expect(addMemRes.status).toBe(200);

      // Logout revokes token
      const logoutRes = await handleApiRequest(
        new Request("http://localhost:3000/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${loginJson.token}` },
        }),
      );
      expect(logoutRes.status).toBe(200);

      // Revoked token cannot fetch admin workspace
      const postLogoutWs = await handleApiRequest(
        new Request("http://localhost:3000/api/workspace", {
          headers: { Authorization: `Bearer ${loginJson.token}` },
        }),
      );
      expect(postLogoutWs.status).toBe(401);

      // Preview returns members; picking non-admin member succeeds, picking admin is rejected
      const previewRes = await handleApiRequest(
        new Request(`http://localhost:3000/api/workspace/preview/${loginJson.inviteCode}`),
      );
      expect(previewRes.status).toBe(200);
      const preview = (await previewRes.json()) as {
        members: Array<{ id: string; role: string; name: string }>;
      };
      const adminMember = preview.members.find((m) => m.role === "admin");
      const regularMember = preview.members.find((m) => m.role !== "admin");
      expect(regularMember).toBeTruthy();

      if (adminMember) {
        const badGuest = await handleApiRequest(
          new Request("http://localhost:3000/api/auth/guest-session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: loginJson.inviteCode, memberId: adminMember.id }),
          }),
        );
        expect(badGuest.status).toBe(404);
      }

      const okGuest = await handleApiRequest(
        new Request("http://localhost:3000/api/auth/guest-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: loginJson.inviteCode, memberId: regularMember!.id }),
        }),
      );
      expect(okGuest.status).toBe(200);
      const guestJson = (await okGuest.json()) as { token: string; member_id: string };
      expect(guestJson.token).toBeTruthy();
      expect(guestJson.member_id).toBe(regularMember!.id);
    } finally {
      if (prevDataPath !== undefined) process.env["DATA_PATH"] = prevDataPath;
      else delete process.env["DATA_PATH"];
      if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
