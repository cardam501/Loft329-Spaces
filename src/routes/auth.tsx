import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Heart, User, Mail, Lock, ArrowLeft, Building2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { listPublicWorkspaces, listMyWorkspaces, type TenantDTO } from "@/lib/tenant.functions";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { mode?: "signin" | "signup" } => ({
    mode: (s.mode as string) === "signup" ? "signup" : (s.mode as string) === "signin" ? "signin" : undefined,
  }),
  component: AuthPage,
});

function AuthPage() {
  const { mode } = Route.useSearch();
  const nav = useNavigate();
  const { user, loading, isAdmin, roles } = useAuth();
  const { setTenantBySlug, activeSlug } = useTenant();
  const [isSignup, setIsSignup] = useState(mode === "signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [workspaces, setWorkspaces] = useState<TenantDTO[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>(activeSlug || "");

  useEffect(() => { setIsSignup(mode === "signup"); }, [mode]);

  useEffect(() => {
    let cancelled = false;
    void listPublicWorkspaces().then((list) => {
      if (cancelled) return;
      setWorkspaces(list);
      if (!selectedSlug && list.length > 0) {
        setSelectedSlug(list[0].slug);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loading || !user) return;
    const isPlatformAdmin =
      roles.includes("platform_admin") || roles.includes("super_admin");
    const requested = selectedSlug || activeSlug;

    (async () => {
      let targetSlug = requested;

      if (!isPlatformAdmin) {
        // Restrict user to workspaces they have a role in.
        let mine: TenantDTO[] = [];
        try {
          mine = await listMyWorkspaces();
        } catch {
          mine = [];
        }
        if (mine.length === 0) {
          toast.error("Your account is not assigned to any workspace. Contact your administrator.");
          await supabase.auth.signOut();
          return;
        }
        const allowed = mine.find((w) => w.slug === requested);
        targetSlug = allowed ? allowed.slug : mine[0].slug;
        if (requested && !allowed) {
          toast.message(`Signed in to your workspace: ${mine[0].name}`);
        }
      }

      if (targetSlug) {
        void setTenantBySlug(targetSlug);
        nav({ to: "/dashboard", search: { tenant: targetSlug } as never, replace: true });
      } else {
        nav({ to: "/select-workspace", replace: true });
      }
    })();
  }, [loading, nav, user, isAdmin, roles, selectedSlug, activeSlug, setTenantBySlug]);


  const handleGoogle = async () => {
    setBusy(true);
    try {
      const result = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: `${window.location.origin}/dashboard`,
      });

      if (result.error) {
        throw result.error;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Google sign-in failed");
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSignup && password !== confirmPassword) {
      toast.error("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      if (isSignup) {
        const { error } = await supabase.auth.signUp({
          email, password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { first_name: firstName, last_name: lastName },
          },
        });
        if (error) throw error;
        toast.success("Welcome to Spaces");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        toast.success("Signed in");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) {
      toast.error("Enter your email above, then click Reset password");
      return;
    }
    setResetSending(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast.success("Password reset email sent. Check your inbox.");
    } catch (err) {

      toast.error(err instanceof Error ? err.message : "Could not send reset email");
    } finally {
      setResetSending(false);
    }
  };




  return (
    <div
      className="min-h-screen flex items-center justify-center px-4 py-12"
      style={{ background: "var(--gradient-hero)" }}
    >
      <div className="w-full max-w-md bg-card rounded-2xl shadow-[var(--shadow-soft)] border border-border p-8 sm:p-10">
        {/* Heart mark */}
        <div className="flex justify-center">
          <div
            className="w-16 h-16 rounded-full flex items-center justify-center"
            style={{ background: "var(--gradient-mark)" }}
          >
            <Heart className="w-7 h-7 text-white" strokeWidth={1.75} />
          </div>
        </div>

        <h1 className="serif text-center mt-5 text-3xl">
          {isSignup ? "Create Account" : "Welcome Back"}
        </h1>
        <p className="text-center text-muted-foreground mt-2 text-sm">
          {isSignup ? (
            <>Set up your <span style={{ color: "#14b8a6" }}>Spaces</span> account</>
          ) : (
            <>Sign in to your <span style={{ color: "#14b8a6" }}>Spaces</span> account</>
          )}
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          {workspaces.length > 0 && (
            <div>
              <Label className="text-xs font-medium">Business Workspace</Label>
              <div className="relative mt-1.5">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground z-10 pointer-events-none" />
                <Select value={selectedSlug} onValueChange={setSelectedSlug}>
                  <SelectTrigger className="pl-9 rounded-lg">
                    <SelectValue placeholder="Select a business" />
                  </SelectTrigger>
                  <SelectContent>
                    {workspaces.map((w) => (
                      <SelectItem key={w.business_id} value={w.slug}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {isSignup && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-medium">First Name</Label>
                <div className="relative mt-1.5">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    className="pl-9 rounded-lg"
                    placeholder="First"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    maxLength={50}
                    required
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs font-medium">Last Name</Label>
                <div className="relative mt-1.5">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    className="pl-9 rounded-lg"
                    placeholder="Last"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    maxLength={50}
                    required
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <Label className="text-xs font-medium">Email</Label>
            <div className="relative mt-1.5">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="email"
                name="email"
                autoComplete={isSignup ? "email" : "username"}
                inputMode="email"
                className="pl-9 rounded-lg"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={255}
                required
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">Password</Label>
              {!isSignup && (
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={resetSending}
                  className="text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline disabled:opacity-50"
                >
                  {resetSending ? "Sending…" : "Forgot password?"}
                </button>
              )}
            </div>
            <div className="relative mt-1.5">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="password"
                name="password"
                autoComplete={isSignup ? "new-password" : "current-password"}
                minLength={8}
                className="pl-9 rounded-lg"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>


          {isSignup && (
            <div>
              <Label className="text-xs font-medium">Confirm Password</Label>
              <div className="relative mt-1.5">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="password"
                  minLength={8}
                  className="pl-9 rounded-lg"
                  placeholder="Confirm password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
            </div>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg text-white border-0 hover:opacity-90 h-11"
            style={{ background: "var(--gradient-mark)" }}
          >
            {busy ? "Please wait…" : isSignup ? "Create Account" : "Sign In"}
          </Button>

        </form>

        <button
          type="button"
          onClick={() => setIsSignup(!isSignup)}
          className="mt-6 text-sm text-muted-foreground hover:text-foreground w-full text-center"
        >
          {isSignup ? "Already have an account? Sign in" : "New here? Create an account"}
        </button>

        <div className="mt-4 text-center">
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
