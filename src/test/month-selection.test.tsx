import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveDialog } from "@/components/app/live-dialog";
import { MealsPage } from "@/components/app/live-pages";
import { apiClient } from "@/lib/api-client";
import { MonthContext } from "@/lib/data";
import { clearAdminSession, getMessDataById, setAdminSession } from "@/lib/mess-store";
import { handleApiRequest } from "@/server/api-router";

describe("Selected month data entry and calculation", () => {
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

  it("syncs MealsPage date and saves meals into November when month changes from December to November", async () => {
    const messId = "mess_month_ui_1";
    setAdminSession({
      userId: "usr_m1",
      email: "admin@month.test",
      name: "Admin",
      messId,
      memberId: "mem_m1",
      token: "tok_m1",
      createdAt: "2026-11-01T00:00:00.000Z",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const upsertSpy = vi
      .spyOn(apiClient.meals, "upsertDaily")
      .mockResolvedValue({ data: { success: true, count: 1 }, error: null });

    vi.spyOn(apiClient.workspace, "getWorkspace").mockImplementation(async (month) => {
      const local = getMessDataById(messId, month);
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
          userId: "usr_m1",
        },
        error: null,
      };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function Harness() {
      const [month, setMonth] = useState("2026-12");
      return (
        <QueryClientProvider client={qc}>
          <MonthContext.Provider value={{ month, setMonth }}>
            <button type="button" onClick={() => setMonth("2026-11")}>
              Switch to November
            </button>
            <MealsPage />
          </MonthContext.Provider>
        </QueryClientProvider>
      );
    }

    render(<Harness />);

    const dateInput = await screen.findByLabelText<HTMLInputElement>("Meal date");
    expect(dateInput.value).toBe("2026-12-03");

    fireEvent.click(screen.getByText("Switch to November"));

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Meal date").value).toBe("2026-11-01");
    });

    fireEvent.click(screen.getByLabelText("More breakfast for Admin"));
    fireEvent.click(screen.getByRole("button", { name: "Save meals" }));

    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledTimes(1);
    });

    const sentMeals = upsertSpy.mock.calls[0]?.[0];
    expect(sentMeals?.[0]?.date).toBe("2026-11-01");
    expect(sentMeals?.[0]?.breakfast).toBe(0.5);

    // November store has the meal; December store does not
    expect(getMessDataById(messId, "2026-11")?.meals).toHaveLength(1);
    expect(getMessDataById(messId, "2026-12")?.meals).toHaveLength(0);
  });

  it("defaults LiveDialog expense and payment dates to the selected month (November) instead of today (December)", async () => {
    const messId = "mess_month_dialog_1";
    setAdminSession({
      userId: "usr_m2",
      email: "admin2@month.test",
      name: "Admin",
      messId,
      memberId: "mem_m2",
      token: "tok_m2",
      createdAt: "2026-11-01T00:00:00.000Z",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const addExpSpy = vi
      .spyOn(apiClient.expenses, "add")
      .mockResolvedValue({ data: { success: true, id: "exp_nov_1" }, error: null });

    vi.spyOn(apiClient.workspace, "getWorkspace").mockImplementation(async (month) => {
      const local = getMessDataById(messId, month);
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
          userId: "usr_m2",
        },
        error: null,
      };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function Harness() {
      const [month, setMonth] = useState("2026-12");
      return (
        <QueryClientProvider client={qc}>
          <MonthContext.Provider value={{ month, setMonth }}>
            <button type="button" onClick={() => setMonth("2026-11")}>
              Select November
            </button>
            <LiveDialog kind="expense" />
          </MonthContext.Provider>
        </QueryClientProvider>
      );
    }

    render(<Harness />);

    const trigger = await screen.findByRole("button", { name: "Add expense" });
    fireEvent.click(screen.getByText("Select November"));
    fireEvent.click(trigger);

    const dialogDate = await screen.findByLabelText<HTMLInputElement>("Date");
    expect(dialogDate.value).toBe("2026-11-01");

    fireEvent.change(dialogDate, { target: { value: "2026-11-18" } });
    fireEvent.change(screen.getByLabelText("Amount (৳)"), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(addExpSpy).toHaveBeenCalledTimes(1);
    });

    expect(addExpSpy.mock.calls[0]?.[0]?.date).toBe("2026-11-18");
    expect(getMessDataById(messId, "2026-11")?.summary.food).toBe(900);
    expect(getMessDataById(messId, "2026-12")?.summary.food).toBe(0);
  });

  it("isolates November vs December entries and rejects invalid dates on backend API", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-month-test-"));
    const prevDataPath = process.env["DATA_PATH"];
    process.env["DATA_PATH"] = path.join(tempDir, "mess-db.json");

    try {
      const regRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "nov@mess.test",
            password: "Password123!",
            name: "Nov Admin",
            messName: "Nov Mess",
          }),
        }),
      );
      expect(regRes.status).toBe(200);
      const regData = (await regRes.json()) as { token: string; memberId: string };
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${regData.token}`,
      };

      // Invalid date rejected
      const badExpRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            date: "2026-02-31",
            type: "meal",
            category: "Rice",
            amount: 500,
          }),
        }),
      );
      expect(badExpRes.status).toBe(400);

      // Add November expense, payment, and meals while system date is Dec 3, 2026
      const novExpRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            date: "2026-11-14",
            type: "meal",
            category: "Fish & meat",
            amount: 1000,
          }),
        }),
      );
      expect(novExpRes.status).toBe(200);

      const novMealRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/meals/daily", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify([
            {
              member_id: regData.memberId,
              date: "2026-11-14",
              breakfast: 1,
              lunch: 2,
              dinner: 1,
            },
          ]),
        }),
      );
      expect(novMealRes.status).toBe(200);

      const novPayRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/payments", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            date: "2026-11-14",
            member_id: regData.memberId,
            amount: 1500,
            method: "Cash",
          }),
        }),
      );
      expect(novPayRes.status).toBe(200);

      // Add December expense
      const decExpRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            date: "2026-12-03",
            type: "meal",
            category: "Rice",
            amount: 600,
          }),
        }),
      );
      expect(decExpRes.status).toBe(200);

      const novWsRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/workspace?month=2026-11", {
          headers: authHeaders,
        }),
      );
      expect(novWsRes.status).toBe(200);
      const novWs = (await novWsRes.json()) as {
        expenses: Array<{ date: string; amount: number }>;
        meals: Array<{ date: string }>;
        payments: Array<{ date: string; amount: number }>;
        summary: { food: number; total_meals: number; deposits: number };
      };
      expect(novWs.expenses).toHaveLength(1);
      expect(novWs.expenses[0]?.date).toBe("2026-11-14");
      expect(novWs.summary).toMatchObject({ food: 1000, total_meals: 4, deposits: 1500 });

      const decWsRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/workspace?month=2026-12", {
          headers: authHeaders,
        }),
      );
      expect(decWsRes.status).toBe(200);
      const decWs = (await decWsRes.json()) as {
        expenses: Array<{ date: string; amount: number }>;
        summary: { food: number; total_meals: number; deposits: number };
      };
      expect(decWs.expenses).toHaveLength(1);
      expect(decWs.expenses[0]?.date).toBe("2026-12-03");
      expect(decWs.summary).toMatchObject({ food: 600, total_meals: 0, deposits: 0 });
    } finally {
      if (prevDataPath === undefined) delete process.env["DATA_PATH"];
      else process.env["DATA_PATH"] = prevDataPath;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
