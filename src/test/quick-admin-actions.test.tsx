import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountsPage,
  ExpensesPage,
  MealsPage,
  MembersPage,
  PaymentsPage,
} from "@/components/app/live-pages";
import { apiClient } from "@/lib/api-client";
import { MonthContext } from "@/lib/data";
import {
  addExpenseToStore,
  addMemberToStore,
  clearAdminSession,
  getMessDataById,
  setAdminSession,
} from "@/lib/mess-store";
import { handleApiRequest } from "@/server/api-router";

describe("Quick Admin Actions and Meal-For-All Shortcuts", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00"));
    localStorage.clear();
    sessionStorage.clear();
    clearAdminSession();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("counts exactly 1 meal per active member on Breakfast/Lunch/Dinner for all clicks without double-counting", async () => {
    const messId = "mess_quick_meals_1";
    const month = "2026-12";
    setAdminSession({
      userId: "usr_qm_1",
      email: "admin@qm.test",
      name: "Admin",
      messId,
      memberId: "mem_qm_1",
      token: "tok_qm_1",
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    const m2 = addMemberToStore(messId, { name: "Rafi", status: "active" });
    const m3 = addMemberToStore(messId, { name: "Sadia", status: "active" });
    addMemberToStore(messId, { name: "Pending Guest", status: "new" });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const upsertSpy = vi
      .spyOn(apiClient.meals, "upsertDaily")
      .mockResolvedValue({ data: { success: true, count: 3 }, error: null });

    vi.spyOn(apiClient.workspace, "getWorkspace").mockImplementation(async (m) => {
      const local = getMessDataById(messId, m);
      return {
        data: {
          mess: local!.mess,
          members: local!.members,
          isAdmin: true,
          meals: local!.meals,
          expenses: local!.expenses,
          payments: local!.payments,
          summary: local!.summary,
          notifications: [],
          userId: "usr_qm_1",
        },
        error: null,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <MealsPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    const lunchAllBtn = await screen.findByRole("button", { name: "Lunch for all" });
    fireEvent.click(lunchAllBtn);

    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledTimes(1);
    });
    const lunchPayload = upsertSpy.mock.calls[0]?.[0] ?? [];
    expect(lunchPayload).toHaveLength(3);
    expect(lunchPayload.every((p) => p.lunch === 1 && p.breakfast === 0 && p.dinner === 0)).toBe(
      true,
    );
    expect(lunchPayload.map((p) => p.member_id)).toEqual(
      expect.arrayContaining(["mem_usr_qm_1", m2.id, m3.id]),
    );

    // Clicking Lunch for all again keeps lunch at 1 (never double-counts to 2)
    fireEvent.click(lunchAllBtn);
    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledTimes(2);
    });
    expect(upsertSpy.mock.calls[1]?.[0]?.every((p) => p.lunch === 1)).toBe(true);

    // Click Breakfast for all and Dinner for all
    fireEvent.click(screen.getByRole("button", { name: "Breakfast for all" }));
    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledTimes(3);
    });
    expect(upsertSpy.mock.calls[2]?.[0]?.every((p) => p.breakfast === 1 && p.lunch === 1)).toBe(
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "Dinner for all" }));
    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledTimes(4);
    });
    expect(
      upsertSpy.mock.calls[3]?.[0]?.every(
        (p) => p.breakfast === 1 && p.lunch === 1 && p.dinner === 1,
      ),
    ).toBe(true);

    expect(getMessDataById(messId, month)?.summary.total_meals).toBe(9);
  });

  it("validates and saves batch payments atomically via POST /api/payments/bulk", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-bulk-pay-"));
    const prevDataPath = process.env["DATA_PATH"];
    const prevDbUrl = process.env["DATABASE_URL"];
    process.env["DATA_PATH"] = path.join(tempDir, "store.json");
    delete process.env["DATABASE_URL"];

    try {
      const regRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "pay-admin@example.com",
            password: "Password123!",
            name: "Admin",
            messName: "Bulk Pay Mess",
          }),
        }),
      );
      const admin = (await regRes.json()) as {
        token: string;
        memberId: string;
        inviteCode: string;
      };

      const memRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/members", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${admin.token}`,
          },
          body: JSON.stringify({ name: "Tareq", room: "101" }),
        }),
      );
      const memBody = (await memRes.json()) as { id: string };

      const guestRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/auth/guest-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: admin.inviteCode, name: "Viewer" }),
        }),
      );
      const guest = (await guestRes.json()) as { token: string };

      // Non-admin blocked
      const forbidden = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/payments/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${guest.token}`,
          },
          body: JSON.stringify({
            items: [{ member_id: admin.memberId, date: "2026-12-03", amount: 500 }],
          }),
        }),
      );
      expect(forbidden.status).toBe(403);

      // Invalid second row rejects entire batch atomically
      const badBatch = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/payments/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${admin.token}`,
          },
          body: JSON.stringify({
            items: [
              { member_id: admin.memberId, date: "2026-12-03", amount: 1500 },
              { member_id: memBody.id, date: "2026-12-03", amount: 0 },
            ],
          }),
        }),
      );
      expect(badBatch.status).toBe(400);

      // Valid batch saves both
      const goodBatch = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/payments/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${admin.token}`,
          },
          body: JSON.stringify({
            items: [
              { member_id: admin.memberId, date: "2026-12-03", amount: 1500, method: "Cash" },
              { member_id: memBody.id, date: "2026-12-03", amount: 2200, method: "bKash" },
            ],
          }),
        }),
      );
      expect(goodBatch.status).toBe(200);
      const body = (await goodBatch.json()) as { success: boolean; count: number; ids: string[] };
      expect(body.success).toBe(true);
      expect(body.count).toBe(2);

      const wsRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/workspace?month=2026-12", {
          headers: { Authorization: `Bearer ${admin.token}` },
        }),
      );
      const ws = (await wsRes.json()) as { summary: { deposits: number }; payments: unknown[] };
      expect(ws.payments).toHaveLength(2);
      expect(ws.summary.deposits).toBe(3700);
    } finally {
      if (prevDataPath === undefined) delete process.env["DATA_PATH"];
      else process.env["DATA_PATH"] = prevDataPath;
      if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("supports Fill all dues in Multiple-at-once payment dialog, Verify all pending members, and Repeat expense", async () => {
    const messId = "mess_shortcuts_ui_1";
    const month = "2026-12";
    setAdminSession({
      userId: "usr_sc_1",
      email: "admin@sc.test",
      name: "Admin",
      messId,
      memberId: "mem_sc_1",
      token: "tok_sc_1",
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    addMemberToStore(messId, { name: "Nabil", status: "active" });
    addMemberToStore(messId, { name: "Pending One", status: "new" });
    addMemberToStore(messId, { name: "Pending Two", status: "new" });
    addExpenseToStore(messId, {
      date: "2026-12-02",
      type: "household",
      category: "Wi-Fi",
      description: "Fiber Net",
      amount: 1000,
      method: "Cash",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const bulkPaySpy = vi
      .spyOn(apiClient.payments, "recordBulk")
      .mockResolvedValue({ data: { success: true, count: 2, ids: ["p1", "p2"] }, error: null });
    const addExpSpy = vi
      .spyOn(apiClient.expenses, "add")
      .mockResolvedValue({ data: { success: true, id: "exp_rep_1" }, error: null });
    const updateMemSpy = vi
      .spyOn(apiClient.members, "updateStatus")
      .mockResolvedValue({ data: { success: true }, error: null });

    vi.spyOn(apiClient.workspace, "getWorkspace").mockImplementation(async (m) => {
      const local = getMessDataById(messId, m);
      return {
        data: {
          mess: local!.mess,
          members: local!.members,
          isAdmin: true,
          meals: local!.meals,
          expenses: local!.expenses,
          payments: local!.payments,
          summary: local!.summary,
          notifications: [],
          userId: "usr_sc_1",
        },
        error: null,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // 1. PaymentsPage: Fill all dues & save multiple payments at once
    const view = render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <PaymentsPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Add payment" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Multiple at once" }));
    fireEvent.click(screen.getByRole("button", { name: "Fill all dues" }));

    // Each of the 2 active members owes 500 from the 1000 household bill -> Total 1000
    expect(screen.getByText("2 payments calculated")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Save 2 Payments \(৳1,000\)/i }));

    await waitFor(() => {
      expect(bulkPaySpy).toHaveBeenCalledTimes(1);
    });
    expect(bulkPaySpy.mock.calls[0]?.[0]).toHaveLength(2);

    // 2. MembersPage: Verify all pending members in 1 click
    view.rerender(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <MembersPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );
    const verifyAllBtn = await screen.findByRole("button", { name: /Verify all \(2\)/i });
    fireEvent.click(verifyAllBtn);
    await waitFor(() => {
      expect(updateMemSpy).toHaveBeenCalledTimes(2);
    });

    // 3. ExpensesPage: 1-click Repeat expense
    view.rerender(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <ExpensesPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );
    const repeatBtn = await screen.findByRole("button", { name: "Repeat Fiber Net" });
    fireEvent.click(repeatBtn);
    await waitFor(() => {
      expect(addExpSpy).toHaveBeenCalledTimes(1);
    });
    expect(addExpSpy.mock.calls[0]?.[0]).toMatchObject({
      date: "2026-12-03",
      category: "Wi-Fi",
      description: "Fiber Net",
      amount: 1000,
    });

    // 4. AccountsPage: Copy summary button present
    view.rerender(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <AccountsPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Copy summary" })).toBeInTheDocument();
  });
});
