import { describe, it, expect, beforeEach, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import {
  getStoredMess,
  ensureStoredMess,
  addExpenseToStore,
  addPaymentToStore,
  addMemberToStore,
  upsertMealInStore,
  updateMessSettingsInStore,
  regenerateInviteCodeInStore,
  setAdminSession,
  clearAdminSession,
} from "@/lib/mess-store";
import { db, useInviteCode } from "@/lib/data";
import { serverSaveRecord } from "@/lib/server-storage.server";
import { apiClient } from "@/lib/api-client";
import { workspaceOptions } from "@/lib/workspace";

describe("Mess Context Resolution & Operation Reliability Suite", () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
      sessionStorage?.clear?.();
    } catch {
      // ignore
    }
    vi.restoreAllMocks();
  });

  describe("1. Self-healing Store Mutation Methods", () => {
    it("addExpenseToStore creates mess record and does not throw 'Mess not found'", () => {
      const messId = "mess_test_nonexistent_1";
      expect(getStoredMess(messId)).toBeNull();

      const expense = addExpenseToStore(messId, {
        date: "2026-11-17",
        type: "meal",
        category: "Rice",
        amount: 250,
      });

      expect(expense.id).toBeDefined();
      expect(expense.amount).toBe(250);
      const stored = getStoredMess(messId);
      expect(stored).not.toBeNull();
      expect(stored!.expenses).toHaveLength(1);
      expect(stored!.expenses[0]?.amount).toBe(250);
    });

    it("addPaymentToStore creates mess record and does not throw 'Mess not found'", () => {
      const messId = "mess_test_nonexistent_2";
      const payment = addPaymentToStore(messId, {
        date: "2026-11-17",
        member_id: "mem_1",
        amount: 1500,
      });

      expect(payment.id).toBeDefined();
      expect(payment.amount).toBe(1500);
      const stored = getStoredMess(messId);
      expect(stored).not.toBeNull();
      expect(stored!.payments).toHaveLength(1);
    });

    it("addMemberToStore creates mess record and does not throw 'Mess not found'", () => {
      const messId = "mess_test_nonexistent_3";
      const member = addMemberToStore(messId, {
        name: "Test Member",
        room: "101",
      });

      expect(member.id).toBeDefined();
      expect(member.name).toBe("Test Member");
      const stored = getStoredMess(messId);
      expect(stored).not.toBeNull();
      expect(stored!.members).toHaveLength(1);
    });

    it("upsertMealInStore creates mess record and does not throw 'Mess not found'", () => {
      const messId = "mess_test_nonexistent_4";
      const meal = upsertMealInStore(messId, {
        member_id: "mem_1",
        date: "2026-11-17",
        breakfast: 1,
        lunch: 1,
        dinner: 1,
      });

      expect(meal.member_id).toBe("mem_1");
      const stored = getStoredMess(messId);
      expect(stored).not.toBeNull();
      expect(stored!.meals).toHaveLength(1);
    });

    it("updateMessSettingsInStore and regenerateInviteCodeInStore do not throw 'Mess not found'", () => {
      const messId = "mess_test_nonexistent_5";
      const updated = updateMessSettingsInStore(messId, {
        name: "Updated Name",
      });
      expect(updated.name).toBe("Updated Name");

      const code = regenerateInviteCodeInStore(messId);
      expect(code).toMatch(/^\d{6}$/);
    });
  });

  describe("2. Server Storage self-healing", () => {
    it("serverSaveRecord auto-initializes unknown messId instead of returning 'Mess not found'", () => {
      const res = serverSaveRecord({
        messId: "mess_unknown_server_999",
        table: "mess_expenses",
        action: "insert",
        payload: {
          id: "exp_test_1",
          date: "2026-11-17",
          type: "meal",
          category: "Vegetables",
          amount: 120,
        },
        auth: { userId: "usr_admin", role: "admin" },
      });

      expect(res.error).toBeUndefined();
      expect(res.ok).toBe(true);
    });
  });

  describe("3. Frontend db operations with TypeScript API delegation", () => {
    it("loads the current invite code from the backend instead of a stale login session", async () => {
      setAdminSession({
        userId: "usr_admin_1",
        email: "admin@test.com",
        name: "Admin User",
        messId: "mess_api_123",
        token: "mock_jwt_token",
        inviteCode: "111111",
        createdAt: "2026-11-17",
      });

      vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
      const getInviteCodeSpy = vi.spyOn(apiClient.settings, "getInviteCode").mockResolvedValue({
        data: { success: true, code: "222222" },
        error: null,
      });
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient, children });

      const { result } = renderHook(() => useInviteCode(), { wrapper });
      await waitFor(() => expect(result.current.data).toBe("222222"));

      expect(getInviteCodeSpy).toHaveBeenCalledOnce();
      queryClient.clear();
    });

    it("scopes workspace cache keys to the active mess", () => {
      setAdminSession({
        userId: "usr_admin_1",
        email: "admin@test.com",
        name: "Admin User",
        messId: "mess_a",
        token: "token_a",
        createdAt: "2026-11-17",
      });
      const messAKey = workspaceOptions("2026-11").queryKey;

      setAdminSession({
        userId: "usr_admin_2",
        email: "other@test.com",
        name: "Other Admin",
        messId: "mess_b",
        token: "token_b",
        createdAt: "2026-11-17",
      });
      const messBKey = workspaceOptions("2026-11").queryKey;

      expect(messAKey).not.toEqual(messBKey);
    });

    it("db.from('mess_expenses').insert dispatches to apiClient when available", async () => {
      const addSpy = vi.spyOn(apiClient.expenses, "add").mockResolvedValue({
        data: { success: true, id: "exp_api_mock_123" },
        error: null,
      });

      setAdminSession({
        userId: "usr_admin_1",
        email: "admin@test.com",
        name: "Admin User",
        messId: "mess_api_123",
        token: "mock_jwt_token",
        createdAt: "2026-11-17",
      });

      const res = await db.from("mess_expenses").insert({
        date: "2026-11-17",
        type: "meal",
        category: "Groceries",
        amount: 300,
      });

      expect(addSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: "Groceries",
          amount: 300,
        }),
      );
      expect(res.error).toBeNull();
      expect((res.data as unknown as { id: string }).id).toBe("exp_api_mock_123");
    });

    it("db.from('payments').insert dispatches to apiClient when available", async () => {
      const recordSpy = vi.spyOn(apiClient.payments, "record").mockResolvedValue({
        data: { success: true, id: "pay_api_mock_456" },
        error: null,
      });

      setAdminSession({
        userId: "usr_admin_1",
        email: "admin@test.com",
        name: "Admin User",
        messId: "mess_api_123",
        token: "mock_jwt_token",
        createdAt: "2026-11-17",
      });

      const res = await db.from("payments").insert({
        member_id: "mem_2",
        date: "2026-11-17",
        amount: 2000,
      });

      expect(recordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          member_id: "mem_2",
          amount: 2000,
        }),
      );
      expect(res.error).toBeNull();
      expect((res.data as unknown as { id: string }).id).toBe("pay_api_mock_456");
    });

    it("db.from('mess_meals').upsert dispatches to apiClient when available", async () => {
      const upsertSpy = vi.spyOn(apiClient.meals, "upsertDaily").mockResolvedValue({
        data: { success: true, count: 1 },
        error: null,
      });

      setAdminSession({
        userId: "usr_admin_1",
        email: "admin@test.com",
        name: "Admin User",
        messId: "mess_api_123",
        token: "mock_jwt_token",
        createdAt: "2026-11-17",
      });

      const res = await db.from("mess_meals").upsert([
        {
          member_id: "mem_2",
          date: "2026-11-17",
          breakfast: 1,
          lunch: 1,
          dinner: 1,
        },
      ]);

      expect(upsertSpy).toHaveBeenCalled();
      expect(res.error).toBeNull();
    });
  });
});
