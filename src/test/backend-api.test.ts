import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApiRequest } from "@/server/api-router";

function req(
  pathname: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }
  return new Request(`http://localhost:3000${pathname}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

describe("TypeScript Backend API End-to-End", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-api-test-"));
  const dataFile = path.join(tempDir, "store.json");
  const prevDataPath = process.env["DATA_PATH"];
  const prevDbUrl = process.env["DATABASE_URL"];

  beforeAll(() => {
    process.env["DATA_PATH"] = dataFile;
    delete process.env["DATABASE_URL"];
  });

  afterAll(() => {
    if (prevDataPath !== undefined) process.env["DATA_PATH"] = prevDataPath;
    else delete process.env["DATA_PATH"];
    if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("covers full admin, invite, member, meal, expense edit, deposit, accounting, SMS, and isolation flows", async () => {
    // 1. Health
    const healthRes = await handleApiRequest(req("/api/health"));
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string; database: string };
    expect(health.status).toBe("ok");
    expect(health.database).toBe("standalone");

    // 2. Register Admin A
    const regRes = await handleApiRequest(
      req("/api/auth/register", {
        method: "POST",
        body: {
          email: "adminA@example.com",
          password: "password123",
          name: "Tanvir",
          messName: "Shapla Mess",
          currency: "BDT (৳)",
        },
      }),
    );
    expect(regRes.status).toBe(200);
    const adminA = (await regRes.json()) as {
      token: string;
      messId: string;
      inviteCode: string;
      memberId: string;
    };
    expect(adminA.token).toBeTruthy();
    expect(adminA.inviteCode).toMatch(/^\d{6}$/);

    // 3. Login Admin A
    const loginRes = await handleApiRequest(
      req("/api/auth/login", {
        method: "POST",
        body: { email: "adminA@example.com", password: "password123" },
      }),
    );
    expect(loginRes.status).toBe(200);

    // 4. Preview Mess by Invite Code
    const prevRes = await handleApiRequest(req(`/api/workspace/preview/${adminA.inviteCode}`));
    expect(prevRes.status).toBe(200);
    const preview = (await prevRes.json()) as {
      id: string;
      name: string;
      members: Array<{ phone?: string }>;
    };
    expect(preview.id).toBe(adminA.messId);
    expect(preview.name).toBe("Shapla Mess");
    expect(preview.members[0]?.phone).toBeUndefined();

    // 5. Member joins via invite code (guest session)
    const joinRes = await handleApiRequest(
      req("/api/auth/guest-session", {
        method: "POST",
        body: {
          code: adminA.inviteCode,
          name: "Sakib",
          phone: "01700000001",
          room: "202",
        },
      }),
    );
    expect(joinRes.status).toBe(200);
    const sakib = (await joinRes.json()) as { token: string; mess_id: string; member_id: string };
    expect(sakib.mess_id).toBe(adminA.messId);
    expect(sakib.member_id).toBeTruthy();

    // 6. Non-admin cannot verify themselves (403)
    const selfVerify = await handleApiRequest(
      req(`/api/members/${sakib.member_id}/status`, {
        method: "PUT",
        token: sakib.token,
        body: { status: "active" },
      }),
    );
    expect(selfVerify.status).toBe(403);

    // 7. Admin verifies Sakib -> active
    const verifyRes = await handleApiRequest(
      req(`/api/members/${sakib.member_id}/status`, {
        method: "PUT",
        token: adminA.token,
        body: { status: "active" },
      }),
    );
    expect(verifyRes.status).toBe(200);

    // 8. Member sends SMS/message to admin
    const smsRes = await handleApiRequest(
      req("/api/notifications", {
        method: "POST",
        token: sakib.token,
        body: { title: "Meal note", message: "No dinner tonight", type: "info" },
      }),
    );
    expect(smsRes.status).toBe(200);

    const month = new Date().toISOString().slice(0, 7);
    const today = `${month}-10`;

    // 9. Meals + Meal Expense + Household Expense + Expense Edit + Deposit
    const mealRes = await handleApiRequest(
      req("/api/meals/daily", {
        method: "POST",
        token: adminA.token,
        body: [
          { member_id: adminA.memberId, date: today, breakfast: 1, lunch: 1, dinner: 1 },
          { member_id: sakib.member_id, date: today, breakfast: 0, lunch: 1, dinner: 1 },
        ],
      }),
    );
    expect(mealRes.status).toBe(200);

    const expMealRes = await handleApiRequest(
      req("/api/expenses", {
        method: "POST",
        token: adminA.token,
        body: { date: today, type: "meal", category: "Rice", amount: 500, description: "Bazar" },
      }),
    );
    const expMeal = (await expMealRes.json()) as { id: string };
    expect(expMealRes.status).toBe(200);

    // Edit expense amount from 500 -> 1000
    const editExpRes = await handleApiRequest(
      req(`/api/expenses/${expMeal.id}`, {
        method: "PUT",
        token: adminA.token,
        body: { amount: 1000 },
      }),
    );
    expect(editExpRes.status).toBe(200);

    // Household expense 200 -> 100 each for 2 active members
    await handleApiRequest(
      req("/api/expenses", {
        method: "POST",
        token: adminA.token,
        body: { date: today, type: "household", category: "Wi-Fi", amount: 200 },
      }),
    );

    // Sakib deposits 1000
    await handleApiRequest(
      req("/api/payments", {
        method: "POST",
        token: adminA.token,
        body: { date: today, member_id: sakib.member_id, amount: 1000 },
      }),
    );

    // 10. Accounting check: total meals = 5, food = 1000 => meal rate = 200
    // Sakib: 2 meals * 200 = 400 + 100 shared = 500 due; 1000 deposit => +500 balance
    const ledgerRes = await handleApiRequest(
      req(`/api/accounting/ledger?month=${month}`, { token: adminA.token }),
    );
    expect(ledgerRes.status).toBe(200);
    const ledger = (await ledgerRes.json()) as Array<{
      id: string;
      meals: number;
      deposits: number;
      shared: number;
      balance: number;
    }>;
    const sakibRow = ledger.find((r) => r.id === sakib.member_id);
    expect(sakibRow?.meals).toBe(2);
    expect(sakibRow?.deposits).toBe(1000);
    expect(sakibRow?.shared).toBe(100);
    expect(sakibRow?.balance).toBe(500);

    // 11. Workspace endpoint returns member ID as userId/own/myMemberId (not guest token)
    const wsRes = await handleApiRequest(
      req(`/api/workspace?month=${month}`, { token: sakib.token }),
    );
    expect(wsRes.status).toBe(200);
    const ws = (await wsRes.json()) as {
      isAdmin: boolean;
      isGuestMember: boolean;
      myMemberId: string;
      own: string;
      userId: string;
      summary: { food: number; household: number; total_meals: number };
    };
    expect(ws.isAdmin).toBe(false);
    expect(ws.isGuestMember).toBe(true);
    expect(ws.myMemberId).toBe(sakib.member_id);
    expect(ws.own).toBe(sakib.member_id);
    expect(ws.userId).toBe(sakib.member_id);
    expect(ws.summary.food).toBe(1000);
    expect(ws.summary.household).toBe(200);
    expect(ws.summary.total_meals).toBe(5);

    // 11b. Re-joining by name reuses verified active member instead of creating a duplicate pending record
    const rejoinRes = await handleApiRequest(
      req("/api/auth/guest-session", {
        method: "POST",
        body: {
          code: adminA.inviteCode,
          name: "sakib",
          phone: "01700000001",
        },
      }),
    );
    expect(rejoinRes.status).toBe(200);
    const rejoin = (await rejoinRes.json()) as { member_id: string; token: string };
    expect(rejoin.member_id).toBe(sakib.member_id);
    const membersAfterRejoinRes = await handleApiRequest(
      req("/api/members", { token: adminA.token }),
    );
    const membersAfterRejoin = (await membersAfterRejoinRes.json()) as Array<{
      id: string;
      status: string;
    }>;
    expect(membersAfterRejoin.filter((m) => m.id === sakib.member_id)).toHaveLength(1);
    expect(membersAfterRejoin.find((m) => m.id === sakib.member_id)?.status).toBe("active");

    // 11c. SSE /api/events streams connected + mess-updated when admin updates settings
    const abortCtrl = new AbortController();
    const sseReq = new Request(
      `http://localhost:3000/api/events?token=${encodeURIComponent(sakib.token)}`,
      { method: "GET", signal: abortCtrl.signal },
    );
    const sseRes = await handleApiRequest(sseReq);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain("event: connected");

    await handleApiRequest(
      req("/api/settings", {
        method: "PUT",
        token: adminA.token,
        body: { name: "Shapla Mess Updated", show_invite_to_members: false },
      }),
    );
    const secondChunk = await reader.read();
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain("event: mess-updated");
    expect(secondText).toContain("settings-updated");
    abortCtrl.abort();
    await reader.cancel().catch(() => {});

    // 12. Regenerate invite code -> old code rejected, new code works, verified member token still works!
    const regenRes = await handleApiRequest(
      req("/api/settings/regenerate-code", { method: "POST", token: adminA.token }),
    );
    const regen = (await regenRes.json()) as { code: string };
    expect(regenRes.status).toBe(200);
    if (regen.code !== adminA.inviteCode) {
      const oldPreview = await handleApiRequest(req(`/api/workspace/preview/${adminA.inviteCode}`));
      expect(oldPreview.status).toBe(404);
    }
    const newPreview = await handleApiRequest(req(`/api/workspace/preview/${regen.code}`));
    expect(newPreview.status).toBe(200);

    const memberWsAfterRotate = await handleApiRequest(
      req(`/api/workspace?month=${month}`, { token: sakib.token }),
    );
    expect(memberWsAfterRotate.status).toBe(200);
    const rotatedWs = (await memberWsAfterRotate.json()) as {
      mess: { name: string; invite_code: string; show_invite_to_members: boolean };
      members: Array<{ id: string; status: string }>;
    };
    expect(rotatedWs.mess.name).toBe("Shapla Mess Updated");
    expect(rotatedWs.mess.show_invite_to_members).toBe(false);
    expect(rotatedWs.mess.invite_code).toBe("");
    expect(rotatedWs.members.find((m) => m.id === sakib.member_id)?.status).toBe("active");

    // 13. Cross-tenant isolation: Admin B cannot edit Admin A's expense
    const regB = await handleApiRequest(
      req("/api/auth/register", {
        method: "POST",
        body: {
          email: "adminB@example.com",
          password: "password123",
          name: "Rafiq",
          messName: "Mess B",
        },
      }),
    );
    const adminB = (await regB.json()) as { token: string };
    const crossEdit = await handleApiRequest(
      req(`/api/expenses/${expMeal.id}`, {
        method: "PUT",
        token: adminB.token,
        body: { amount: 1 },
      }),
    );
    expect(crossEdit.status).toBe(404);
  });
});
