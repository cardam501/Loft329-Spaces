import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Building2,
  ShieldCheck,
  Users,
  DollarSign,
  TrendingUp,
  Sparkles,
  ArrowUpRight,
  Plus,
} from "lucide-react";

export const Route = createFileRoute("/platform/")({
  component: PlatformAnalytics,
});

interface Stats {
  mrr: number;
  activeBusinesses: number;
  pendingVerification: number;
  activeUsers: number;
  businessSeries: number[];
  userSeries: number[];
}

async function loadStats(): Promise<Stats> {
  const [bizRes, packagesRes, profilesRes] = await Promise.all([
    supabase.from("businesses").select("id, status, package_id, created_at"),
    supabase.from("platform_packages").select("id, price_monthly"),
    supabase.from("profiles").select("id, created_at"),
  ]);

  const businesses = bizRes.data ?? [];
  const packages = packagesRes.data ?? [];
  const profiles = profilesRes.data ?? [];

  const priceByPkg = new Map(packages.map((p) => [p.id, Number(p.price_monthly ?? 0)]));
  const mrr = businesses
    .filter((b) => b.status === "Active")
    .reduce((acc, b) => acc + (priceByPkg.get(b.package_id ?? "") ?? 0), 0);

  const activeBusinesses = businesses.filter((b) => b.status === "Active").length;
  const pendingVerification = businesses.filter((b) =>
    ["Draft", "Setup Incomplete", "Payment Required"].includes(b.status),
  ).length;

  const days = 14;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bucket = (rows: { created_at: string }[]) => {
    const out = new Array(days).fill(0);
    for (const r of rows) {
      const d = new Date(r.created_at);
      const diff = Math.floor((today.getTime() - d.getTime()) / 86_400_000);
      if (diff >= 0 && diff < days) out[days - 1 - diff] += 1;
    }
    return out;
  };

  return {
    mrr,
    activeBusinesses,
    pendingVerification,
    activeUsers: profiles.length,
    businessSeries: bucket(businesses),
    userSeries: bucket(profiles),
  };
}

function AreaChart({ data, gradientId, stroke }: { data: number[]; gradientId: string; stroke: string }) {
  if (!data.length) return null;
  const max = Math.max(...data, 1);
  const w = 300;
  const h = 80;
  const step = w / (data.length - 1 || 1);
  const points = data.map((v, i) => [i * step, h - (v / max) * (h - 8) - 4] as const);
  const line = points.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `0,${h} ${line} ${w},${h}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-20">
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.35" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradientId})`} points={area} />
      <polyline fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={line} />
    </svg>
  );
}

interface CardDef {
  label: string;
  value: string | number;
  icon: typeof DollarSign;
  series: number[] | undefined;
  sub: string;
  gradient: string;
  iconBg: string;
  iconColor: string;
  strokeColor: string;
  gradientId: string;
  trend: string;
}

function PlatformAnalytics() {
  const { data, isLoading } = useQuery({ queryKey: ["platform-stats"], queryFn: loadStats });

  const cards: CardDef[] = [
    {
      label: "Platform MRR",
      value: data ? `$${data.mrr.toLocaleString()}` : "—",
      icon: DollarSign,
      series: data?.businessSeries,
      sub: "Active recurring revenue",
      gradient: "from-emerald-500/10 via-emerald-500/5 to-transparent",
      iconBg: "bg-emerald-500/15",
      iconColor: "text-emerald-600 dark:text-emerald-400",
      strokeColor: "hsl(160 84% 39%)",
      gradientId: "g-mrr",
      trend: "+12.4%",
    },
    {
      label: "Active Businesses",
      value: data?.activeBusinesses ?? "—",
      icon: Building2,
      series: data?.businessSeries,
      sub: "Live tenants on platform",
      gradient: "from-violet-500/10 via-violet-500/5 to-transparent",
      iconBg: "bg-violet-500/15",
      iconColor: "text-violet-600 dark:text-violet-400",
      strokeColor: "hsl(262 83% 58%)",
      gradientId: "g-biz",
      trend: "+8.1%",
    },
    {
      label: "Pending Verification",
      value: data?.pendingVerification ?? "—",
      icon: ShieldCheck,
      series: data?.businessSeries,
      sub: "Awaiting setup or payment",
      gradient: "from-amber-500/10 via-amber-500/5 to-transparent",
      iconBg: "bg-amber-500/15",
      iconColor: "text-amber-600 dark:text-amber-400",
      strokeColor: "hsl(38 92% 50%)",
      gradientId: "g-pend",
      trend: "needs review",
    },
    {
      label: "Active System Users",
      value: data?.activeUsers ?? "—",
      icon: Users,
      series: data?.userSeries,
      sub: "Total registered users",
      gradient: "from-sky-500/10 via-sky-500/5 to-transparent",
      iconBg: "bg-sky-500/15",
      iconColor: "text-sky-600 dark:text-sky-400",
      strokeColor: "hsl(199 89% 48%)",
      gradientId: "g-usr",
      trend: "+5.3%",
    },
  ];

  return (
    <div className="relative min-h-screen">
      {/* Decorative background */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-violet-500/10 blur-3xl" />
        <div className="absolute top-20 right-0 w-96 h-96 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 w-96 h-96 rounded-full bg-emerald-500/10 blur-3xl" />
      </div>

      <div className="relative p-4 md:p-8 max-w-7xl mx-auto">
        {/* Hero header */}
        <div className="mb-8 rounded-2xl border border-border/60 bg-gradient-to-br from-violet-500/10 via-sky-500/5 to-emerald-500/10 backdrop-blur p-6 md:p-8 overflow-hidden relative">
          <div className="absolute top-4 right-4 opacity-20">
            <Sparkles className="w-24 h-24" />
          </div>
          <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-background/60 backdrop-blur border border-border/60 text-[10px] tracking-[0.2em] uppercase text-muted-foreground mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Super Admin · Executive
              </div>
              <h1 className="text-3xl md:text-4xl font-semibold tracking-tight bg-gradient-to-r from-violet-600 via-sky-600 to-emerald-600 bg-clip-text text-transparent">
                Platform Analytics
              </h1>
              <p className="text-sm text-muted-foreground mt-2 max-w-xl">
                Real-time overview of platform health, revenue, and tenant activity across all 329 workspaces.
              </p>
            </div>
            <Link to="/onboarding" className="shrink-0">
              <Button
                size="lg"
                className="group relative overflow-hidden rounded-xl border-0 text-white shadow-lg shadow-violet-500/25 hover:shadow-violet-500/40 transition-all hover:-translate-y-0.5 h-12 px-5"
                style={{ background: "linear-gradient(135deg, hsl(262 83% 58%), hsl(199 89% 48%) 60%, hsl(160 84% 39%))" }}
              >
                <span className="absolute inset-0 bg-white/0 group-hover:bg-white/10 transition-colors" />
                <Plus className="w-5 h-5 mr-2 relative" />
                <span className="relative font-semibold">Add Business</span>
              </Button>
            </Link>
          </div>

        </div>

        {/* Metric cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cards.map((card) => (
            <Card
              key={card.label}
              className={`relative overflow-hidden border-border/60 bg-gradient-to-br ${card.gradient} backdrop-blur transition-all hover:shadow-lg hover:-translate-y-0.5`}
            >
              <CardContent className="p-5">
                <div className="flex items-start justify-between">
                  <div className={`w-10 h-10 rounded-xl ${card.iconBg} flex items-center justify-center`}>
                    <card.icon className={`w-5 h-5 ${card.iconColor}`} />
                  </div>
                  <div className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground bg-background/60 backdrop-blur px-2 py-1 rounded-full border border-border/60">
                    <ArrowUpRight className="w-3 h-3" />
                    {card.trend}
                  </div>
                </div>
                <div className="mt-4 text-[11px] tracking-wide uppercase text-muted-foreground font-medium">
                  {card.label}
                </div>
                <div className="text-3xl font-semibold tracking-tight mt-1">
                  {isLoading ? "…" : card.value}
                </div>
                <div className="text-[11px] text-muted-foreground mt-1">{card.sub}</div>
                {card.series && (
                  <div className="mt-3 -mx-1">
                    <AreaChart data={card.series} gradientId={card.gradientId} stroke={card.strokeColor} />
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Velocity charts */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="overflow-hidden border-border/60 bg-gradient-to-br from-violet-500/5 via-card to-card backdrop-blur">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-violet-500/15 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  </div>
                  <h3 className="text-sm font-semibold">Business registration velocity</h3>
                </div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">14d</span>
              </div>
              <p className="text-xs text-muted-foreground mb-4">New business sign-ups per day</p>
              <AreaChart data={data?.businessSeries ?? []} gradientId="g-vel-biz" stroke="hsl(262 83% 58%)" />
            </CardContent>
          </Card>

          <Card className="overflow-hidden border-border/60 bg-gradient-to-br from-sky-500/5 via-card to-card backdrop-blur">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-sky-500/15 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  </div>
                  <h3 className="text-sm font-semibold">User signup velocity</h3>
                </div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">14d</span>
              </div>
              <p className="text-xs text-muted-foreground mb-4">New user accounts per day</p>
              <AreaChart data={data?.userSeries ?? []} gradientId="g-vel-usr" stroke="hsl(199 89% 48%)" />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
