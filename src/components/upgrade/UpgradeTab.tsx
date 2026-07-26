import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Zap, Check, Briefcase, Heart, Music, CreditCard, ArrowRight, Shield, Clock, Star, X } from "lucide-react";
import { toast } from "sonner";
import { StripeEmbeddedCheckout } from "@/components/payments/StripeEmbeddedCheckout";
import { useTenant } from "@/lib/tenant-context";
// backend-mismatch guards removed

const PRICE_ID_BY_NAME: Record<string, string> = {
  philanthropic: "philanthropic_monthly",
  entrepreneur: "entrepreneur_monthly",
  pianist: "pianist_monthly",
};

function priceIdFor(name: string): string | null {
  const k = name.toLowerCase();
  for (const key of Object.keys(PRICE_ID_BY_NAME)) {
    if (k.includes(key)) return PRICE_ID_BY_NAME[key];
  }
  return null;
}

type MembershipType = {
  id: string;
  name: string;
  description: string | null;
  monthly_fee: number;
  hours_included: number;
  overage_rate: number;
  allows_collaborative: boolean;
  display_order: number;
  max_private_hours_per_month: number | null;
};

type Style = {
  icon: typeof Briefcase;
  iconWrap: string;
  iconColor: string;
  cardBg: string;
  border: string;
  btn: string;
  check: string;
};

// Whitelabel-driven plan tones. All four plans inherit the active tenant's
// brand tokens; per-plan distinction comes from the icon + accent split
// (primary vs. secondary) so colors recolor instantly when the tenant switches.
const PRIMARY_TONE: Omit<Style, "icon"> = {
  iconWrap: "bg-[var(--business-bg)]",
  iconColor: "text-[var(--business-primary)]",
  cardBg: "bg-[var(--business-bg)]",
  border: "border-[var(--business-primary)]",
  btn: "bg-[var(--business-primary)] hover:opacity-90 text-[var(--business-primary-foreground)]",
  check: "text-[var(--business-primary-ink-on-white)]",
};
const SECONDARY_TONE: Omit<Style, "icon"> = {
  iconWrap: "bg-[var(--business-bg)]",
  iconColor: "text-[var(--business-secondary-ink)]",
  cardBg: "bg-white",
  border: "border-[var(--business-secondary)]",
  btn: "bg-[var(--business-secondary)] hover:opacity-90 text-[var(--business-secondary-foreground)]",
  check: "text-[var(--business-secondary-ink-on-white)]",
};

const STYLES: Record<string, Style> = {
  entrepreneur:  { icon: Briefcase, ...PRIMARY_TONE },
  philanthropic: { icon: Heart,     ...SECONDARY_TONE },
  pianist:       { icon: Music,     ...SECONDARY_TONE },
  default:       { icon: Zap,       ...PRIMARY_TONE },
};

function getStyle(name: string): Style {
  const k = name.toLowerCase();
  if (k.includes("entrepreneur")) return STYLES.entrepreneur;
  if (k.includes("philanthropic")) return STYLES.philanthropic;
  if (k.includes("pianist")) return STYLES.pianist;
  return STYLES.default;
}

function buildFeatures(t: MembershipType): string[] {
  const f: string[] = [];
  const k = t.name.toLowerCase();
  if (k.includes("entrepreneur")) {
    return [
      `${t.hours_included} studio hours included per month`,
      `$${t.overage_rate}/hour overages`,
      "Access: Studio A, Studio B, Office A",
      "Community chat access",
      "Host your own events",
      "7-day grace period",
    ];
  }
  if (k.includes("philanthropic")) {
    return [
      `Community access with ${t.max_private_hours_per_month ?? 15} private booking hours/month`,
      "Access: Studio A, Studio B, Office A",
      "Community chat access",
      "Host your own events",
      "Application required",
      "7-day grace period",
    ];
  }
  if (k.includes("pianist")) {
    return [
      "Office B permanent access",
      `$${t.overage_rate}/hour for Studio B`,
      "Priority scheduling",
      "Premium studio environment",
      "Admin-assigned membership",
    ];
  }
  if (t.hours_included > 0) f.push(`${t.hours_included} studio hours included per month`);
  if (t.overage_rate > 0) f.push(`$${t.overage_rate}/hour overages`);
  if (t.description) f.push(t.description);
  if (t.allows_collaborative) f.push("Community chat access");
  f.push("Host your own events");
  f.push("7-day grace period");
  return f.slice(0, 6);
}

export function UpgradeTab() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [types, setTypes] = useState<MembershipType[]>([]);
  const [loading, setLoading] = useState(true);
  const [roles, setRoles] = useState<string[]>([]);
  const [applicationStatus, setApplicationStatus] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<
    | { priceId: string; membershipTypeId: string; userId: string; email?: string }
    | null
  >(null);

  async function startCheckout(t: MembershipType) {
    const priceId = priceIdFor(t.name);
    if (!priceId) {
      toast.error("This plan is not available for self-checkout");
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      toast.error("Please sign in first");
      window.location.href = "/auth";
      return;
    }

    // Block re-subscribing to a plan that's already active for this user.
    const planKey = t.name.toLowerCase().includes("philanthropic")
      ? "philanthropic"
      : t.name.toLowerCase().includes("entrepreneur")
      ? "entrepreneur"
      : t.name.toLowerCase().includes("pianist")
      ? "pianist"
      : null;
    if (planKey && roles.includes(planKey)) {
      toast.message(`${t.name} membership is already active`, {
        description: "Your account already has access to this plan.",
      });
      return;
    }

    // Philanthropic memberships require an approved application BEFORE payment.
    if (t.name.toLowerCase().includes("philanthropic")) {
      const email = session.user.email ?? "";
      const { data: apps } = await supabase
        .from("applications")
        .select("status,submitted_at")
        .eq("email", email)
        .order("submitted_at", { ascending: false })
        .limit(1);
      const latest = apps?.[0];
      if (!latest || latest.status === "expired") {
        toast.message("Application required", {
          description: latest?.status === "expired"
            ? "Your prior approval has expired after a membership change. Please submit a new application."
            : "Submit a Philanthropic application to begin. Payment unlocks after admin approval.",
        });
        window.location.href = "/apply/philanthropic";
        return;
      }
      if (latest.status === "pending") {
        toast.message("Application under review", {
          description: "An admin is reviewing your application. You'll be notified once approved.",
        });
        return;
      }
      if (latest.status === "rejected" || latest.status === "waitlisted") {
        toast.error("Your Philanthropic application is not currently approved.");
        window.location.href = "/apply/philanthropic";
        return;
      }
      // status === "approved" → fall through to checkout
    }

    setCheckout({
      priceId,
      membershipTypeId: t.id,
      userId: session.user.id,
      email: session.user.email ?? undefined,
    });
  }

  useEffect(() => {
    setLoading(true);
    supabase
      .from("membership_types")
      .select("id,name,description,monthly_fee,hours_included,overage_rate,allows_collaborative,display_order,max_private_hours_per_month,is_active")
      .eq("is_active", true)
      .eq("business_id", tenantId)
      .order("display_order")
      .then(({ data, error }) => {
        if (error) toast.error(error.message);
        setTypes((data as MembershipType[]) ?? []);
        setLoading(false);
      });
  }, [tenantId]);

  useEffect(() => {
    let mounted = true;

    const loadRoles = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user || !mounted) return;

      const { data } = await supabase
        .from("app_roles")
        .select("role")
        .eq("user_id", session.user.id);

      if (!mounted) return;
      setRoles((data ?? []).map((row) => row.role));

      const email = session.user.email ?? "";
      if (email) {
        const { data: apps } = await supabase
          .from("applications")
          .select("status,submitted_at")
          .eq("email", email)
          .order("submitted_at", { ascending: false })
          .limit(1);

        if (!mounted) return;
        setApplicationStatus((apps?.[0]?.status as string | undefined) ?? null);
      }
    };

    void loadRoles();

    return () => {
      mounted = false;
    };
  }, []);

  // Auto-trigger checkout via sessionStorage flag (set by Complete payment buttons)
  useEffect(() => {
    if (loading || types.length === 0 || checkout) return;
    const auto =
      sessionStorage.getItem("autoCheckout") ||
      new URLSearchParams(window.location.search).get("autoCheckout");
    if (!auto) return;
    const target = types.find((t) => t.name.toLowerCase().includes(auto.toLowerCase()));
    if (target) {
      sessionStorage.removeItem("autoCheckout");
      void startCheckout(target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, types]);

  // Pianist is admin-assigned only; never offer it as a self-checkout option.
  const selectable = types.filter((t) => !t.name.toLowerCase().includes("pianist"));
  const monthly = selectable.filter((t) => t.monthly_fee > 0);
  const oneTime = selectable.filter((t) => t.monthly_fee === 0);

  const popularId =
    monthly.find((t) => t.name.toLowerCase().includes("philanthropic"))?.id ??
    monthly[Math.floor(monthly.length / 2)]?.id;

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading plans…</div>;

  return (
    <div className="p-6 md:p-8 bg-white rounded-xl">
      {/* Header */}
      <div className="flex items-center gap-3 mb-8">
        <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-[var(--business-secondary)] to-[var(--business-primary)] flex items-center justify-center text-[var(--business-primary-foreground)] shadow-sm">
          <Zap className="h-6 w-6" fill="currentColor" />
        </div>
        <div>
          <h2 className="text-2xl font-bold leading-tight text-[#0f172a]">Upgrade Your Membership</h2>
          <p className="text-sm text-slate-500">
            Choose the <span className="text-[var(--business-secondary-ink-on-white)] underline decoration-dotted">plan that fits your creative journey</span>
          </p>
        </div>
      </div>

      {/* Monthly section */}
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold text-[#0f172a]">Monthly Memberships</h3>
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <Clock className="h-3.5 w-3.5" /> Cancel anytime
        </div>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mb-10">
        {monthly.map((t) => {
          const style = getStyle(t.name);
          const Icon = style.icon;
          const isPopular = t.id === popularId;
          const features = (t.description ?? "")
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          return (
            <div
              key={t.id}
              className={`relative rounded-2xl border-2 ${style.border} ${style.cardBg} p-6 ${
                isPopular ? "shadow-lg" : ""
              }`}
            >
              {isPopular && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[var(--business-secondary)] text-[var(--business-secondary-foreground)] text-xs font-semibold px-3 py-1 rounded-full flex items-center gap-1 whitespace-nowrap shadow">
                  <Star className="h-3 w-3" fill="currentColor" /> Most Popular
                </div>
              )}
              <div className="flex items-start gap-3 mb-4">
                <div className={`h-10 w-10 rounded-lg ${style.iconWrap} flex items-center justify-center shrink-0`}>
                  <Icon className={`h-5 w-5 ${style.iconColor}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-base text-[#0f172a]">{t.name}</div>
                </div>
              </div>

              <div className="mb-1">
                <span className="text-4xl font-bold text-[#0f172a]">${t.monthly_fee}</span>
                <span className="text-sm text-slate-500"> /month</span>
              </div>
              <div className="text-xs text-slate-500 mb-5">Billed monthly, cancel anytime</div>

              <ul className="space-y-2 mb-6">
                {features.map((f, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <Check className={`h-4 w-4 ${style.check} mt-0.5 shrink-0`} strokeWidth={3} />
                    <span className="text-slate-700">{f}</span>
                  </li>
                ))}
              </ul>

              <button
                onClick={() => startCheckout(t)}
                className={`w-full ${style.btn} rounded-lg py-2.5 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60`}
              >
                <CreditCard className="h-4 w-4" />
                {t.name.toLowerCase().includes("philanthropic")
                  ? roles.includes("philanthropic")
                    ? "Already Active"
                      : applicationStatus === "approved"
                      ? `Complete payment · $${t.monthly_fee}`
                      : applicationStatus === "pending"
                      ? "Application under review"
                      : "Apply for Approval"
                  : "Subscribe Now"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>

      {/* One-time section */}
      {oneTime.length > 0 && (
        <>
          <h3 className="text-lg font-bold text-[#0f172a] mb-4">One-Time Bookings</h3>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mb-10">
            {oneTime.map((t) => (
              <div key={t.id} className="rounded-2xl border-2 border-[#e2e8f0] bg-white p-6">
                <div className="flex items-start gap-3 mb-4">
                  <div className="h-10 w-10 rounded-lg bg-[#e2e8f0] flex items-center justify-center shrink-0">
                    <Zap className="h-5 w-5 text-[#475569]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-base text-[#0f172a]">{t.name}</div>
                    <div className="text-xs text-slate-500">
                      Pay per use at ${t.overage_rate || 75}/hour
                    </div>
                  </div>
                </div>
                <div className="mb-1">
                  <span className="text-4xl font-bold text-[#0f172a]">$0</span>
                  <span className="text-sm text-slate-500"> /booking</span>
                </div>
                <div className="text-xs text-slate-500 mb-5">One-time payment, no subscription</div>
                <ul className="space-y-2 mb-6">
                  {[
                    `Pay per use at $${t.overage_rate || 75}/hour`,
                    "One-time studio booking",
                    "No commitment required",
                    "Access to available spaces",
                    "Flexible scheduling",
                    "Upgrade anytime",
                  ].map((f, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <Check className="h-4 w-4 text-[#475569] mt-0.5 shrink-0" strokeWidth={3} />
                      <span className="text-slate-700">{f}</span>
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => (window.location.href = "/booking")}
                  className="w-full bg-[#1e293b] hover:bg-[#0f172a] text-white rounded-lg py-2.5 text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <CreditCard className="h-4 w-4" /> Book Now <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Footer info */}
      <div className="rounded-2xl border border-[#e2e8f0] bg-white p-5">
        <div className="flex items-center gap-2 mb-4">
          <Shield className="h-4 w-4 text-[var(--business-primary-ink-on-white)]" />
          <span className="font-semibold text-sm text-[#0f172a]">Secure checkout powered by Stripe</span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            ["Choose plan", "Select the membership that fits your needs"],
            ["Secure checkout", "Pay safely via Stripe — no card data stored here"],
            ["Instant activation", "Your membership activates immediately after payment"],
            ["Start creating", "Book spaces and connect with the community"],
          ].map(([title, desc], i) => (
            <div key={i} className="flex gap-3">
              <div className="h-6 w-6 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold flex items-center justify-center shrink-0">
                {i + 1}
              </div>
              <div>
                <div className="text-sm font-semibold text-[#0f172a]">{title}</div>
                <div className="text-xs text-slate-500">{desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {checkout && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center overflow-y-auto p-4">
          <div className="bg-white rounded-2xl w-full max-w-3xl my-8 relative shadow-2xl">
            <button
              onClick={() => setCheckout(null)}
              className="absolute top-4 right-4 z-10 h-8 w-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="p-6">
              <StripeEmbeddedCheckout
                priceId={checkout.priceId}
                membershipTypeId={checkout.membershipTypeId}
                userId={checkout.userId}
                customerEmail={checkout.email}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
