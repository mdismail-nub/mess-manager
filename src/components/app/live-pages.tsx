import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "@/lib/workspace";
import {
  useSave,
  db,
  monthLabel,
  today,
  useInviteCode,
  useMonth,
  getMemberSession,
  broadcastWorkspaceSync,
  type MemberStatus,
} from "@/lib/data";
import { getAdminSession } from "@/lib/mess-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Avatar, Money, PageIntro, StatCard, EmptyState, StatusBadge } from "./ui";
import { LiveDialog, EditExpenseDialog } from "./live-dialog";
import { ChartEmpty, ChartTip, axis, shortTaka } from "./charts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  Calculator,
  Wallet,
  Users,
  ShoppingBasket,
  Home,
  UtensilsCrossed,
  Plus,
  Minus,
  Save,
  Trash2,
  Copy,
  RefreshCw,
  Download,
  ArrowRight,
  Megaphone,
  Share2,
  MessageSquare,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Sparkles,
  CheckCheck,
} from "lucide-react";
import { toast } from "sonner";
import { ExportDialog } from "@/components/app/export-dialog";
import { SendNotificationDialog, MessageAdminDialog } from "./notification-dialog";
import { createMessInviteLink } from "@/lib/invite";
import { usePwa } from "@/lib/pwa";
import { useOnlineStatus, usePendingEntities } from "@/lib/offline-sync";
import { Smartphone, HardDrive, Wifi, WifiOff, CheckCircle } from "lucide-react";
import { cn } from "@/lib/utils";

function ConfirmDeleteDialog({
  title,
  description,
  onConfirm,
  disabled,
  triggerLabel,
}: {
  title: string;
  description: string;
  onConfirm: () => void;
  disabled?: boolean;
  triggerLabel: string;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={triggerLabel}
          title={triggerLabel}
          disabled={disabled}
        >
          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function belongsToCurrentUserLedger(
  row: { id: string },
  workspace: ReturnType<typeof useWorkspace>,
) {
  const activeId = workspace.own?.id || workspace.myMemberId || workspace.userId;
  if (!activeId || row.id === activeId) return true;
  return workspace.members.some((member) => member.id === row.id && member.user_id === activeId);
}

export function SpendingChart() {
  const w = useWorkspace();
  const data = Object.values(
    (w.expenses || []).reduce(
      (
        a: Record<string, { fullDate: string; day: string; food: number; household: number }>,
        e: { date: string; type: string; amount: number | string },
      ) => {
        const r = a[e.date] ?? { fullDate: e.date, day: e.date.slice(5), food: 0, household: 0 };
        r[e.type === "meal" ? "food" : "household"] += Number(e.amount);
        a[e.date] = r;
        return a;
      },
      {} as Record<string, { fullDate: string; day: string; food: number; household: number }>,
    ),
  ).sort((a, b) => a.fullDate.localeCompare(b.fullDate));

  return (
    <section className="min-w-0">
      <h2 className="mb-4 text-lg font-bold">Daily spending</h2>
      <div className="mb-3 flex gap-5 text-xs">
        <span className="flex items-center gap-2">
          <i className="h-2 w-2 rounded-full bg-chart-1" />
          Food
        </span>
        <span className="flex items-center gap-2">
          <i className="h-2 w-2 rounded-full bg-chart-3" />
          Household
        </span>
      </div>
      {!data.length ? (
        <ChartEmpty />
      ) : (
        <div className="h-64">
          <ResponsiveContainer>
            <BarChart data={data}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="day" {...axis} />
              <YAxis {...axis} width={55} tickFormatter={shortTaka} />
              <Tooltip content={<ChartTip total />} cursor={{ fill: "var(--secondary)" }} />
              <Bar dataKey="food" name="Food" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="household"
                name="Household"
                fill="var(--chart-3)"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function NoticeBoard() {
  const w = useWorkspace();
  const notifications = w.notifications ?? [];

  const typeConfig: Record<string, { tone: string; label: string }> = {
    notice: { tone: "bg-lime text-lime-foreground", label: "Notice" },
    reminder: { tone: "bg-peach text-peach-foreground", label: "Reminder" },
    alert: { tone: "bg-destructive text-destructive-foreground", label: "Urgent Alert" },
    info: { tone: "bg-cyan text-cyan-foreground", label: "Info" },
  };

  const myId = w.own?.id || w.myMemberId || w.userId;

  return (
    <section className="rounded-2xl sm:rounded-3xl border bg-card p-4 sm:p-6 shadow-card min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="grid h-9 w-9 sm:h-10 sm:w-10 place-items-center rounded-2xl bg-primary text-primary-foreground shrink-0">
            <Megaphone className="h-4 w-4 sm:h-5 sm:w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold truncate">Mess Notice Board</h2>
            <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
              Broadcast announcements and member updates
            </p>
          </div>
        </div>
        {w.isAdmin ? <SendNotificationDialog /> : <MessageAdminDialog />}
      </div>

      {notifications.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <p className="font-semibold">No active notices</p>
          <p className="mt-1 text-xs">
            {w.isAdmin
              ? "Keep your housemates informed. Click 'Send Notice' to broadcast an announcement."
              : "No notices have been posted yet. Need to turn off a meal? Click 'Message Admin'."}
          </p>
        </div>
      ) : (
        <div className="mt-4 sm:mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-w-0">
          {notifications.slice(0, 6).map((n) => {
            const cfg = typeConfig[n.type] ?? typeConfig["notice"]!;
            const sender = w.members.find((m) => m.id === n.sender_id || m.user_id === n.sender_id);
            const recipient = w.members.find(
              (m) => m.id === n.recipient_id || m.user_id === n.recipient_id,
            );

            const isFromMemberToAdmin = Boolean(
              w.isAdmin &&
              n.sender_id &&
              n.sender_id !== w.own?.id &&
              (sender?.role !== "admin" ||
                n.recipient_id === w.own?.id ||
                n.recipient_id === w.mess?.owner_id),
            );
            const isTargetedToMe = Boolean(
              !w.isAdmin &&
              n.recipient_id &&
              (n.recipient_id === myId ||
                n.recipient_id === w.own?.id ||
                n.recipient_id === w.own?.user_id),
            );
            const isSentByMe = Boolean(
              !w.isAdmin &&
              n.sender_id &&
              (n.sender_id === myId || n.sender_id === w.own?.id || n.sender_id === w.own?.user_id),
            );

            return (
              <article
                key={n.id}
                className={`relative flex flex-col justify-between rounded-2xl border p-3.5 sm:p-4 shadow-sm transition-all min-w-0 overflow-hidden ${
                  isFromMemberToAdmin
                    ? "border-primary/40 bg-primary/5 dark:bg-primary/10"
                    : "border-border bg-background/60"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${cfg.tone}`}
                    >
                      {cfg.label}
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {new Date(n.created_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  </div>

                  <h3 className="mt-2 text-xs sm:text-sm font-bold text-foreground break-words [overflow-wrap:anywhere]">
                    {n.title}
                  </h3>
                  <p className="mt-1.5 text-[11px] sm:text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {n.message}
                  </p>
                </div>

                <div className="mt-3 border-t pt-2 text-[10px]">
                  {w.isAdmin ? (
                    isFromMemberToAdmin ? (
                      <span className="font-semibold text-primary">
                        💬 From: {sender?.name || "Housemate"}
                      </span>
                    ) : n.recipient_id ? (
                      <span className="font-semibold text-foreground">
                        👤 Only to: {recipient?.name || "Specific Housemate"}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">📢 Sent to all housemates</span>
                    )
                  ) : isSentByMe ? (
                    <span className="font-semibold text-primary">📤 Sent to Admin</span>
                  ) : isTargetedToMe ? (
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      🔒 For you specifically
                    </span>
                  ) : (
                    <span className="text-muted-foreground">📢 Sent to all housemates</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function DashboardPage() {
  const w = useWorkspace();
  const nav = useNavigate();
  const invite = useInviteCode();
  const rawMessInviteCode = (w.mess as unknown as { invite_code?: string } | undefined)
    ?.invite_code;
  const inviteCode = w.isAdmin
    ? invite.data || rawMessInviteCode
    : w.mess?.show_invite_to_members === false
      ? null
      : rawMessInviteCode || invite.data;
  const hasSavedMemberId = Boolean(w.myMemberId || getMemberSession()?.memberId);

  const qc = useQueryClient();
  const [verifyingAll, setVerifyingAll] = useState(false);
  const pendingMembers = w.members.filter((m) => m.status === "new");

  const handleQuickVerify = async (memberIds: string[]) => {
    if (!memberIds.length || verifyingAll) return;
    setVerifyingAll(true);
    try {
      for (const id of memberIds) {
        const res = await db.from("mess_members").update({ status: "active" }).eq("id", id);
        if (res?.error) throw new Error(res.error.message);
      }
      await qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      toast.success(
        memberIds.length === 1 ? "Member verified" : `${memberIds.length} members verified`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify member(s).");
    } finally {
      setVerifyingAll(false);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8 min-w-0">
      <section className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-primary-soft p-4 sm:p-6 lg:p-8 min-w-0">
        <p className="text-xs sm:text-sm text-accent-foreground">
          {monthLabel(w.month)} · {w.isAdmin ? "Admin overview" : "Member overview (View-Only)"}
        </p>
        <h1 className="mt-1 sm:mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight truncate">
          Welcome, {w.own?.name?.split(" ")[0] ?? "housemate"}.
        </h1>
        <p className="mt-1.5 sm:mt-3 text-xs sm:text-sm text-muted-foreground truncate">
          {w.mess?.name} · A good month starts around the table.
        </p>
        <div className="mt-4 sm:mt-6 flex flex-wrap gap-2 sm:gap-3">
          {w.isAdmin ? (
            <>
              <LiveDialog kind="expense" />
              <LiveDialog kind="payment" />
              <Button variant="outline" onClick={() => nav({ to: "/meals" })}>
                <UtensilsCrossed />
                Log meals
              </Button>
              <SendNotificationDialog />
            </>
          ) : w.own?.status === "active" ? (
            <>
              <Button onClick={() => nav({ to: "/accounts" })}>
                My account <ArrowRight />
              </Button>
              <MessageAdminDialog />
            </>
          ) : null}
        </div>
      </section>

      {w.isAdmin && pendingMembers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan/30 bg-cyan-soft/40 p-4 text-xs sm:text-sm">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <CheckCircle className="h-4 w-4 text-primary shrink-0" />
            <span>
              {pendingMembers.length}{" "}
              {pendingMembers.length === 1 ? "member waiting" : "members waiting"} for verification:{" "}
              <strong>{pendingMembers.map((m) => m.name).join(", ")}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingMembers.length === 1 ? (
              <Button
                type="button"
                size="sm"
                disabled={verifyingAll}
                onClick={() => void handleQuickVerify([pendingMembers[0]!.id])}
                className="h-8 gap-1.5 bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <CheckCircle className="h-3.5 w-3.5" />
                Verify {pendingMembers[0]!.name}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={verifyingAll}
                onClick={() => void handleQuickVerify(pendingMembers.map((m) => m.id))}
                className="h-8 gap-1.5 bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Verify all ({pendingMembers.length})
              </Button>
            )}
          </div>
        </div>
      )}

      {!w.isAdmin && w.own?.status === "new" && (
        <div
          role="status"
          className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm"
        >
          <p className="font-semibold">Verification pending</p>
          <p className="mt-1 text-muted-foreground">
            Your mess admin needs to verify your membership. Messaging becomes available after
            approval.
          </p>
        </div>
      )}
      {!w.isAdmin && w.own?.status === "rejected" && (
        <div
          role="status"
          className="rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm"
        >
          <p className="font-semibold">Membership request rejected</p>
          <p className="mt-1 text-muted-foreground">
            Your mess admin did not approve this request. Contact them if you think this is a
            mistake.
          </p>
        </div>
      )}
      {!w.isAdmin && !w.own && hasSavedMemberId && (
        <div
          role="status"
          className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"
        >
          <p className="font-semibold">Membership not found</p>
          <p className="mt-1 text-muted-foreground">
            Your member profile is no longer listed in this mess. Contact your mess admin if this
            was unexpected.
          </p>
        </div>
      )}

      {w.isAdmin && w.members.length <= 1 && (
        <div className="rounded-2xl sm:rounded-3xl border border-primary/30 bg-primary/5 p-4 sm:p-6 shadow-xs min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            <div className="min-w-0">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-primary">
                Get Started
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-foreground mt-0.5 truncate">
                Invite your housemates to join!
              </h2>
              <p className="text-xs text-muted-foreground mt-1 max-w-lg">
                Share this direct invitation link so your flatmates can join instantly without
                creating accounts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!inviteCode) {
                    toast.error(
                      "The current invitation code could not be loaded. Please try again.",
                    );
                    return;
                  }
                  const link = createMessInviteLink({
                    id: w.mess?.id || "",
                    name: w.mess?.name || "",
                    manager: w.mess?.manager || "",
                    code: inviteCode,
                    currency: w.mess?.currency,
                    memberCount: w.members.filter((m) => m.status === "active").length,
                    members: w.members,
                  });
                  await navigator.clipboard.writeText(link);
                  toast.success("Invitation link copied!");
                }}
                className="gap-1.5"
              >
                <Copy className="h-4 w-4" />
                Copy Invite Link
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!inviteCode) {
                    toast.error(
                      "The current invitation code could not be loaded. Please try again.",
                    );
                    return;
                  }
                  const link = createMessInviteLink({
                    id: w.mess?.id || "",
                    name: w.mess?.name || "",
                    manager: w.mess?.manager || "",
                    code: inviteCode,
                    currency: w.mess?.currency,
                    memberCount: w.members.filter((m) => m.status === "active").length,
                    members: w.members,
                  });
                  const msg = encodeURIComponent(
                    `Join our mess "${w.mess?.name}" on Mess Manager:\n${link}`,
                  );
                  window.open(`https://api.whatsapp.com/send?text=${msg}`, "_blank");
                }}
                className="gap-1.5 text-emerald-600 hover:text-emerald-700"
              >
                <Share2 className="h-4 w-4" />
                WhatsApp
              </Button>
              <Button size="sm" onClick={() => nav({ to: "/members" })} className="gap-1.5">
                <Users className="h-4 w-4" />
                Manage Members
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Meal rate"
          value={`৳${w.rate.toFixed(2)}`}
          icon={Calculator}
          tone="primary"
        />
        <StatCard
          label={w.isAdmin ? "Total meals" : "Your meals"}
          value={String(w.isAdmin ? w.summary.total_meals : (w.own?.meals ?? 0))}
          icon={UtensilsCrossed}
          tone="lime"
        />
        <StatCard
          label={w.isAdmin ? "Collected" : "Your payments"}
          value={`৳${(w.isAdmin ? Number(w.summary.deposits) : (w.own?.deposits ?? 0)).toLocaleString("en-IN")}`}
          icon={Wallet}
          tone="mint"
        />
        <StatCard
          label={w.isAdmin ? "Household bills" : "Your shared bills"}
          value={`৳${Math.round(w.isAdmin ? Number(w.summary.household) : (w.own?.shared ?? 0)).toLocaleString("en-IN")}`}
          icon={Home}
          tone="peach"
        />
      </div>

      {/* Notice Board */}
      <NoticeBoard />

      <div className="grid gap-8 lg:grid-cols-[1.5fr_1fr]">
        <SpendingChart />
        <section>
          <h2 className="mb-4 text-lg font-bold">
            {w.isAdmin ? "Latest payments" : "Your balance"}
          </h2>
          {w.isAdmin ? (
            <PaymentList limit={5} />
          ) : (
            <div className="rounded-2xl bg-mint p-6">
              <p className="text-sm">
                {(w.own?.balance ?? 0) < 0 ? "Still to pay" : "Available credit"}
              </p>
              <p className="mt-2 text-3xl font-extrabold">
                <Money value={w.own?.balance ?? 0} />
              </p>
              <Button variant="ghost" className="mt-4" onClick={() => nav({ to: "/accounts" })}>
                View breakdown <ArrowRight />
              </Button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function MembersPage() {
  const w = useWorkspace();
  const invite = useInviteCode();
  const inviteCode =
    invite.data || (w.mess as unknown as { invite_code?: string } | undefined)?.invite_code;
  const [q, setQ] = useState("");
  const qc = useQueryClient();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const save = useSave(
    async (v: { id: string; status: MemberStatus }) =>
      await db.from("mess_members").update({ status: v.status }).eq("id", v.id),
    "Member updated",
  );

  const removeMember = async (id: string, name: string) => {
    try {
      setDeletingId(id);
      const res = await db.from("mess_members").delete().eq("id", id);
      if (res?.error) throw new Error(res.error.message);
      await qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      toast.success(`${name} has been removed from this mess.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove member.");
    } finally {
      setDeletingId(null);
    }
  };

  const activeCount = w.members.filter((m) => m.status === "active").length;
  const pendingMembers = w.members.filter((m) => m.status === "new");
  const newJoinCount = pendingMembers.length;
  const [verifyingAll, setVerifyingAll] = useState(false);

  const verifyAllPending = async () => {
    if (!pendingMembers.length || verifyingAll) return;
    setVerifyingAll(true);
    try {
      for (const m of pendingMembers) {
        const res = await db.from("mess_members").update({ status: "active" }).eq("id", m.id);
        if (res?.error) throw new Error(res.error.message);
      }
      await qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      toast.success(
        pendingMembers.length === 1
          ? `${pendingMembers[0]!.name} verified`
          : `All ${pendingMembers.length} pending members verified`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to verify members.");
    } finally {
      setVerifyingAll(false);
    }
  };

  return (
    <>
      <PageIntro
        title="Housemates"
        subtitle={`${activeCount} active housemates · ${w.mess?.name}`}
        actions={w.isAdmin ? <LiveDialog kind="member" /> : null}
      />
      {w.isAdmin && newJoinCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-cyan/30 bg-cyan-soft/40 px-4 py-3 text-xs sm:text-sm">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <CheckCircle className="h-4 w-4 text-primary shrink-0" />
            <span>
              {newJoinCount} {newJoinCount === 1 ? "member" : "members"} joined via invite link —
              click <strong>Verify</strong> to approve them and enable messaging.
            </span>
          </div>
          {newJoinCount > 1 && (
            <Button
              type="button"
              size="sm"
              disabled={verifyingAll || save.isPending}
              onClick={() => void verifyAllPending()}
              className="h-8 gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Verify all ({newJoinCount})
            </Button>
          )}
        </div>
      )}
      {w.isAdmin && (
        <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" />
                Invite Housemates via Direct Link
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Share this link with your housemates. Anyone who opens it can join your mess
                instantly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!inviteCode) {
                    toast.error(
                      "The current invitation code could not be loaded. Please try again.",
                    );
                    return;
                  }
                  const url = createMessInviteLink({
                    id: w.mess?.id || "",
                    name: w.mess?.name || "",
                    manager: w.mess?.manager || "",
                    code: inviteCode,
                    currency: w.mess?.currency,
                    memberCount: activeCount,
                    members: w.members,
                  });
                  await navigator.clipboard.writeText(url);
                  toast.success("Invitation link copied!");
                }}
                className="gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Invite Link
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!inviteCode) {
                    toast.error(
                      "The current invitation code could not be loaded. Please try again.",
                    );
                    return;
                  }
                  const url = createMessInviteLink({
                    id: w.mess?.id || "",
                    name: w.mess?.name || "",
                    manager: w.mess?.manager || "",
                    code: inviteCode,
                    currency: w.mess?.currency,
                    memberCount: activeCount,
                    members: w.members,
                  });
                  const msg = encodeURIComponent(
                    `Join our mess "${w.mess?.name}" on Mess Manager:\n${url}`,
                  );
                  window.open(`https://api.whatsapp.com/send?text=${msg}`, "_blank");
                }}
                className="gap-1.5 text-emerald-600 hover:text-emerald-700"
              >
                <Share2 className="h-3.5 w-3.5" />
                WhatsApp
              </Button>
            </div>
          </div>
        </div>
      )}
      <Input
        aria-label="Search members"
        placeholder="Search housemates…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mb-5 max-w-md bg-card"
      />
      <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3 min-w-0">
        {w.members
          .filter((m) => m.name.toLowerCase().includes(q.toLowerCase()))
          .map((m) => (
            <article
              key={m.id}
              className="rounded-2xl border bg-card p-4 sm:p-5 shadow-card min-w-0"
            >
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <Avatar name={m.name} tone={m.tone} />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-bold text-sm sm:text-base text-foreground">
                    {m.name}
                  </h2>
                  <p className="truncate text-[11px] sm:text-xs text-muted-foreground">
                    {m.role === "admin" ? "Admin" : "Member"}
                    {m.room && ` · Room ${m.room}`}
                  </p>
                </div>
                <StatusBadge
                  status={
                    m.status === "left"
                      ? "Left"
                      : m.status === "rejected"
                        ? "Rejected"
                        : m.status === "new"
                          ? "Pending"
                          : "Verified"
                  }
                />
              </div>
              <p className="mt-3 sm:mt-4 text-[11px] sm:text-xs text-muted-foreground">
                Joined {m.joined}
                {m.phone ? ` · ${m.phone}` : ""}
              </p>
              {w.isAdmin && m.role !== "admin" && (
                <div className="mt-3 sm:mt-4 flex items-center gap-2 min-w-0">
                  {m.status === "new" && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        disabled={save.isPending || deletingId === m.id}
                        onClick={() => save.mutate({ id: m.id, status: "active" })}
                        className="h-9 sm:h-10 gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 shrink-0"
                      >
                        <CheckCircle className="h-3.5 w-3.5" />
                        Verify
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={save.isPending || deletingId === m.id}
                        onClick={() => save.mutate({ id: m.id, status: "rejected" })}
                        className="h-9 sm:h-10 shrink-0"
                      >
                        Reject
                      </Button>
                    </>
                  )}
                  <select
                    aria-label={`Status for ${m.name}`}
                    value={m.status}
                    disabled={save.isPending || deletingId === m.id}
                    onChange={(e) =>
                      save.mutate({ id: m.id, status: e.target.value as MemberStatus })
                    }
                    className="h-9 sm:h-10 flex-1 rounded-xl border bg-background px-2.5 sm:px-3 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary truncate"
                  >
                    <option value="active">Verified</option>
                    <option value="new">Pending verification</option>
                    <option value="rejected">Rejected</option>
                    <option value="left">Left (Exclude from bills)</option>
                  </select>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={deletingId === m.id}
                        aria-label={`Delete ${m.name}`}
                        className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete Housemate</AlertDialogTitle>
                        <AlertDialogDescription>
                          Are you sure you want to remove <strong>{m.name}</strong> from{" "}
                          {w.mess?.name}? Their recorded meals and payments will also be removed.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => removeMember(m.id, m.name)}
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                          Delete Member
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              )}
            </article>
          ))}
      </div>
    </>
  );
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function MealsPage() {
  const w = useWorkspace();
  const { setMonth } = useMonth();
  const qc = useQueryClient();
  const pendingIds = usePendingEntities();
  const minDate = `${w.month}-01`;

  const defaultDay = today().startsWith(w.month) ? today() : minDate;
  const [day, setDay] = useState(defaultDay);
  const activeDay = day.startsWith(w.month) ? day : defaultDay;
  const [draft, setDraft] = useState<
    Record<string, { breakfast: number; lunch: number; dinner: number }>
  >({});
  const [isQuickSaving, setIsQuickSaving] = useState(false);
  const slots = ["breakfast", "lunch", "dinner"] as const;

  useEffect(() => {
    if (!day.startsWith(w.month)) {
      setDay(defaultDay);
      setDraft({});
    }
  }, [w.month, defaultDay, day]);

  const visible = w.members.filter((m) => m.status === "active");

  const savedRow = (id: string) =>
    w.meals.find(
      (m: { member_id: string; date: string }) => m.member_id === id && m.date === activeDay,
    ) ?? {
      breakfast: 0,
      lunch: 0,
      dinner: 0,
    };

  const row = (id: string) => draft[id] ?? savedRow(id);

  const dayTotals = visible.reduce(
    (acc, m) => {
      const r = row(m.id);
      acc.breakfast += Number(r.breakfast) || 0;
      acc.lunch += Number(r.lunch) || 0;
      acc.dinner += Number(r.dinner) || 0;
      return acc;
    },
    { breakfast: 0, lunch: 0, dinner: 0 },
  );
  const dayTotalMeals = dayTotals.breakfast + dayTotals.lunch + dayTotals.dinner;

  const hasUnsavedDraft = Object.keys(draft).some((id) => {
    const d = draft[id];
    if (!d) return false;
    const s = savedRow(id);
    return d.breakfast !== s.breakfast || d.lunch !== s.lunch || d.dinner !== s.dinner;
  });

  const navigateDay = (nextDay: string) => {
    if (!nextDay) return;
    const nextMonth = nextDay.slice(0, 7);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDay) && nextMonth !== w.month) {
      setMonth(nextMonth);
    }
    setDay(nextDay);
    setDraft({});
  };

  const save = useSave(async () => {
    if (!visible.length) return { error: null };
    const payload = visible.map((m) => {
      const r = row(m.id);
      return {
        member_id: m.id,
        date: activeDay,
        breakfast: Math.max(0, Math.min(10, Number(r.breakfast) || 0)),
        lunch: Math.max(0, Math.min(10, Number(r.lunch) || 0)),
        dinner: Math.max(0, Math.min(10, Number(r.dinner) || 0)),
      };
    });
    const res = await db.from("mess_meals").upsert(payload, { onConflict: "member_id,date" });
    if (!res?.error) {
      setDraft({});
    }
    return res;
  }, "Meals saved");

  const applyQuickMeals = async (
    buildMemberMeals: (mId: string) => { breakfast: number; lunch: number; dinner: number },
    successMessage: string,
  ) => {
    if (!visible.length || isQuickSaving || save.isPending) return;
    const nextDraft: Record<string, { breakfast: number; lunch: number; dinner: number }> = {};
    const payload = visible.map((m) => {
      const next = buildMemberMeals(m.id);
      nextDraft[m.id] = next;
      return {
        member_id: m.id,
        date: activeDay,
        breakfast: Math.max(0, Math.min(10, Number(next.breakfast) || 0)),
        lunch: Math.max(0, Math.min(10, Number(next.lunch) || 0)),
        dinner: Math.max(0, Math.min(10, Number(next.dinner) || 0)),
      };
    });
    setDraft(nextDraft);
    setIsQuickSaving(true);
    try {
      const res = await db.from("mess_meals").upsert(payload, { onConflict: "member_id,date" });
      if (res?.error) throw new Error(res.error.message);
      setDraft({});
      toast.success(successMessage);
      await qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save quick meals.");
    } finally {
      setIsQuickSaving(false);
    }
  };

  const handleSlotForAll = (slot: "breakfast" | "lunch" | "dinner") => {
    const label = slot.charAt(0).toUpperCase() + slot.slice(1);
    void applyQuickMeals(
      (id) => ({ ...row(id), [slot]: 1 }),
      `${label} counted as 1 for all ${visible.length} active members`,
    );
  };

  const handleFullDayForAll = () => {
    void applyQuickMeals(
      () => ({ breakfast: 1, lunch: 1, dinner: 1 }),
      `Breakfast, lunch, and dinner set to 1 for all ${visible.length} active members`,
    );
  };

  const handleCopyYesterday = () => {
    const yesterday = shiftIsoDate(activeDay, -1);
    const yesterdayRecords = w.meals.filter((m) => m.date === yesterday);
    if (yesterdayRecords.length === 0) {
      toast.error(`No saved meals found for ${yesterday} in this month.`);
      return;
    }
    void applyQuickMeals((id) => {
      const prev = yesterdayRecords.find((m) => m.member_id === id);
      return {
        breakfast: Number(prev?.breakfast ?? 0),
        lunch: Number(prev?.lunch ?? 0),
        dinner: Number(prev?.dinner ?? 0),
      };
    }, `Copied meals from ${yesterday}`);
  };

  const handleResetDay = () => {
    void applyQuickMeals(
      () => ({ breakfast: 0, lunch: 0, dinner: 0 }),
      `Reset all meals to 0 for ${activeDay}`,
    );
  };

  return (
    <div className="space-y-6">
      <PageIntro title={w.isAdmin ? "Daily meals" : "My meals"} subtitle={monthLabel(w.month)} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Previous day"
            title="Previous day"
            onClick={() => navigateDay(shiftIsoDate(activeDay, -1))}
            className="h-10 w-10 bg-card"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input
            aria-label="Meal date"
            type="date"
            value={activeDay}
            onChange={(e) => navigateDay(e.target.value)}
            className="w-40 sm:w-44 bg-card"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Next day"
            title="Next day"
            onClick={() => navigateDay(shiftIsoDate(activeDay, 1))}
            className="h-10 w-10 bg-card"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-xl border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground">
            Day total: <strong className="text-foreground">{dayTotalMeals}</strong>{" "}
            <span className="hidden sm:inline">
              (B: {dayTotals.breakfast} · L: {dayTotals.lunch} · D: {dayTotals.dinner})
            </span>
          </span>
          {w.isAdmin && hasUnsavedDraft && (
            <span className="rounded-xl bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
              Unsaved edits
            </span>
          )}
          {w.isAdmin && (
            <Button
              disabled={save.isPending || isQuickSaving || !visible.length}
              onClick={() => save.mutate(undefined)}
            >
              <Save />
              Save meals
            </Button>
          )}
        </div>
      </div>

      {w.isAdmin && visible.length > 0 && (
        <div className="rounded-2xl border bg-card p-3 sm:p-4 space-y-2.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Quick meal additions ({visible.length} active members)
            </span>
            <span className="text-[11px] text-muted-foreground">
              1 click sets 1 meal per member & saves · Tap any count to toggle 0/1
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isQuickSaving || save.isPending}
              onClick={() => handleSlotForAll("breakfast")}
              className="h-8 gap-1.5 text-xs font-semibold bg-background hover:border-primary hover:bg-primary-soft/50"
            >
              <UtensilsCrossed className="h-3.5 w-3.5 text-primary" />
              Breakfast for all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isQuickSaving || save.isPending}
              onClick={() => handleSlotForAll("lunch")}
              className="h-8 gap-1.5 text-xs font-semibold bg-background hover:border-primary hover:bg-primary-soft/50"
            >
              <UtensilsCrossed className="h-3.5 w-3.5 text-primary" />
              Lunch for all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isQuickSaving || save.isPending}
              onClick={() => handleSlotForAll("dinner")}
              className="h-8 gap-1.5 text-xs font-semibold bg-background hover:border-primary hover:bg-primary-soft/50"
            >
              <UtensilsCrossed className="h-3.5 w-3.5 text-primary" />
              Dinner for all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isQuickSaving || save.isPending}
              onClick={handleFullDayForAll}
              className="h-8 gap-1.5 text-xs font-semibold bg-background hover:border-primary hover:bg-primary-soft/50"
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              All 3 for all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isQuickSaving || save.isPending}
              onClick={handleCopyYesterday}
              className="h-8 gap-1.5 text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy yesterday
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isQuickSaving || save.isPending || dayTotalMeals === 0}
              onClick={handleResetDay}
              className="h-8 gap-1.5 text-xs font-semibold text-muted-foreground hover:text-destructive"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset day
            </Button>
          </div>
        </div>
      )}

      {!w.isAdmin && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <UtensilsCrossed className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-foreground truncate">
                Need to turn off a meal?
              </p>
              <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                Eating out today or going home? Notify your manager with 1 tap.
              </p>
            </div>
          </div>
          <MessageAdminDialog
            trigger={
              <Button
                size="sm"
                className="gap-1.5 sm:gap-2 font-bold shadow-xs text-xs h-8 sm:h-9 shrink-0"
              >
                <MessageSquare className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                Notify Admin (Meal OFF)
              </Button>
            }
            defaultPreset="dinner_off"
          />
        </div>
      )}

      {visible.map((m) => (
        <article
          key={m.id}
          className="flex flex-col gap-3 border-b py-3.5 sm:flex-row sm:items-center sm:justify-between min-w-0"
        >
          <div className="flex flex-1 items-center gap-2.5 sm:gap-3 min-w-0">
            <Avatar name={m.name} />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="font-semibold text-xs sm:text-sm truncate">{m.name}</span>
              {w.meals.some(
                (meal) =>
                  meal.member_id === m.id &&
                  meal.date === activeDay &&
                  (pendingIds.has(meal.id) || meal.id.startsWith("ml_offline_")),
              ) && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                  Pending sync
                </span>
              )}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2 min-w-0 w-full sm:w-auto">
            {slots.map((k) => (
              <div
                key={k}
                className="rounded-xl bg-card p-1.5 sm:p-2 text-center min-w-[70px] sm:min-w-[85px]"
              >
                <p className="mb-1 sm:mb-2 text-[10px] sm:text-[11px] capitalize text-muted-foreground">
                  {k}
                </p>
                <div className="flex items-center justify-center gap-1">
                  {w.isAdmin && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 sm:h-7 sm:w-7 p-0"
                      aria-label={`Less ${k} for ${m.name}`}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          [m.id]: { ...row(m.id), [k]: Math.max(0, row(m.id)[k] - 0.5) },
                        })
                      }
                    >
                      <Minus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                    </Button>
                  )}
                  {w.isAdmin ? (
                    <button
                      type="button"
                      aria-label={`Toggle ${k} for ${m.name}`}
                      title="Click to toggle 0 / 1"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          [m.id]: { ...row(m.id), [k]: row(m.id)[k] > 0 ? 0 : 1 },
                        })
                      }
                      className="w-6 sm:w-8 rounded-md py-0.5 text-center text-xs sm:text-sm font-bold transition hover:bg-primary-soft/60"
                    >
                      {row(m.id)[k]}
                    </button>
                  ) : (
                    <span className="w-6 sm:w-8 text-center text-xs sm:text-sm font-bold">
                      {row(m.id)[k]}
                    </span>
                  )}
                  {w.isAdmin && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 sm:h-7 sm:w-7 p-0"
                      aria-label={`More ${k} for ${m.name}`}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          [m.id]: { ...row(m.id), [k]: Math.min(10, row(m.id)[k] + 0.5) },
                        })
                      }
                    >
                      <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </article>
      ))}

      {!visible.length && (
        <EmptyState
          icon={Users}
          title="No active members"
          text="Your housemates will appear here."
        />
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold">Monthly meal totals</h2>
        {w.ledger
          .filter((row) => w.isAdmin || belongsToCurrentUserLedger(row, w))
          .map((m) => (
            <div key={m.id} className="mb-4">
              <div className="mb-2 flex justify-between text-sm">
                <span>{m.name}</span>
                <b>{m.meals} meals</b>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{
                    width: `${(m.meals / Math.max(1, ...w.ledger.map((l: { meals: number }) => l.meals))) * 100}%`,
                  }}
                />
              </div>
            </div>
          ))}
      </section>
    </div>
  );
}

function PaymentList({
  limit,
  memberId,
}: {
  limit?: number | undefined;
  memberId?: string | undefined;
}) {
  const w = useWorkspace();
  const pendingIds = usePendingEntities();
  const save = useSave(
    async (id: string) => await db.from("payments").delete().eq("id", id),
    "Payment removed",
  );

  const items = memberId ? w.payments.filter((p) => p.member_id === memberId) : w.payments;

  return items.length ? (
    <ul className="divide-y">
      {items
        .slice(0, limit)
        .map(
          (p: {
            id: string;
            member_id: string;
            date: string;
            method: string;
            reference?: string;
            amount: number | string;
          }) => (
            <li key={p.id} className="flex items-center gap-3 py-4">
              <Avatar
                name={w.members.find((m: { id: string }) => m.id === p.member_id)?.name ?? "Member"}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">
                  {w.members.find((m: { id: string }) => m.id === p.member_id)?.name}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    {p.date} · {p.method} {p.reference ? `· ${p.reference}` : ""}
                  </span>
                  {pendingIds.has(p.id) && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      Pending sync
                    </span>
                  )}
                </div>
              </div>
              <b className="text-success">
                <Money value={Number(p.amount)} />
              </b>
              {w.isAdmin && (
                <ConfirmDeleteDialog
                  title="Remove Payment Record?"
                  description="This will permanently delete this payment deposit. Member balances will recalculate automatically."
                  triggerLabel="Delete payment"
                  disabled={save.isPending}
                  onConfirm={() => save.mutate(p.id)}
                />
              )}
            </li>
          ),
        )}
    </ul>
  ) : (
    <ChartEmpty
      text={memberId ? "No payments recorded for you this month" : "No payments this month"}
      h="h-40"
    />
  );
}

export function PaymentsPage() {
  const w = useWorkspace();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const filterMemberId = !w.isAdmin && w.own && scope === "mine" ? w.own.id : undefined;

  return (
    <div className="space-y-4">
      <PageIntro
        title={w.isAdmin ? "Payments" : "My payments"}
        subtitle={monthLabel(w.month)}
        actions={
          w.isAdmin ? (
            <LiveDialog kind="payment" />
          ) : w.own ? (
            <div className="flex gap-1">
              <Button
                size="sm"
                variant={scope === "mine" ? "default" : "outline"}
                onClick={() => setScope("mine")}
              >
                My payments
              </Button>
              <Button
                size="sm"
                variant={scope === "all" ? "default" : "outline"}
                onClick={() => setScope("all")}
              >
                All payments
              </Button>
            </div>
          ) : null
        }
      />
      <PaymentList memberId={filterMemberId} />
    </div>
  );
}

export function ExpensesPage() {
  const w = useWorkspace();
  const qc = useQueryClient();
  const pendingIds = usePendingEntities();
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [repeatingId, setRepeatingId] = useState<string | null>(null);
  const save = useSave(
    async (id: string) => await db.from("mess_expenses").delete().eq("id", id),
    "Expense removed",
  );

  const list = w.expenses.filter(
    (e: { type: string; category: string; description?: string }) =>
      (type === "all" || e.type === type) &&
      (e.category + (e.description || "")).toLowerCase().includes(q.toLowerCase()),
  );
  const filteredTotal = list.reduce(
    (sum: number, e: { amount: number | string }) => sum + Number(e.amount || 0),
    0,
  );

  const handleRepeatExpense = async (e: {
    id: string;
    type: string;
    category: string;
    description?: string;
    amount: number | string;
    method: string;
  }) => {
    if (repeatingId) return;
    setRepeatingId(e.id);
    try {
      const targetDate = today().startsWith(w.month) ? today() : `${w.month}-01`;
      const res = await db.from("mess_expenses").insert({
        date: targetDate,
        type: e.type === "household" ? "household" : "meal",
        category: e.category,
        description: e.description || "",
        amount: Number(e.amount),
        method: e.method || "Cash",
      });
      if (res?.error) throw new Error(res.error.message);
      await qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      toast.success(
        `Repeated ${e.description || e.category} (৳${Number(e.amount).toLocaleString("en-IN")})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not repeat expense.");
    } finally {
      setRepeatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title="Expenses"
        subtitle="Food and household bills, kept separate."
        actions={w.isAdmin ? <LiveDialog kind="expense" /> : null}
      />
      <div className="grid grid-cols-2 gap-3">
        <StatCard
          label="Food / Bazar"
          value={`৳${Number(w.summary.food).toLocaleString("en-IN")}`}
          icon={ShoppingBasket}
          tone="mint"
        />
        <StatCard
          label="Household bills"
          value={`৳${Number(w.summary.household).toLocaleString("en-IN")}`}
          icon={Home}
          tone="peach"
        />
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex gap-1">
          {["all", "meal", "household"].map((t) => (
            <Button
              key={t}
              variant={type === t ? "default" : "outline"}
              onClick={() => setType(t)}
              className="capitalize"
            >
              {t === "meal" ? "Food" : t}
            </Button>
          ))}
        </div>
        <Input
          aria-label="Search expenses"
          placeholder="Search expenses…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="bg-card flex-1"
        />
        <span className="shrink-0 rounded-xl border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground">
          Showing {list.length}:{" "}
          <strong className="text-foreground">৳{filteredTotal.toLocaleString("en-IN")}</strong>
        </span>
      </div>

      {list.length ? (
        <ul className="divide-y">
          {list.map(
            (e: {
              id: string;
              type: string;
              category: string;
              description?: string;
              date: string;
              method: string;
              amount: number | string;
            }) => (
              <li key={e.id} className="flex items-center gap-3 py-4">
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
                    e.type === "meal"
                      ? "bg-mint text-mint-foreground"
                      : "bg-peach text-peach-foreground"
                  }`}
                >
                  {e.type === "meal" ? (
                    <ShoppingBasket className="h-5 w-5" />
                  ) : (
                    <Home className="h-5 w-5" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="break-words font-semibold">{e.description || e.category}</h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      {e.category} · {e.date} · {e.method}
                    </span>
                    {pendingIds.has(e.id) && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        Pending sync
                      </span>
                    )}
                  </div>
                </div>
                <b className="shrink-0">
                  <Money value={Number(e.amount)} />
                </b>
                {w.isAdmin && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Repeat ${e.description || e.category}`}
                      title="Repeat expense for today"
                      disabled={repeatingId === e.id}
                      onClick={() => void handleRepeatExpense(e)}
                    >
                      <Copy className="h-4 w-4 text-muted-foreground hover:text-foreground" />
                    </Button>
                    <EditExpenseDialog expense={e} />
                    <ConfirmDeleteDialog
                      title="Remove Expense Record?"
                      description="This will permanently delete this expense. The meal rate or household bill share will recalculate immediately."
                      triggerLabel="Delete expense"
                      disabled={save.isPending}
                      onConfirm={() => save.mutate(e.id)}
                    />
                  </div>
                )}
              </li>
            ),
          )}
        </ul>
      ) : (
        <EmptyState
          icon={ShoppingBasket}
          title="No expenses found"
          text="No matching records for this month."
        />
      )}
    </div>
  );
}

export function AccountsPage() {
  const w = useWorkspace();
  const rows = w.isAdmin ? w.ledger : w.ledger.filter((row) => belongsToCurrentUserLedger(row, w));

  const handleCopySummary = async () => {
    const lines = [
      `${w.mess?.name ?? "Mess"} — ${monthLabel(w.month)}`,
      `Meal rate: ৳${w.rate.toFixed(2)} (${w.summary.total_meals} meals) · Household share: ৳${w.shared.toFixed(2)}`,
      "",
      ...rows.map((m) => {
        const status =
          m.balance < -0.01
            ? `Due ৳${Math.abs(m.balance).toFixed(0)}`
            : m.balance > 0.01
              ? `Credit ৳${m.balance.toFixed(0)}`
              : "Settled";
        return `${m.name}: ${m.meals} meals · Total ৳${m.due.toFixed(0)} · Paid ৳${m.deposits.toFixed(0)} · ${status}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("Monthly summary copied");
    } catch {
      toast.error("Could not copy summary to clipboard.");
    }
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title={w.isAdmin ? "Monthly accounts" : "My account"}
        subtitle={monthLabel(w.month)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopySummary()}
              className="gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy summary
            </Button>
            <ExportDialog rows={rows} month={w.month} label="Statement" />
          </div>
        }
      />

      <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 min-w-0">
        <div className="rounded-2xl bg-primary-soft p-4 sm:p-5 min-w-0">
          <h2 className="text-xs sm:text-sm font-bold text-foreground">Meal rate</h2>
          <p className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight truncate">
            ৳{w.rate.toFixed(2)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-muted-foreground truncate">
            ৳{Number(w.summary.food).toLocaleString("en-IN")} food ÷ {w.summary.total_meals} meals
          </p>
        </div>
        <div className="rounded-2xl bg-peach p-4 sm:p-5 min-w-0">
          <h2 className="text-xs sm:text-sm font-bold text-foreground">Household share</h2>
          <p className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight truncate">
            ৳{w.shared.toFixed(2)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-peach-foreground truncate">
            ৳{Number(w.summary.household).toLocaleString("en-IN")} ÷ {w.summary.active_members}{" "}
            active members · separate from meal rate
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2 min-w-0">
        {rows.map((m) => {
          const dueRounded = m.balance < -0.01 ? Math.round(Math.abs(m.balance) * 100) / 100 : 0;
          return (
            <article key={m.id} className="rounded-2xl border bg-card p-4 sm:p-5 min-w-0 shadow-xs">
              <div className="flex items-center justify-between gap-2.5 min-w-0">
                <div className="flex min-w-0 items-center gap-2.5 flex-1">
                  <Avatar name={m.name} size="sm" />
                  <h2 className="truncate font-bold text-sm sm:text-base text-foreground">
                    {m.name}
                  </h2>
                </div>
                <Money
                  value={m.balance}
                  signed
                  className="shrink-0 text-sm sm:text-base font-bold"
                />
              </div>
              <dl className="mt-4 space-y-2.5 sm:mt-5 sm:space-y-3">
                {[
                  ["Meals", String(m.meals)],
                  ["Meal cost", `৳${m.mealCost.toFixed(2)}`],
                  ["Shared bills", `৳${m.shared.toFixed(2)}`],
                  ["Total charges", `৳${m.due.toFixed(2)}`],
                  ["Paid", `৳${m.deposits.toFixed(2)}`],
                ].map(([k, v], i, arr) => (
                  <div
                    key={k}
                    className={`flex justify-between text-xs sm:text-sm ${
                      i < arr.length - 1
                        ? "border-b pb-1.5 sm:pb-2"
                        : "pt-1 font-semibold text-foreground"
                    }`}
                  >
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {w.isAdmin && dueRounded > 0 && (
                <div className="mt-4 border-t pt-3 flex justify-end">
                  <LiveDialog
                    kind="payment"
                    defaultMemberId={m.id}
                    defaultAmount={dueRounded}
                    trigger={
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 text-xs font-semibold"
                      >
                        <Wallet className="h-3.5 w-3.5 text-primary" />
                        Collect ৳{dueRounded.toLocaleString("en-IN")}
                      </Button>
                    }
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function ReportsPage() {
  const w = useWorkspace();
  const categories: [string, number][] = (
    Object.entries(
      (w.expenses || []).reduce(
        (a: Record<string, number>, e: { category: string; amount: number | string }) => ({
          ...a,
          [e.category]: (a[e.category] ?? 0) + Number(e.amount),
        }),
        {} as Record<string, number>,
      ),
    ) as [string, number][]
  ).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-8">
      <PageIntro
        title="Reports"
        subtitle={monthLabel(w.month)}
        actions={
          <ExportDialog
            rows={
              w.isAdmin ? w.ledger : w.ledger.filter((row) => belongsToCurrentUserLedger(row, w))
            }
            month={w.month}
            label="Export"
          />
        }
      />
      <SpendingChart />
      <section>
        <h2 className="mb-5 text-lg font-bold">Spending by category</h2>
        {categories.map(([name, value]) => (
          <div key={name} className="mb-5">
            <div className="mb-2 flex justify-between text-sm">
              <span>{name}</span>
              <b>
                <Money value={value} />
              </b>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{
                  width: `${(value / Math.max(1, ...categories.map((c) => c[1]))) * 100}%`,
                }}
              />
            </div>
          </div>
        ))}
        {!categories.length && <ChartEmpty />}
      </section>
    </div>
  );
}

export function SettingsPage() {
  const w = useWorkspace();
  const invite = useInviteCode();

  const [name, setName] = useState(w.mess?.name ?? "");
  const [manager, setManager] = useState(w.mess?.manager ?? "");
  const [address, setAddress] = useState(w.mess?.address ?? "");
  const [mealCategories, setMealCategories] = useState((w.mess?.meal_categories ?? []).join(", "));
  const [householdCategories, setHouseholdCategories] = useState(
    (w.mess?.household_categories ?? []).join(", "),
  );
  const [showInvite, setShowInvite] = useState(w.mess?.show_invite_to_members ?? false);

  const serverMealCategories = (w.mess?.meal_categories ?? []).join(", ");
  const serverHouseholdCategories = (w.mess?.household_categories ?? []).join(", ");

  useEffect(() => {
    setName(w.mess?.name ?? "");
    setManager(w.mess?.manager ?? "");
    setAddress(w.mess?.address ?? "");
    setMealCategories(serverMealCategories);
    setHouseholdCategories(serverHouseholdCategories);
    setShowInvite(w.mess?.show_invite_to_members ?? false);
  }, [
    w.mess?.id,
    w.mess?.name,
    w.mess?.manager,
    w.mess?.address,
    w.mess?.show_invite_to_members,
    serverMealCategories,
    serverHouseholdCategories,
  ]);

  const rawMessInviteCode = (w.mess as unknown as { invite_code?: string } | undefined)
    ?.invite_code;
  const effectiveInviteCode = w.isAdmin
    ? invite.data || rawMessInviteCode || null
    : w.mess?.show_invite_to_members === false
      ? null
      : rawMessInviteCode || invite.data || null;

  const save = useSave(async () => {
    const cleanName = name.trim();
    const cleanManager = manager.trim();
    const cleanAddress = address.trim();

    if (cleanName.length < 2 || cleanName.length > 80)
      throw new Error("Mess name must be between 2 and 80 characters.");
    if (cleanManager.length < 1 || cleanManager.length > 80)
      throw new Error("Manager name must be between 1 and 80 characters.");

    const meal_categories = mealCategories
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const household_categories = householdCategories
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (meal_categories.length === 0)
      throw new Error("At least one food/meal category is required.");
    if (household_categories.length === 0)
      throw new Error("At least one household category is required.");
    const messId = w.mess?.id || getAdminSession()?.messId;
    if (!messId) throw new Error("Mess record not found.");

    return await db
      .from("messes")
      .update({
        name: cleanName,
        manager: cleanManager,
        address: cleanAddress.slice(0, 200),
        show_invite_to_members: showInvite,
        meal_categories,
        household_categories,
      })
      .eq("id", messId);
  }, "Settings saved");

  const rotate = useSave(async () => await db.rpc("regenerate_invite_code"), "Invitation updated");

  return (
    <div className="space-y-7">
      <PageIntro
        title={w.isAdmin ? "Settings" : "Mess information"}
        subtitle={w.mess?.name ?? ""}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
        className="space-y-6"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <Label htmlFor="name">Mess name</Label>
            <Input
              id="name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              readOnly={!w.isAdmin}
              required
              minLength={2}
              maxLength={80}
              className="mt-2 h-12 bg-card"
            />
          </div>
          <div>
            <Label htmlFor="manager">Manager</Label>
            <Input
              id="manager"
              name="manager"
              value={manager}
              onChange={(e) => setManager(e.target.value)}
              readOnly={!w.isAdmin}
              required
              minLength={1}
              maxLength={80}
              className="mt-2 h-12 bg-card"
            />
          </div>
          <div>
            <Label htmlFor="address">Address</Label>
            <Input
              id="address"
              name="address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              readOnly={!w.isAdmin}
              maxLength={200}
              className="mt-2 h-12 bg-card"
            />
          </div>
        </div>

        <section className="border-t pt-6">
          <h2 className="mb-4 text-lg font-bold">Categories (comma-separated)</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label htmlFor="meal_categories">Food categories</Label>
              <Input
                id="meal_categories"
                name="meal_categories"
                value={mealCategories}
                onChange={(e) => setMealCategories(e.target.value)}
                readOnly={!w.isAdmin}
                required
                className="mt-2 bg-card"
              />
            </div>
            <div>
              <Label htmlFor="household_categories">Household categories</Label>
              <Input
                id="household_categories"
                name="household_categories"
                value={householdCategories}
                onChange={(e) => setHouseholdCategories(e.target.value)}
                readOnly={!w.isAdmin}
                required
                className="mt-2 bg-card"
              />
            </div>
          </div>
        </section>

        {w.isAdmin && (
          <>
            <label className="flex items-center justify-between gap-4 border-t pt-6">
              <span className="text-sm font-semibold">Let members see the invitation code</span>
              <Switch name="invite" checked={showInvite} onCheckedChange={setShowInvite} />
            </label>
            <Button disabled={save.isPending}>
              <Save />
              Save changes
            </Button>
          </>
        )}
      </form>

      {effectiveInviteCode && (
        <section className="border-t pt-6">
          <h2 className="text-lg font-bold">Invitation link & code</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Share this link with housemates so they can join your mess instantly without needing an
            account.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-3xl font-extrabold tracking-[0.15em]">{effectiveInviteCode}</span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Copy invitation code"
              title="Copy code"
              onClick={async () => {
                await navigator.clipboard.writeText(effectiveInviteCode);
                toast.success("Code copied");
              }}
            >
              <Copy />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const link = createMessInviteLink({
                  id: w.mess?.id || "",
                  name: w.mess?.name || "",
                  manager: w.mess?.manager || "",
                  code: effectiveInviteCode,
                  currency: w.mess?.currency,
                  memberCount: w.members.filter((m) => m.status === "active").length,
                  members: w.members,
                });
                await navigator.clipboard.writeText(link);
                toast.success("Direct invitation link copied!");
              }}
              className="gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Invite Link
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const link = createMessInviteLink({
                  id: w.mess?.id || "",
                  name: w.mess?.name || "",
                  manager: w.mess?.manager || "",
                  code: effectiveInviteCode,
                  currency: w.mess?.currency,
                  memberCount: w.members.filter((m) => m.status === "active").length,
                  members: w.members,
                });
                const msg = encodeURIComponent(
                  `Join our mess "${w.mess?.name}" on Mess Manager:\n${link}`,
                );
                window.open(`https://api.whatsapp.com/send?text=${msg}`, "_blank");
              }}
              className="gap-1.5 text-emerald-600 hover:text-emerald-700"
            >
              <Share2 className="h-3.5 w-3.5" />
              WhatsApp
            </Button>
            {w.isAdmin && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={rotate.isPending}>
                    <RefreshCw />
                    New code
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Generate New Invitation Code?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The previous invitation code will immediately stop working. Existing members
                      will not be affected, but anyone trying to join with the old code will be
                      rejected.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => rotate.mutate(undefined)}>
                      Generate
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </section>
      )}

      <OfflineAndPwaSettings />
    </div>
  );
}

function OfflineAndPwaSettings() {
  const pwa = usePwa();
  const online = useOnlineStatus();

  return (
    <section className="border-t pt-6 space-y-5">
      <div>
        <h2 className="text-lg font-bold flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-primary" />
          Offline App & Sync Status
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Mess Manager works offline using IndexedDB local storage and can be installed as a
          standalone app on your devices.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* PWA Installation Card */}
        <div className="rounded-2xl border bg-card p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold flex items-center gap-2">
              <Download className="h-4 w-4 text-primary" />
              App Installation
            </span>
            {pwa.isStandalone ? (
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                Installed (Standalone)
              </span>
            ) : (
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
                Web Browser
              </span>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            {pwa.isStandalone
              ? "Mess Manager is running in standalone native app mode without browser toolbars."
              : "Install Mess Manager for fast offline access, native icon on your home screen or desktop, and smoother ledger navigation."}
          </p>

          {!pwa.isStandalone && (
            <div className="space-y-3 pt-1">
              {pwa.isInstallable ? (
                <Button onClick={() => pwa.promptInstall()} className="w-full gap-2 font-bold">
                  <Download className="h-4 w-4" />
                  Install Mess Manager
                </Button>
              ) : (
                <div className="rounded-xl bg-secondary/50 p-3 text-xs text-muted-foreground space-y-1.5">
                  <p className="font-semibold text-foreground">How to install on your device:</p>
                  <p>
                    • <b>Android / Chrome:</b> Tap menu (⋮) → &quot;Install app&quot; or &quot;Add
                    to Home screen&quot;.
                  </p>
                  <p>
                    • <b>Windows / Edge:</b> Click the app icon (⊕) in address bar or menu → Apps →
                    Install.
                  </p>
                  <p>
                    • <b>iPhone / Safari:</b> Tap Share (⎋) → &quot;Add to Home Screen&quot;.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Offline & Data Sync Card */}
        <div className="rounded-2xl border bg-card p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-primary" />
              Offline Storage & Sync
            </span>
            {online.isOnline ? (
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                <Wifi className="h-3 w-3" /> Online
              </span>
            ) : (
              <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                <WifiOff className="h-3 w-3" /> Offline Mode
              </span>
            )}
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-border/50">
              <span className="text-muted-foreground">Pending synchronization</span>
              <span className="font-bold">
                {online.pendingCount > 0 ? `${online.pendingCount} record(s) queued` : "Up to date"}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-border/50">
              <span className="text-muted-foreground">Offline database</span>
              <span className="font-semibold text-foreground">IndexedDB (Active)</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-muted-foreground">Last synchronized</span>
              <span className="font-medium text-muted-foreground">
                {online.lastSync
                  ? new Date(online.lastSync).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })
                  : "Recently"}
              </span>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => online.syncNow()}
            disabled={online.isSyncing || !online.isOnline}
            className="w-full gap-2 text-xs font-semibold"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", online.isSyncing && "animate-spin")} />
            {online.isSyncing ? "Synchronizing Data..." : "Force Sync Now"}
          </Button>
        </div>
      </div>
    </section>
  );
}
