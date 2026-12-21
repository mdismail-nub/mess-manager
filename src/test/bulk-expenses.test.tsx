import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpensesPage } from "@/components/app/live-pages";
import { apiClient } from "@/lib/api-client";
import { MonthContext } from "@/lib/data";
import {
  evaluateSimpleAmount,
  inferCategoryAndType,
  parseQuickExpenseLines,
} from "@/lib/expense-parser";
import { clearAdminSession, getMessDataById, setAdminSession } from "@/lib/mess-store";
import { handleApiRequest } from "@/server/api-router";

describe("Bulk and Single Expense Entry", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    clearAdminSession();
  });

  afterEach(() => {
    cleanup();
  });

  it("validates and saves multiple expenses atomically via POST /api/expenses/bulk", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mess-bulk-exp-"));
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
            email: "bulk-admin@example.com",
            password: "Password123!",
            name: "Admin",
            messName: "Bulk Test Mess",
          }),
        }),
      );
      const admin = (await regRes.json()) as { token: string; inviteCode: string };

      const guestRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/auth/guest-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: admin.inviteCode, name: "Member" }),
        }),
      );
      const guest = (await guestRes.json()) as { token: string };

      // Non-admin blocked
      const forbiddenRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${guest.token}`,
          },
          body: JSON.stringify({
            items: [{ date: "2026-12-03", type: "meal", category: "Rice", amount: 500 }],
          }),
        }),
      );
      expect(forbiddenRes.status).toBe(403);

      // Invalid second row rejects entire batch without saving first row
      const badBatchRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${admin.token}`,
          },
          body: JSON.stringify({
            items: [
              { date: "2026-12-03", type: "meal", category: "Rice", amount: 500 },
              { date: "2026-12-03", type: "household", category: "Gas", amount: -10 },
            ],
          }),
        }),
      );
      expect(badBatchRes.status).toBe(400);

      const wsBefore = (await (
        await handleApiRequest(
          new Request("http://127.0.0.1:3000/api/workspace?month=2026-12", {
            headers: { Authorization: `Bearer ${admin.token}` },
          }),
        )
      ).json()) as { expenses: unknown[] };
      expect(wsBefore.expenses).toHaveLength(0);

      // Valid batch saves all 3 expenses and computes totals
      const goodBatchRes = await handleApiRequest(
        new Request("http://127.0.0.1:3000/api/expenses/bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${admin.token}`,
          },
          body: JSON.stringify({
            items: [
              {
                date: "2026-12-03",
                type: "meal",
                category: "Rice",
                description: "Miniket 25kg",
                amount: 1650,
                method: "Cash",
              },
              {
                date: "2026-12-03",
                type: "meal",
                category: "Vegetables",
                description: "Daily veggies",
                amount: 350,
                method: "bKash",
              },
              {
                date: "2026-12-03",
                type: "household",
                category: "Wi-Fi",
                description: "Monthly fiber",
                amount: 1000,
                method: "Nagad",
              },
            ],
          }),
        }),
      );
      expect(goodBatchRes.status).toBe(200);
      const batchBody = (await goodBatchRes.json()) as {
        success: boolean;
        count: number;
        ids: string[];
      };
      expect(batchBody.success).toBe(true);
      expect(batchBody.count).toBe(3);
      expect(batchBody.ids).toHaveLength(3);

      const wsAfter = (await (
        await handleApiRequest(
          new Request("http://127.0.0.1:3000/api/workspace?month=2026-12", {
            headers: { Authorization: `Bearer ${admin.token}` },
          }),
        )
      ).json()) as {
        expenses: Array<{ description: string; amount: number }>;
        summary: { food: number; household: number };
      };
      expect(wsAfter.expenses).toHaveLength(3);
      expect(wsAfter.summary.food).toBe(2000);
      expect(wsAfter.summary.household).toBe(1000);
    } finally {
      if (prevDataPath === undefined) delete process.env["DATA_PATH"];
      else process.env["DATA_PATH"] = prevDataPath;
      if (prevDbUrl !== undefined) process.env["DATABASE_URL"] = prevDbUrl;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("defaults Add Expense dialog to one-by-one mode and allows switching to multiple-at-once with live calculation", async () => {
    const messId = "mess_bulk_ui_1";
    const month = "2026-12";
    setAdminSession({
      userId: "usr_bulk_1",
      email: "admin@bulk-ui.test",
      name: "Admin",
      messId,
      memberId: "mem_bulk_1",
      token: "tok_bulk_1",
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const bulkSpy = vi.spyOn(apiClient.expenses, "addBulk").mockResolvedValue({
      data: { success: true, count: 3, ids: ["exp_b1", "exp_b2", "exp_b3"] },
      error: null,
    });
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
          userId: "usr_bulk_1",
        },
        error: null,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <ExpensesPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    const addBtn = await screen.findByRole("button", { name: "Add expense" });
    fireEvent.click(addBtn);

    // Defaults to One by one mode
    const singleTab = await screen.findByRole("tab", { name: "One by one" });
    const bulkTab = screen.getByRole("tab", { name: "Multiple at once" });
    expect(singleTab).toHaveAttribute("aria-selected", "true");
    expect(bulkTab).toHaveAttribute("aria-selected", "false");

    // Switch to Multiple at once
    fireEvent.click(bulkTab);
    expect(bulkTab).toHaveAttribute("aria-selected", "true");

    // Add a 3rd expense row
    fireEvent.click(screen.getByRole("button", { name: "Add another expense" }));

    const amountInputs = screen.getAllByLabelText("Amount (৳)");
    const descInputs = screen.getAllByLabelText("Description (optional)");
    const typeSelects = screen.getAllByLabelText("Type");
    expect(amountInputs).toHaveLength(3);

    fireEvent.change(descInputs[0]!, { target: { value: "Chicken" } });
    fireEvent.change(amountInputs[0]!, { target: { value: "650" } });

    fireEvent.change(descInputs[1]!, { target: { value: "Vegetables" } });
    fireEvent.change(amountInputs[1]!, { target: { value: "250" } });

    fireEvent.change(typeSelects[2]!, { target: { value: "household" } });
    fireEvent.change(descInputs[2]!, { target: { value: "Internet Bill" } });
    fireEvent.change(amountInputs[2]!, { target: { value: "1100" } });

    // Live calculation displays subtotals and grand total before saving
    expect(screen.getByText("3 expenses calculated")).toBeInTheDocument();
    expect(screen.getByText("Food: ৳900")).toBeInTheDocument();
    expect(screen.getByText("Household: ৳1,100")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save 3 Expenses \(৳2,000\)/i }));

    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledTimes(1);
    });

    const sent = bulkSpy.mock.calls[0]?.[0];
    expect(sent).toHaveLength(3);
    expect(sent?.[0]).toMatchObject({ type: "meal", description: "Chicken", amount: 650 });
    expect(sent?.[1]).toMatchObject({ type: "meal", description: "Vegetables", amount: 250 });
    expect(sent?.[2]).toMatchObject({
      type: "household",
      description: "Internet Bill",
      amount: 1100,
    });

    // After saving, all 3 expenses appear on ExpensesPage with recalculated summaries
    await waitFor(() => {
      expect(screen.getByText("Chicken")).toBeInTheDocument();
      expect(screen.getByText("Vegetables")).toBeInTheDocument();
      expect(screen.getByText("Internet Bill")).toBeInTheDocument();
    });
    expect(getMessDataById(messId, month)?.summary.food).toBe(900);
    expect(getMessDataById(messId, month)?.summary.household).toBe(1100);
  });

  it("parses pasted expense lists with math expressions and auto-categorizes food vs household items", () => {
    const mealCats = ["Rice", "Vegetables", "Fish & meat", "Eggs", "Cooking oil", "Spices"];
    const houseCats = ["Wi-Fi", "Electricity", "Gas", "Water", "Cleaning"];

    expect(evaluateSimpleAmount("200+50")).toBe(250);
    expect(evaluateSimpleAmount("3 * 120")).toBe(360);
    expect(evaluateSimpleAmount("৳1,650")).toBe(1650);
    expect(inferCategoryAndType("Chicken 2kg", mealCats, houseCats)).toMatchObject({
      type: "meal",
      category: "Fish & meat",
      matched: true,
    });
    expect(inferCategoryAndType("Internet router bill", mealCats, houseCats)).toMatchObject({
      type: "household",
      category: "Wi-Fi",
      matched: true,
    });

    const parsed = parseQuickExpenseLines(
      [
        "Miniket Rice 1650",
        "Chicken - 650",
        "Vegetables: 200+50",
        "Wi-Fi 1000",
        "2026-12-02 Gas cylinder 1400",
      ].join("\n"),
      mealCats,
      houseCats,
      "2026-12-03",
      "Cash",
    );

    expect(parsed.skippedLines).toHaveLength(0);
    expect(parsed.items).toHaveLength(5);
    expect(parsed.items[0]).toMatchObject({
      type: "meal",
      category: "Rice",
      description: "Miniket Rice",
      amount: 1650,
      date: "2026-12-03",
    });
    expect(parsed.items[2]).toMatchObject({
      type: "meal",
      category: "Vegetables",
      amount: 250,
    });
    expect(parsed.items[3]).toMatchObject({
      type: "household",
      category: "Wi-Fi",
      amount: 1000,
    });
    expect(parsed.items[4]).toMatchObject({
      type: "household",
      category: "Gas",
      amount: 1400,
      date: "2026-12-02",
    });
  });

  it("supports instant Save parsed now from Paste list and 1-click Load food preset", async () => {
    const messId = "mess_fast_bulk_1";
    const month = "2026-12";
    setAdminSession({
      userId: "usr_fast_1",
      email: "admin@fast-bulk.test",
      name: "Admin",
      messId,
      memberId: "mem_fast_1",
      token: "tok_fast_1",
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    const bulkSpy = vi.spyOn(apiClient.expenses, "addBulk").mockResolvedValue({
      data: { success: true, count: 3, ids: ["exp_f1", "exp_f2", "exp_f3"] },
      error: null,
    });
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
          userId: "usr_fast_1",
        },
        error: null,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <ExpensesPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Add expense" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Multiple at once" }));

    // 1-click Load food preset adds all standard food category rows
    fireEvent.click(screen.getByRole("button", { name: "Load food preset" }));
    expect(screen.getAllByLabelText("Amount (৳)").length).toBeGreaterThanOrEqual(6);

    // Quick Paste allows typing/pasting a list and saving directly in one click
    fireEvent.click(screen.getByRole("button", { name: "Paste list" }));
    const pasteBox = screen.getByLabelText("Paste expense list");
    fireEvent.change(pasteBox, {
      target: { value: "Rice 1200\nEggs 2*120\nElectricity bill 950" },
    });

    expect(screen.getByText(/3 items ready \(৳2,390\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save parsed now" }));

    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledTimes(1);
    });
    const sent = bulkSpy.mock.calls[0]?.[0];
    expect(sent).toHaveLength(3);
    expect(sent?.[0]).toMatchObject({ type: "meal", category: "Rice", amount: 1200 });
    expect(sent?.[1]).toMatchObject({ type: "meal", category: "Eggs", amount: 240 });
    expect(sent?.[2]).toMatchObject({
      type: "household",
      category: "Electricity",
      amount: 950,
    });

    await waitFor(() => {
      expect(screen.getByText("Electricity bill")).toBeInTheDocument();
    });
    expect(getMessDataById(messId, month)?.summary.food).toBe(1440);
    expect(getMessDataById(messId, month)?.summary.household).toBe(950);
  });
});
