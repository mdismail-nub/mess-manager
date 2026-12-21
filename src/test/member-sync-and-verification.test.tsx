import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AccountsPage,
  DashboardPage,
  PaymentsPage,
  SettingsPage,
} from "@/components/app/live-pages";
import { apiClient } from "@/lib/api-client";
import { MonthContext, clearMemberSession, setMemberSession } from "@/lib/data";
import { clearAdminSession } from "@/lib/mess-store";
import type { WorkspacePayload } from "@/lib/workspace";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/lib/pwa", () => ({
  usePwa: () => ({
    isStandalone: false,
    isInstallable: false,
    hasUpdate: false,
    promptInstall: vi.fn(),
    updateApp: vi.fn(),
  }),
}));

describe("Member Dashboard Synchronization and Persistent Verification", () => {
  const month = "2026-12";

  beforeEach(() => {
    vi.restoreAllMocks();
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    localStorage.clear();
    sessionStorage.clear();
    clearAdminSession();
    clearMemberSession();
  });

  afterEach(() => {
    cleanup();
  });

  function setupVerifiedMemberSession() {
    setMemberSession({
      messId: "mess_sync_1",
      code: "123456",
      memberId: "mem_sakib",
      memberName: "Sakib",
      messName: "Shapla Mess",
      token: "gst_tok_sakib",
    });
  }

  function makePayload(overrides?: Partial<WorkspacePayload>): WorkspacePayload {
    return {
      mess: {
        id: "mess_sync_1",
        owner_id: "usr_admin",
        name: "Shapla Mess",
        manager: "Tanvir",
        address: "Dhanmondi",
        start_day: 1,
        currency: "BDT (৳)",
        show_invite_to_members: true,
        meal_categories: ["Rice", "Vegetables"],
        household_categories: ["Wi-Fi", "Gas"],
        invite_code: "123456",
      },
      members: [
        {
          id: "mem_admin",
          user_id: "usr_admin",
          role: "admin",
          name: "Tanvir",
          phone: "",
          room: "101",
          joined: "2026-12-01",
          status: "active",
          tone: "primary",
        },
        {
          id: "mem_sakib",
          user_id: null,
          role: "member",
          name: "Sakib",
          phone: "01700000001",
          room: "202",
          joined: "2026-12-01",
          status: "active",
          tone: "mint",
        },
        {
          id: "mem_rakib",
          user_id: null,
          role: "member",
          name: "Rakib",
          phone: "",
          room: "203",
          joined: "2026-12-01",
          status: "active",
          tone: "peach",
        },
      ],
      isAdmin: false,
      isGuestMember: true,
      meals: [
        {
          id: "ml_1",
          member_id: "mem_sakib",
          date: "2026-12-02",
          breakfast: 1,
          lunch: 1,
          dinner: 1,
        },
      ],
      expenses: [
        {
          id: "exp_1",
          date: "2026-12-02",
          type: "meal",
          category: "Rice",
          description: "Bazar",
          amount: 600,
          member_id: null,
          method: "Cash",
          created_at: "2026-12-02T10:00:00.000Z",
        },
      ],
      payments: [
        {
          id: "pay_sakib",
          date: "2026-12-02",
          member_id: "mem_sakib",
          amount: 1500,
          method: "Cash",
          kind: "Deposit",
          reference: "Dec-1",
          created_at: "2026-12-02T10:00:00.000Z",
        },
        {
          id: "pay_rakib",
          date: "2026-12-02",
          member_id: "mem_rakib",
          amount: 2000,
          method: "bKash",
          kind: "Deposit",
          reference: "Dec-2",
          created_at: "2026-12-02T10:00:00.000Z",
        },
      ],
      summary: {
        food: 600,
        household: 0,
        total_meals: 3,
        deposits: 3500,
        active_members: 3,
      },
      notifications: [],
      userId: "mem_sakib",
      own: "mem_sakib",
      myMemberId: "mem_sakib",
      ...overrides,
    };
  }

  it("never shows verification pending banner for verified members, even if server previously used token ID", async () => {
    setupVerifiedMemberSession();
    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.settings, "getInviteCode").mockResolvedValue({
      data: { success: true, code: "123456" },
      error: null,
    });
    vi.spyOn(apiClient.workspace, "getWorkspace").mockResolvedValue({
      data: makePayload(),
      error: null,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <DashboardPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome, Sakib\./i)).toBeInTheDocument();
    });

    expect(screen.queryByText(/Verification pending/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Message Admin/i }).length).toBeGreaterThanOrEqual(
      1,
    );
  });

  it("filters member accounts and payments to the verified member while letting them toggle All payments", async () => {
    setupVerifiedMemberSession();
    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);
    vi.spyOn(apiClient.workspace, "getWorkspace").mockResolvedValue({
      data: makePayload(),
      error: null,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <AccountsPage />
          <PaymentsPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("My account")).toBeInTheDocument();
    });

    // AccountsPage only shows Sakib's card, not Rakib's
    expect(screen.getAllByText("Sakib").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Rakib")).not.toBeInTheDocument();

    // PaymentsPage defaults to My payments (only Sakib's payment)
    expect(screen.getByText(/Dec-1/)).toBeInTheDocument();
    expect(screen.queryByText(/Dec-2/)).not.toBeInTheDocument();

    // Switching to All payments shows Rakib's payment too
    fireEvent.click(screen.getByRole("button", { name: "All payments" }));
    expect(screen.getByText(/Dec-2/)).toBeInTheDocument();
  });

  it("updates SettingsPage inputs and invite code visibility immediately when admin updates mess settings", async () => {
    setupVerifiedMemberSession();
    vi.spyOn(apiClient, "isAvailable").mockReturnValue(true);

    let currentPayload = makePayload();
    vi.spyOn(apiClient.workspace, "getWorkspace").mockImplementation(async () => ({
      data: currentPayload,
      error: null,
    }));
    const inviteSpy = vi.spyOn(apiClient.settings, "getInviteCode").mockImplementation(async () => {
      if (!currentPayload.mess.show_invite_to_members) {
        return { data: null, error: "Invitation code is hidden by admin.", status: 403 };
      }
      return {
        data: { success: true, code: currentPayload.mess.invite_code || "123456" },
        error: null,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MonthContext.Provider value={{ month, setMonth: vi.fn() }}>
          <SettingsPage />
        </MonthContext.Provider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Mess name").value).toBe("Shapla Mess");
    });
    expect(screen.getByText("123456")).toBeInTheDocument();

    // Admin updates mess name, manager, and hides invite code
    currentPayload = makePayload({
      mess: {
        ...currentPayload.mess,
        name: "Green Villa Mess",
        manager: "Karim",
        address: "Banani",
        show_invite_to_members: false,
        invite_code: "",
      },
    });
    await qc.invalidateQueries();

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Mess name").value).toBe("Green Villa Mess");
      expect(screen.getByLabelText<HTMLInputElement>("Manager").value).toBe("Karim");
      expect(screen.getByLabelText<HTMLInputElement>("Address").value).toBe("Banani");
    });
    await waitFor(() => {
      expect(screen.queryByText("123456")).not.toBeInTheDocument();
    });
    expect(inviteSpy).toHaveBeenCalled();
  });
});
