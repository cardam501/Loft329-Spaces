import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StripeEmbeddedCheckout } from "@/components/payments/StripeEmbeddedCheckout";
// auth-session backend-mismatch guards removed
import { Clock, CheckCircle2, XCircle, FileText } from "lucide-react";

type ActivationStage = "verifying" | "activating" | "synced" | "error" | null;

type Application = {
  id: string;
  status: "pending" | "approved" | "rejected" | string;
  submitted_at: string;
  reviewed_at: string | null;
  first_name: string;
  last_name: string;
};

type CheckoutState = {
  membershipTypeId: string;
  priceId: string;
  userId: string;
  email?: string;
};

export function PhilanthropicStatusCard({
  userEmail,
  roles = [],
  refreshKey = 0,
  activationStage = null,
}: {
  userEmail: string;
  roles?: string[];
  refreshKey?: number;
  activationStage?: ActivationStage;
}) {
  const [app, setApp] = useState<Application | null>(null);
  const [loading, setLoading] = useState(true);
  const [isActivePhilanthropic, setIsActivePhilanthropic] = useState(false);
  const [monthlyFee, setMonthlyFee] = useState<number | null>(null);
  const [membershipTypeId, setMembershipTypeId] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<CheckoutState | null>(null);

  useEffect(() => {
    if (!userEmail) return;
    let cancelled = false;
    const hasLocalPhilanthropic = roles.includes("philanthropic");

    const load = async () => {
      const { data: membershipType } = await supabase
        .from("membership_types")
        .select("id,monthly_fee")
        .ilike("name", "%philanthropic%")
        .limit(1)
        .maybeSingle();

      const { data: appData } = await supabase
        .from("applications")
        .select("id,status,submitted_at,reviewed_at,first_name,last_name")
        .eq("email", userEmail)
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      let activePhilanthropic = hasLocalPhilanthropic;

      if (!activePhilanthropic) {
        const { data: roleData } = await supabase.auth.getUser();
        const currentUserId = roleData.user?.id;

        if (currentUserId) {
          const { data: remoteRoles } = await supabase
            .from("app_roles")
            .select("role")
            .eq("user_id", currentUserId);

          activePhilanthropic = (remoteRoles ?? []).some((row) => row.role === "philanthropic");
        }
      }

      if (cancelled) return;
      setApp((appData as Application) ?? null);
      setIsActivePhilanthropic(activePhilanthropic);
      setMonthlyFee(typeof membershipType?.monthly_fee === "number" ? membershipType.monthly_fee : null);
      setMembershipTypeId(typeof membershipType?.id === "string" ? membershipType.id : null);
      setLoading(false);
    };

    if (hasLocalPhilanthropic) {
      setIsActivePhilanthropic(true);
      setLoading(false);
    }

    void load();

    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);

    const channel = supabase
      .channel(`apps_${userEmail}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "applications", filter: `email=eq.${userEmail}` },
        () => void load(),
      )
      .subscribe();

    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      void supabase.removeChannel(channel);
    };
  }, [refreshKey, roles, userEmail]);

  if (loading) return null;

  // Hide the Philanthropic application prompt entirely if the user is already on
  // another paid membership (Entrepreneur / Pianist / Member). Their current
  // active plan takes precedence over an older Philanthropic application record.
  const hasOtherPaidPlan = roles.some((r) => r === "entrepreneur" || r === "pianist" || r === "member");
  if (hasOtherPaidPlan && !isActivePhilanthropic) {
    return null;
  }

  if (activationStage === "verifying" || activationStage === "activating" || activationStage === "synced") {
    return null;
  }

  if (isActivePhilanthropic) {
    return (
      <div className="mx-4 md:mx-6 mt-4 rounded-xl border border-border/60 bg-white/70 p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="text-sm font-medium">Philanthropic Membership</div>
              <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-0 text-[10px]">Active</Badge>
            </div>
            <div className="text-xs text-muted-foreground truncate">Your Philanthropic access is active. No application action is needed.</div>
          </div>
        </div>
      </div>
    );
  }

  if (!app || app.status === "expired") {
    // No prior application: show a generic upgrade prompt that leads to the
    // full membership upgrade page rather than only the Philanthropic flow.
    return (
      <div className="mx-4 md:mx-6 mt-4 rounded-xl border border-border/60 bg-white/70 p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-sky-500/10 text-sky-600 flex items-center justify-center">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-medium">Upgrade Your Membership</div>
            <div className="text-xs text-muted-foreground">Explore membership tiers to unlock more spaces, hours, and benefits.</div>
          </div>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link to="/dashboard" search={{ tab: "upgrade" }}>Upgrade now</Link>
        </Button>
      </div>
    );
  }

  const submitted = new Date(app.submitted_at).toLocaleDateString();
  const reviewed = app.reviewed_at ? new Date(app.reviewed_at).toLocaleDateString() : null;

  const config = {
    pending: {
      icon: Clock,
      tone: "bg-amber-500/10 text-amber-600",
      badge: "bg-amber-100 text-amber-700",
      label: "Pending Review",
      message: `Submitted ${submitted}. Awaiting admin approval — you'll be notified once reviewed.`,
      action: null as ReactNode,
    },
    approved: {
      icon: CheckCircle2,
      tone: "bg-emerald-500/10 text-emerald-600",
      badge: "bg-emerald-100 text-emerald-700",
      label: "Approved",
      message: `Approved${reviewed ? ` on ${reviewed}` : ""}. Your payment will be ${monthlyFee != null ? `USD $${monthlyFee}/month` : "the current Philanthropic monthly amount"} and starts immediately after checkout.`,
      action: (
        <Button
          size="sm"
          onClick={() => {
            sessionStorage.setItem("autoCheckout", "philanthropic");
            window.location.href = "/dashboard?tab=upgrade&autoCheckout=philanthropic";
          }}
        >
          Complete payment{monthlyFee != null ? ` · $${monthlyFee}` : ""}
        </Button>
      ),
    },
    rejected: {
      icon: XCircle,
      tone: "bg-destructive/10 text-destructive",
      badge: "bg-red-100 text-red-700",
      label: "Not Approved",
      message: `Reviewed${reviewed ? ` on ${reviewed}` : ""}. You may submit a new application with updated details.`,
      action: (
        <Button asChild size="sm" variant="outline">
          <Link to="/apply/philanthropic">Reapply</Link>
        </Button>
      ),
    },
  }[app.status as "pending" | "approved" | "rejected"] ?? null;

  if (!config) return null;
  const Icon = config.icon;

  const openCheckout = async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) return;

    if (!membershipTypeId) return;

    setCheckout({
      membershipTypeId,
      priceId: "philanthropic_monthly",
      userId: session.user.id,
      email: session.user.email ?? undefined,
    });
  };

  if (app.status === "approved") {
    config.action = (
      <Button size="sm" onClick={() => void openCheckout()}>
        Complete payment{monthlyFee != null ? ` · $${monthlyFee}` : ""}
      </Button>
    );
  }

  return (
    <>
      <div className="mx-4 md:mx-6 mt-4 rounded-xl border border-border/60 bg-white/70 p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`h-10 w-10 rounded-lg flex items-center justify-center ${config.tone}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="text-sm font-medium">Philanthropic Application</div>
              <Badge className={`${config.badge} hover:${config.badge} border-0 text-[10px]`}>{config.label}</Badge>
            </div>
            <div className="text-xs text-muted-foreground truncate">{config.message}</div>
          </div>
        </div>
        {config.action}
      </div>
      <Dialog open={Boolean(checkout)} onOpenChange={(open) => { if (!open) setCheckout(null); }}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden">
          <DialogHeader className="px-6 pt-6 pb-2">
            <DialogTitle>Philanthropic membership checkout</DialogTitle>
            <DialogDescription>
              {monthlyFee != null ? `You are paying USD $${monthlyFee}/month.` : "You are starting your Philanthropic membership payment."}
            </DialogDescription>
          </DialogHeader>
          {checkout ? (
            <div className="px-6 pb-6">
              <StripeEmbeddedCheckout
                priceId={checkout.priceId}
                membershipTypeId={checkout.membershipTypeId}
                userId={checkout.userId}
                customerEmail={checkout.email}
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
