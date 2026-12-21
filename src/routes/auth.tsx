import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, ArrowLeft, Mail, Lock, User, Home, ShieldCheck, Sparkles } from "lucide-react";
import { APP_LOGO } from "@/lib/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pageMeta } from "@/lib/meta";
import {
  signInAdmin,
  signUpAdmin,
  getAdminSession,
  setAdminSession,
  saveStoredMess,
} from "@/lib/mess-store";
import { apiClient, getApiBaseUrl, isNetworkOrConnectionError } from "@/lib/api-client";
import { useQueryClient } from "@tanstack/react-query";

export const Route = createFileRoute("/auth")({
  head: () =>
    pageMeta("Admin Authentication", "Direct email authentication for mess administrators."),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const googleExchangeStarted = useRef(false);

  // Form states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [messName, setMessName] = useState("");
  const [currency, setCurrency] = useState("BDT (৳)");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "signup") {
      setMode("signup");
    }
    const queryName = params.get("name");
    if (queryName) {
      setName(queryName);
    }
    const queryMessName = params.get("messName");
    if (queryMessName) {
      setMessName(queryMessName);
    }

    const errorParam = params.get("error");
    if (errorParam) {
      const messages: Record<string, string> = {
        google_not_configured:
          "Google sign-in is not set up yet. Please sign in with email, or ask the admin to finish Google setup.",
        google_cancelled: "Google sign-in was cancelled. You can try again or use email.",
        google_failed: "Google sign-in failed. Please try again or sign in with email.",
      };
      toast.error(messages[errorParam] ?? "Sign-in failed. Please try again.");
      window.history.replaceState({}, "", window.location.pathname);
    }

    const googleCode = params.get("google_code");
    if (googleCode && !googleExchangeStarted.current) {
      googleExchangeStarted.current = true;
      setGoogleBusy(true);
      window.history.replaceState({}, "", window.location.pathname);
      void (async () => {
        try {
          const res = await apiClient.auth.googleExchange(googleCode);
          if (!res.data || res.error) {
            toast.error(res.error ?? "Google sign-in failed. Please try again.");
            setGoogleBusy(false);
            return;
          }
          const createdAt = res.data.createdAt || new Date().toISOString();
          const inviteCode = res.data.inviteCode || "";
          const adminMemberId = res.data.memberId || `mem_${res.data.userId.slice(0, 8)}`;
          setAdminSession({
            userId: res.data.userId,
            email: res.data.email,
            name: res.data.name,
            messId: res.data.messId,
            memberId: adminMemberId,
            token: res.data.token,
            inviteCode,
            createdAt,
          });
          if (res.data.isNewUser) {
            saveStoredMess(res.data.messId, {
              mess: {
                id: res.data.messId,
                owner_id: res.data.userId,
                name: res.data.messName || "My Mess",
                address: "",
                manager: res.data.name,
                start_day: 1,
                currency: res.data.currency || "BDT (\u09f3)",
                invite_code: inviteCode,
                show_invite_to_members: true,
                meal_categories: [
                  "Rice",
                  "Vegetables",
                  "Fish & meat",
                  "Eggs",
                  "Cooking oil",
                  "Spices",
                  "Other food",
                ],
                household_categories: [
                  "Wi-Fi",
                  "Electricity",
                  "Gas",
                  "Water",
                  "Cleaning",
                  "Other household",
                ],
              },
              members: [
                {
                  id: adminMemberId,
                  user_id: res.data.userId,
                  role: "admin",
                  name: res.data.name,
                  phone: "",
                  room: "A-1",
                  joined: createdAt.slice(0, 10),
                  status: "active",
                  tone: "primary",
                },
              ],
              meals: [],
              expenses: [],
              payments: [],
              notifications: [],
            });
          }
          await qc.invalidateQueries();
          toast.success(
            res.data.isNewUser
              ? `Welcome, ${res.data.name}! Your mess is ready.`
              : `Welcome back, ${res.data.name}!`,
          );
          navigate({ to: "/dashboard", replace: true });
        } catch {
          toast.error("Google sign-in failed. Please try again.");
          setGoogleBusy(false);
        }
      })();
      return;
    }

    const session = getAdminSession();
    if (session) {
      navigate({ to: "/dashboard", replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (apiClient.isAvailable()) {
        const res = await apiClient.auth.login({ email, password });
        if (res.data && !res.error) {
          setAdminSession({
            userId: res.data.userId,
            email: res.data.email,
            name: res.data.name,
            messId: res.data.messId,
            memberId: res.data.memberId ?? null,
            token: res.data.token,
            inviteCode: res.data.inviteCode,
            createdAt: res.data.createdAt || new Date().toISOString(),
          });
          await qc.invalidateQueries();
          toast.success(`Welcome back, ${res.data.name}!`);
          navigate({ to: "/dashboard", replace: true });
          return;
        }

        if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
          toast.error(res.error);
          setBusy(false);
          return;
        }
      }

      // Offline / network-unavailable fallback against locally cached credentials
      const session = await signInAdmin({ email, password });
      await qc.invalidateQueries();
      toast.success(`Welcome back, ${session.name}! (Offline Mode)`);
      navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
      setBusy(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (apiClient.isAvailable()) {
        const res = await apiClient.auth.register({
          email,
          password,
          name,
          messName,
          currency,
        });

        if (res.data && !res.error) {
          const createdAt = res.data.createdAt || new Date().toISOString();
          const inviteCode = res.data.inviteCode || "";
          const adminMemberId = res.data.memberId || `mem_${res.data.userId.slice(0, 8)}`;

          setAdminSession({
            userId: res.data.userId,
            email: res.data.email || email.trim().toLowerCase(),
            name: res.data.name || name.trim(),
            messId: res.data.messId,
            memberId: adminMemberId,
            token: res.data.token,
            inviteCode,
            createdAt,
          });

          saveStoredMess(res.data.messId, {
            mess: {
              id: res.data.messId,
              owner_id: res.data.userId,
              name: messName.trim(),
              address: "",
              manager: name.trim(),
              start_day: 1,
              currency,
              invite_code: inviteCode,
              show_invite_to_members: true,
              meal_categories: [
                "Rice",
                "Vegetables",
                "Fish & meat",
                "Eggs",
                "Cooking oil",
                "Spices",
                "Other food",
              ],
              household_categories: [
                "Wi-Fi",
                "Electricity",
                "Gas",
                "Water",
                "Cleaning",
                "Other household",
              ],
            },
            members: [
              {
                id: adminMemberId,
                user_id: res.data.userId,
                role: "admin",
                name: name.trim(),
                phone: "",
                room: "A-1",
                joined: createdAt.slice(0, 10),
                status: "active",
                tone: "primary",
              },
            ],
            meals: [],
            expenses: [],
            payments: [],
            notifications: [],
          });

          await qc.invalidateQueries();
          toast.success(`Admin account created for ${res.data.name || name.trim()}!`);
          navigate({ to: "/dashboard", replace: true });
          return;
        }

        if (res.error && !res.isNetworkError && !isNetworkOrConnectionError(res.error)) {
          toast.error(res.error);
          setBusy(false);
          return;
        }
      }

      // Offline fallback when server is unreachable
      const session = await signUpAdmin({
        email,
        password,
        name,
        messName,
        currency,
      });
      await qc.invalidateQueries();
      toast.success(`Admin account created for ${session.name}! (Offline Mode)`);
      navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Registration failed. Please try again.");
      setBusy(false);
    }
  };

  const handleGoogleSignIn = () => {
    setGoogleBusy(true);
    const params = new URLSearchParams();
    if (mode === "signup") {
      if (messName.trim()) params.set("messName", messName.trim());
      if (currency) params.set("currency", currency);
    }
    const query = params.toString();
    window.location.assign(`${getApiBaseUrl() ?? ""}/api/auth/google${query ? `?${query}` : ""}`);
  };

  const fillDemo = () => {
    setEmail("admin@mess.com");
    setPassword("password123");
    toast.info("Demo credentials filled: admin@mess.com / password123");
  };

  return (
    <div className="grid min-h-screen place-items-center px-4 py-8">
      <div className="glass w-full max-w-md rounded-3xl p-6 sm:p-8 animate-rise">
        <div className="flex items-center gap-3">
          <span className="h-12 w-12 overflow-hidden rounded-2xl bg-primary/10 flex items-center justify-center">
            <img
              src={APP_LOGO}
              alt="Mess Manager logo"
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = "/logo.png";
              }}
            />
          </span>
          <div>
            <p className="text-xl font-extrabold">Mess Manager</p>
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Admin Portal & Management
            </p>
          </div>
        </div>

        <div className="mt-6 flex rounded-xl bg-muted/60 p-1">
          <button
            type="button"
            onClick={() => setMode("signin")}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold transition-all ${
              mode === "signin"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold transition-all ${
              mode === "signup"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Create Account
          </button>
        </div>

        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={busy || googleBusy}
          onClick={handleGoogleSignIn}
          className="mt-6 h-11 w-full rounded-xl text-sm font-semibold gap-2.5 bg-background"
        >
          {googleBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <svg className="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.58v2.97h3.88c2.27-2.09 3.57-5.17 3.57-8.74Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-2.97c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.07A11.99 11.99 0 0 0 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.29 14.32a7.2 7.2 0 0 1 0-4.64V6.61H1.29a12 12 0 0 0 0 10.78l4-3.07Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.73c1.76 0 3.35.61 4.6 1.8l3.42-3.42A11.98 11.98 0 0 0 12 0 11.99 11.99 0 0 0 1.29 6.61l4 3.07C6.23 6.84 8.88 4.73 12 4.73Z"
              />
            </svg>
          )}
          {googleBusy ? "Connecting to Google\u2026" : "Continue with Google"}
        </Button>

        <div className="mt-5 flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs font-medium text-muted-foreground">or use email</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        {mode === "signin" ? (
          <form onSubmit={handleSignIn} className="mt-6 space-y-4">
            <div>
              <Label htmlFor="signin-email" className="text-xs font-semibold">
                Email Address
              </Label>
              <div className="relative mt-1.5">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signin-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@mess.com"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="signin-password" className="text-xs font-semibold">
                  Password
                </Label>
              </div>
              <div className="relative mt-1.5">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signin-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={busy}
              size="lg"
              className="mt-6 h-11 w-full rounded-xl text-sm font-semibold gap-2"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {busy ? "Signing in…" : "Sign In as Admin"}
            </Button>

            {import.meta.env.DEV && (
              <button
                type="button"
                onClick={fillDemo}
                className="mt-2 w-full py-1.5 text-xs text-primary font-medium flex items-center justify-center gap-1 hover:underline"
              >
                <Sparkles className="h-3 w-3" />
                Quick fill dev credentials (admin@mess.com)
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={handleSignUp} className="mt-6 space-y-3.5">
            <div>
              <Label htmlFor="signup-name" className="text-xs font-semibold">
                Your Full Name
              </Label>
              <div className="relative mt-1.5">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signup-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Tanvir Hasan"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="signup-email" className="text-xs font-semibold">
                Email Address
              </Label>
              <div className="relative mt-1.5">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signup-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="signup-password" className="text-xs font-semibold">
                Create Password
              </Label>
              <div className="relative mt-1.5">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signup-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="signup-mess" className="text-xs font-semibold">
                Mess Name
              </Label>
              <div className="relative mt-1.5">
                <Home className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signup-mess"
                  type="text"
                  required
                  value={messName}
                  onChange={(e) => setMessName(e.target.value)}
                  placeholder="e.g. Green Villa Mess"
                  className="pl-10 h-11 rounded-xl"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="signup-currency" className="text-xs font-semibold">
                Currency
              </Label>
              <select
                id="signup-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1.5 w-full h-11 rounded-xl border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="BDT (৳)">BDT (৳)</option>
                <option value="INR (₹)">INR (₹)</option>
                <option value="USD ($)">USD ($)</option>
                <option value="EUR (€)">EUR (€)</option>
                <option value="GBP (£)">GBP (£)</option>
                <option value="SAR (﷼)">SAR (﷼)</option>
                <option value="AED (د.إ)">AED (د.إ)</option>
                <option value="MYR (RM)">MYR (RM)</option>
              </select>
            </div>

            <Button
              type="submit"
              disabled={busy}
              size="lg"
              className="mt-6 h-11 w-full rounded-xl text-sm font-semibold gap-2"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {busy ? "Creating account…" : "Create Admin Account & Mess"}
            </Button>
          </form>
        )}

        <div className="mt-5 border-t pt-4">
          <Button asChild variant="ghost" className="w-full text-xs text-muted-foreground">
            <Link to="/">
              <ArrowLeft className="h-3.5 w-3.5 mr-1" />
              Back to Welcome
            </Link>
          </Button>
        </div>

        <p className="mt-3 text-center text-xs text-muted-foreground">
          Sign in with Google, or use your email and password.
        </p>
      </div>
    </div>
  );
}
