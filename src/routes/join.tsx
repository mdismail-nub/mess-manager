import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Home,
  User,
  Users,
  Copy,
  Check,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  Share2,
  CheckCircle2,
  Phone,
  DoorOpen,
  Plus,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pageMeta } from "@/lib/meta";
import {
  getInviteCodeFromSearch,
  createMessInviteLink,
  lookupMessInvitation,
  type InvitePayload,
} from "@/lib/invite";
import { apiClient } from "@/lib/api-client";
import { getAdminSession } from "@/lib/mess-store";
import {
  db,
  getMemberSession,
  setMemberSession,
  broadcastWorkspaceSync,
  type Member,
} from "@/lib/data";
import { APP_LOGO } from "@/lib/logo";

export const Route = createFileRoute("/join")({
  ssr: false,
  head: () =>
    pageMeta(
      "Join Mess",
      "Join your mess table ledger using your invitation link or 6-digit code.",
    ),
  component: JoinMessPage,
  errorComponent: ({ error }) => (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Unable to load invitation
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {error instanceof Error ? error.message : "Please check your invitation code or link."}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  ),
});

function JoinMessPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);

  const [inviteData, setInviteData] = useState<InvitePayload | null>(null);
  const [manualInput, setManualInput] = useState("");

  const [membersList, setMembersList] = useState<Member[]>([]);

  // Join form state
  const [selectedMemberId, setSelectedMemberId] = useState<string>("new");
  const [memberName, setMemberName] = useState("");
  const [room, setRoom] = useState("");
  const [phone, setPhone] = useState("");

  // Admin state if admin visits their own link
  const adminSession = useMemo(() => getAdminSession(), []);

  // Compute active members
  const activeMembers = useMemo(() => {
    return membersList.filter((m) => m.status !== "left" && m.status !== "rejected");
  }, [membersList]);

  const displayCount = useMemo(() => {
    if (activeMembers.length > 0) return activeMembers.length;
    if (typeof inviteData?.memberCount === "number" && inviteData.memberCount > 0) {
      return inviteData.memberCount;
    }
    return 0;
  }, [activeMembers.length, inviteData?.memberCount]);

  const lookupInvite = useCallback(async (code: string): Promise<InvitePayload> => {
    const res = await lookupMessInvitation(code);
    return {
      id: res.id,
      name: res.name,
      manager: res.manager,
      code: res.code,
      currency: res.currency,
      memberCount: res.memberCount,
      members: res.members,
      timestamp: Date.now(),
    };
  }, []);

  const handleLookupCode = useCallback(
    async (code: string) => {
      setLookupBusy(true);
      try {
        const resolved = await lookupInvite(code);
        setInviteData(resolved);
        const members = (resolved.members ?? []) as Member[];
        setMembersList(members);
        const existing = getMemberSession();
        const matchedExisting =
          existing?.messId === resolved.id && existing.memberId
            ? members.find(
                (m) =>
                  m.id === existing.memberId &&
                  m.role !== "admin" &&
                  m.status !== "left" &&
                  m.status !== "rejected",
              )
            : undefined;
        if (matchedExisting) {
          setSelectedMemberId(matchedExisting.id);
          setMemberName(matchedExisting.name);
        } else {
          setSelectedMemberId("new");
        }
        toast.success(`Mess found: ${resolved.name}`);
      } catch (err) {
        setInviteData(null);
        setMembersList([]);
        toast.error(err instanceof Error ? err.message : "Failed to validate invitation.");
      } finally {
        setLookupBusy(false);
      }
    },
    [lookupInvite],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const rawCode = params.get("code");
    const code = getInviteCodeFromSearch(window.location.search);
    if (rawCode !== null || code) {
      const inviteCode = code || rawCode || "";
      setManualInput(inviteCode);
      void handleLookupCode(inviteCode);
    }
  }, [handleLookupCode]);

  // Short invite link for sharing — just /join?code=XXXXXX
  const shareableUrl = useMemo(() => {
    if (!inviteData?.code) return "";
    return createMessInviteLink({ code: inviteData.code });
  }, [inviteData?.code]);

  // Copy functions
  const copyInviteLink = async () => {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopiedLink(true);
      toast.success(
        "Invitation link copied! Share it with your housemates via WhatsApp, Messenger, or SMS.",
      );
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      toast.error("Could not copy link to clipboard.");
    }
  };

  const copyCode = async () => {
    if (!inviteData?.code) return;
    try {
      await navigator.clipboard.writeText(inviteData.code);
      setCopiedCode(true);
      toast.success("6-digit code copied!");
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.error("Could not copy code.");
    }
  };

  const shareToWhatsApp = () => {
    if (!shareableUrl || !inviteData) return;
    const msg = encodeURIComponent(
      `Join our mess "${inviteData.name}" on Mess Manager:\n${shareableUrl}\n(Code: ${inviteData.code})`,
    );
    window.open(`https://api.whatsapp.com/send?text=${msg}`, "_blank");
  };

  // Submit Member Joining
  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteData) return;
    setBusy(true);

    try {
      const currentInvite = await lookupInvite(inviteData.code);
      const currentMembers = (currentInvite.members ?? []) as Member[];

      let memberIdToUse = "";
      let memberNameToUse = "";
      const isNewMember = selectedMemberId === "new";

      if (!isNewMember) {
        const found = currentMembers.find((m) => m.id === selectedMemberId);
        if (
          !found ||
          found.role !== "member" ||
          found.status === "left" ||
          found.status === "rejected"
        ) {
          throw new Error(
            "This member invitation is no longer available. Ask the mess admin for a current invitation.",
          );
        }
        memberIdToUse = found.id;
        memberNameToUse = found.name;
      }

      if (isNewMember) {
        const cleanName = memberName.trim();
        if (!cleanName) {
          throw new Error("Please enter your name to join.");
        }
        memberNameToUse = cleanName;
      }

      let guestToken: string | undefined;

      if (apiClient.isAvailable()) {
        const sessionRes = await apiClient.auth.createGuestSession(
          isNewMember
            ? {
                code: currentInvite.code,
                name: memberNameToUse,
                phone: phone.trim(),
                room: room.trim() || "Unassigned",
              }
            : {
                code: currentInvite.code,
                memberId: memberIdToUse,
              },
        );
        if (sessionRes.data?.token) {
          if (sessionRes.data.mess_id !== currentInvite.id) {
            throw new Error("The invitation resolved to a different mess. Please try again.");
          }
          guestToken = sessionRes.data.token;
          if (sessionRes.data.member_id) {
            memberIdToUse = sessionRes.data.member_id;
          }
        } else if (sessionRes.isNetworkError === false && sessionRes.error) {
          throw new Error(sessionRes.error);
        }
      }

      if (!guestToken) {
        throw new Error(
          "Unable to reach the server to complete joining. Please check your internet connection.",
        );
      }

      if (!memberIdToUse) {
        throw new Error("The member service did not return a member record.");
      }

      // Set member session
      setMemberSession({
        code: currentInvite.code,
        messId: currentInvite.id,
        messName: currentInvite.name,
        memberId: memberIdToUse,
        memberName: memberNameToUse,
        token: guestToken,
      });

      await qc.invalidateQueries();
      broadcastWorkspaceSync(currentInvite.id);
      toast.success(`Welcome to ${currentInvite.name}, ${memberNameToUse}! 🎉`);
      await navigate({ to: "/dashboard" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to join mess. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // Admin Quick Add Member
  const handleAdminAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteData) return;
    const cleanName = memberName.trim();
    if (!cleanName) {
      toast.error("Please enter the member's name.");
      return;
    }

    setBusy(true);
    try {
      const { data, error } = await db.from("mess_members").insert({
        name: cleanName,
        phone: phone.trim(),
        room: room.trim() || "Unassigned",
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      if (data) {
        setMembersList((prev) => [...prev, data as unknown as Member]);
      }
      await qc.invalidateQueries();
      toast.success(`Added ${cleanName} to members!`);
      setMemberName("");
      setRoom("");
      setPhone("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col px-4 py-8 sm:px-6">
      <header className="mb-8 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-3">
          <img
            src={APP_LOGO}
            className="h-10 w-10 rounded-xl object-cover shadow-xs"
            alt="Mess Manager"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = "/logo.png";
            }}
          />
          <span className="text-xl font-black tracking-tight">Mess Manager</span>
        </Link>
        {adminSession ? (
          <Link to="/dashboard">
            <Button variant="outline" size="sm">
              Open Dashboard
            </Button>
          </Link>
        ) : (
          <Link to="/auth">
            <Button variant="ghost" size="sm">
              Admin Login
            </Button>
          </Link>
        )}
      </header>

      {inviteData ? (
        <div className="space-y-6">
          {/* Main Invitation Card */}
          <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm sm:rounded-3xl sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4 sm:pb-5">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-xl sm:rounded-2xl bg-primary/10 text-primary shrink-0">
                  <Home className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-primary">
                    Mess Invitation
                  </span>
                  <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-foreground truncate">
                    {inviteData.name}
                  </h1>
                </div>
              </div>
              <div className="rounded-xl bg-muted px-2.5 py-1 sm:px-3 sm:py-1.5 text-center shrink-0">
                <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Invite Code
                </p>
                <p className="font-mono text-sm sm:text-base font-extrabold tracking-widest text-foreground">
                  {inviteData.code}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-y-2 gap-x-6 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-primary" />
                <span>
                  Manager: <strong className="text-foreground">{inviteData.manager}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" />
                <span>
                  Members: <strong className="text-foreground">{displayCount} active</strong>
                </span>
              </div>
            </div>

            {/* Admin Sharing Section */}
            {adminSession?.messId === inviteData.id ? (
              <div className="mt-6 space-y-6 border-t pt-6">
                <div className="rounded-2xl bg-primary/5 p-4 border border-primary/20">
                  <div className="flex items-center gap-2 text-primary">
                    <ShieldCheck className="h-5 w-5" />
                    <h2 className="font-bold">You are the Manager of this Mess</h2>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Share this invitation link with your housemates. Anyone who clicks the link can
                    join instantly without needing passwords or sign-in.
                  </p>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <Input
                      readOnly
                      value={shareableUrl}
                      className="bg-background text-xs font-mono"
                    />
                    <Button onClick={copyInviteLink} className="shrink-0 gap-1.5">
                      {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copiedLink ? "Copied!" : "Copy Link"}
                    </Button>
                    <Button
                      onClick={shareToWhatsApp}
                      variant="outline"
                      className="shrink-0 gap-1.5 text-emerald-600 hover:text-emerald-700"
                    >
                      <Share2 className="h-4 w-4" />
                      WhatsApp
                    </Button>
                  </div>
                </div>

                {/* Quick Add Member Form for Admin */}
                <form
                  onSubmit={handleAdminAddMember}
                  className="rounded-2xl border p-4 bg-muted/30"
                >
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Plus className="h-4 w-4 text-primary" />
                    Quick Add Member
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    You can add housemates yourself here, or let them join via the link above.
                  </p>

                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Member Name *</Label>
                      <Input
                        placeholder="e.g. Tanvir"
                        value={memberName}
                        onChange={(e) => setMemberName(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Room / Seat</Label>
                      <Input
                        placeholder="e.g. 204"
                        value={room}
                        onChange={(e) => setRoom(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Phone (optional)</Label>
                      <Input
                        placeholder="017..."
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="h-9"
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex justify-end">
                    <Button size="sm" type="submit">
                      Add Member
                    </Button>
                  </div>
                </form>

                <div className="flex justify-end pt-2">
                  <Link to="/dashboard">
                    <Button className="gap-2">
                      Go to Dashboard <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              /* Member Joining Form */
              <form onSubmit={handleJoinSubmit} className="mt-6 space-y-5 border-t pt-6">
                <div className="rounded-2xl bg-muted/40 p-3.5 text-xs text-muted-foreground flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary shrink-0" />
                  <span>
                    No email or password needed! Enter your name below to view meals, expenses, and
                    ledger.
                  </span>
                </div>

                {activeMembers.filter((m) => m.role !== "admin").length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">
                      Are you already listed as a member?
                    </Label>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() => setSelectedMemberId("new")}
                        className={`flex items-center gap-2 rounded-xl border p-2.5 text-left text-xs font-semibold transition ${
                          selectedMemberId === "new"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted"
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>I'm a new member</span>
                      </button>
                      {activeMembers
                        .filter((m) => m.role !== "admin")
                        .map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setSelectedMemberId(m.id);
                              setMemberName(m.name);
                            }}
                            className={`flex items-center justify-between rounded-xl border p-2.5 text-left text-xs font-semibold transition ${
                              selectedMemberId === m.id
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border hover:bg-muted"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <span className="block truncate">{m.name}</span>
                              <span className="block text-[10px] text-muted-foreground">
                                {m.status === "active" ? "Verified" : "Pending"}
                                {m.room ? ` · ${m.room}` : ""}
                              </span>
                            </div>
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {selectedMemberId === "new" && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="mem_name" className="text-sm font-semibold">
                        Your Full Name *
                      </Label>
                      <div className="relative">
                        <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="mem_name"
                          required
                          value={memberName}
                          onChange={(e) => setMemberName(e.target.value)}
                          placeholder="e.g. Tanvir Hasan"
                          className="pl-9"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="mem_room" className="text-xs text-muted-foreground">
                          Room / Seat (optional)
                        </Label>
                        <div className="relative">
                          <DoorOpen className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            id="mem_room"
                            value={room}
                            onChange={(e) => setRoom(e.target.value)}
                            placeholder="e.g. Room 204"
                            className="pl-9 text-xs"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="mem_phone" className="text-xs text-muted-foreground">
                          Phone Number (optional)
                        </Label>
                        <div className="relative">
                          <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            id="mem_phone"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="e.g. 01712345678"
                            className="pl-9 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={busy || (selectedMemberId === "new" && !memberName.trim())}
                  className="w-full gap-2 py-6 text-base font-bold shadow-md"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {busy ? "Joining Mess..." : "Join Mess & Open Dashboard"}
                </Button>

                <p className="text-center text-[11px] text-muted-foreground">
                  By joining, you will have instant read-only access to this mess's meal ledger,
                  expenses, and reports.
                </p>
              </form>
            )}
          </div>
        </div>
      ) : (
        /* Manual Code Lookup if opened without URL parameters */
        <div className="rounded-3xl border border-border/70 bg-card p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3 border-b pb-5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black text-foreground">Join a Mess</h1>
              <p className="text-xs text-muted-foreground">
                Enter your 6-digit invitation code or open the link your admin sent you.
              </p>
            </div>
          </div>

          <div className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label className="text-sm font-semibold">6-Digit Invitation Code</Label>
              <div className="flex gap-2">
                <Input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="e.g. 123456"
                  maxLength={6}
                  className="font-mono text-lg tracking-widest text-center"
                />
                <Button
                  onClick={() => handleLookupCode(manualInput)}
                  disabled={lookupBusy || manualInput.trim().length !== 6}
                >
                  {lookupBusy ? "Checking..." : "Find Mess"}
                </Button>
              </div>
            </div>

            <div className="rounded-2xl bg-muted/40 p-4 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground mb-1">Have an invitation link?</p>
              <p>
                Ask your mess manager to send you their direct invitation link (e.g. from WhatsApp
                or Messenger). When you open that link, your mess will open automatically!
              </p>
            </div>

            <div className="pt-4 text-center">
              <Link to="/">
                <Button variant="ghost" size="sm">
                  Back to Home
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
