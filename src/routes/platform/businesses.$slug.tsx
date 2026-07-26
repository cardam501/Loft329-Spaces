import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatusBadge } from "@/components/platform/StatusBadge";
import { BrandingAssetsTab } from "@/components/platform/BrandingAssetsTab";
import { PricingHistoryTab } from "@/components/platform/PricingHistoryTab";
import { useTenant, type TenantStatus } from "@/lib/tenant-context";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Building2,
  Globe,
  Calendar,
  Package,
  Layers,
  LogIn,
  ExternalLink,
  Sparkles,
  Check,
  X,
  Palette,
  FileSignature,
  Clock,
  History,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useState, useEffect } from "react";

export const Route = createFileRoute("/platform/businesses/$slug")({
  component: BusinessOverview,
});

const FEATURE_LABELS: Record<string, string> = {
  memberships: "Memberships",
  bookings: "Bookings",
  events: "Events",
  chat: "Chat",
  payments: "Payments",
  notifications: "Notifications",
  staff: "Staff",
  approvals: "Approvals",
};

interface BizRow {
  id: string;
  slug: string;
  name: string;
  subdomain: string | null;
  custom_domain: string | null;
  status: string;
  package_id: string | null;
  branding: {
    logo_url?: string | null;
    banner_url?: string | null;
    primary_color?: string;
    secondary_color?: string;
    surface_bg?: string;
    tagline?: string;
    industry_template?: string;
    concierge_setup?: boolean;
    billing?: { last4?: string; zip?: string; mrr?: number };
    stripe_connect?: { connected?: boolean };
  } | null;
  feature_overrides: Record<string, boolean> | null;
  custom_price_monthly: number | null;
  custom_price_annual: number | null;
  custom_notes: string | null;
  agreement_status: "pending" | "accepted";
  agreement_accepted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PackageRow {
  id: string;
  name: string;
  slug: string;
  price_monthly: number;
  price_annual: number;
}

function BusinessOverview() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  const { impersonate } = useTenant();

  const businessQ = useQuery({
    queryKey: ["platform-business", slug],
    queryFn: async (): Promise<BizRow | null> => {
      const { data, error } = await supabase
        .from("businesses")
        .select(
          "id, slug, name, subdomain, custom_domain, status, package_id, branding, feature_overrides, custom_price_monthly, custom_price_annual, custom_notes, agreement_status, agreement_accepted_at, created_at, updated_at",
        )
        .eq("slug", slug)
        .single();
      if (error) throw error;
      return data as unknown as BizRow | null;
    },
  });

  const packagesQ = useQuery({
    queryKey: ["platform-packages-list"],
    queryFn: async (): Promise<PackageRow[]> => {
      const { data } = await supabase.from("platform_packages").select("id, name, slug, price_monthly, price_annual").order("sort_order");
      return (data ?? []) as PackageRow[];
    },
  });

  const b = businessQ.data;
  const pkg = packagesQ.data?.find((p) => p.id === b?.package_id);

  const primary = b?.branding?.primary_color ?? "#7c3aed";
  const secondary = b?.branding?.secondary_color ?? "#0ea5e9";

  const doImpersonate = () => {
    if (!b) return;
    impersonate({
      business_id: b.id,
      name: b.name,
      subdomain: b.subdomain ?? b.slug,
      custom_domain: b.custom_domain,
      status: b.status as TenantStatus,
      branding: {
        logo_url: b.branding?.logo_url ?? null,
        banner_url: (b.branding as { banner_url?: string | null } | null)?.banner_url ?? null,
        primary_color: primary,
        secondary_color: secondary,
        surface_bg: b.branding?.surface_bg ?? "#f5f3ee",
        tagline: b.branding?.tagline ?? "",
      },

    });
    toast.success(`Now impersonating ${b.name}`);
    navigate({ to: "/dashboard" });
  };

  if (businessQ.isLoading) {
    return (
      <div className="p-4 md:p-8 max-w-7xl mx-auto">
        <div className="animate-pulse space-y-4">
          <div className="h-48 rounded-2xl bg-muted" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="h-32 rounded-xl bg-muted" />
            <div className="h-32 rounded-xl bg-muted" />
            <div className="h-32 rounded-xl bg-muted" />
          </div>
        </div>
      </div>
    );
  }

  if (!b) {
    return (
      <div className="p-4 md:p-8 max-w-7xl mx-auto">
        <Card className="border-border/60">
          <CardContent className="p-10 text-center">
            <Building2 className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <h2 className="text-lg font-semibold">Business not found</h2>
            <p className="text-sm text-muted-foreground mt-1">
              No business matches the slug <code className="text-xs bg-muted px-1 rounded">{slug}</code>.
            </p>
            <Button variant="outline" className="mt-4" asChild>
              <Link to="/platform/businesses">
                <ArrowLeft className="w-4 h-4 mr-1" /> Back to Businesses
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const featureKeys = Object.entries(b.feature_overrides ?? {})
    .filter(([, v]) => v)
    .map(([k]) => k);

  const domain = b.custom_domain ?? `${b.subdomain ?? b.slug}.329.app`;

  return (
    <div className="relative min-h-screen">
      {/* Decorative background */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full opacity-20 blur-3xl" style={{ background: primary }} />
        <div className="absolute top-40 -left-20 w-72 h-72 rounded-full opacity-15 blur-3xl" style={{ background: secondary }} />
      </div>

      <div className="relative p-4 md:p-8 max-w-7xl mx-auto space-y-6">
        {/* Back link */}
        <Link
          to="/platform/businesses"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Businesses
        </Link>

        {/* Hero header */}
        <div
          className="rounded-2xl border border-border/60 backdrop-blur p-6 md:p-8 overflow-hidden relative"
          style={{
            background: `linear-gradient(135deg, ${primary}12, ${secondary}08, transparent)`,
          }}
        >
          <div className="absolute top-4 right-4 opacity-20">
            <Sparkles className="w-20 h-20" style={{ color: primary }} />
          </div>
          <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div className="flex items-start gap-4">
              <div
                className="w-16 h-16 rounded-2xl shrink-0 flex items-center justify-center text-xl font-bold shadow-lg"
                style={{
                  background: `linear-gradient(135deg, ${primary}, ${secondary})`,
                  color: "#ffffff",
                }}
              >
                {b.name.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="inline-flex items-center gap-2 text-[10px] tracking-[0.2em] uppercase text-muted-foreground mb-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {b.status === "Active" ? "Live" : b.status}
                </div>
                <h1 className="text-2xl md:text-3xl font-semibold tracking-tight">{b.name}</h1>
                <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  <a
                    href={`https://${domain}`}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-foreground hover:underline underline-offset-4"
                  >
                    {domain}
                  </a>
                  <ExternalLink className="w-3 h-3 opacity-60" />
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="outline" onClick={doImpersonate}>
                <LogIn className="w-4 h-4 mr-1.5" /> Impersonate
              </Button>
            </div>
          </div>
        </div>

        <Tabs defaultValue="overview" className="w-full">
          <TabsList>
            <TabsTrigger value="overview">
              <Layers className="w-4 h-4 mr-1.5" /> Overview
            </TabsTrigger>
            <TabsTrigger value="agreement">
              <FileSignature className="w-4 h-4 mr-1.5" /> Agreement & Pricing
            </TabsTrigger>
            <TabsTrigger value="branding">
              <Palette className="w-4 h-4 mr-1.5" /> Branding & Assets
            </TabsTrigger>
            <TabsTrigger value="history">
              <History className="w-4 h-4 mr-1.5" /> Pricing History
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-6 mt-4">
            {/* Info grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <InfoCard
                icon={StatusBadgeIcon}
                label="Status"
                value={<StatusBadge status={b.status} />}
                color={primary}
              />
              <InfoCard
                icon={Globe}
                label="Subdomain"
                value={b.subdomain ?? b.slug}
                color={secondary}
              />
              <InfoCard
                icon={Package}
                label="Package"
                value={pkg?.name ?? "No package"}
                color={primary}
              />
              <InfoCard
                icon={Calendar}
                label="Created"
                value={new Date(b.created_at).toLocaleDateString()}
                color={secondary}
              />
            </div>

            {/* Branding & Features */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Branding preview */}
              <Card className="border-border/60 overflow-hidden">
                <CardContent className="p-6">
                  <h3 className="text-sm font-semibold flex items-center gap-2 mb-4">
                    <Sparkles className="w-4 h-4 text-violet-500" />
                    Branding
                  </h3>
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg shadow-sm" style={{ background: primary }} />
                      <div>
                        <div className="text-xs text-muted-foreground">Primary</div>
                        <div className="text-sm font-mono">{primary}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg shadow-sm" style={{ background: secondary }} />
                      <div>
                        <div className="text-xs text-muted-foreground">Secondary</div>
                        <div className="text-sm font-mono">{secondary}</div>
                      </div>
                    </div>
                    {b.branding?.logo_url && (
                      <div className="flex items-center gap-3">
                        <img src={b.branding.logo_url} alt="Logo" className="w-10 h-10 rounded-lg object-cover shadow-sm" />
                        <div className="text-xs text-muted-foreground">Logo</div>
                      </div>
                    )}
                    <div
                      className="h-24 rounded-xl flex items-center justify-center text-sm font-medium shadow-sm"
                      style={{ background: `linear-gradient(135deg, ${primary}, ${secondary})`, color: "#ffffff" }}
                    >
                      Brand Gradient Preview
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Features */}
              <Card className="border-border/60 overflow-hidden">
                <CardContent className="p-6">
                  <h3 className="text-sm font-semibold flex items-center gap-2 mb-4">
                    <Layers className="w-4 h-4 text-sky-500" />
                    Enabled Modules
                  </h3>
                  {featureKeys.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No modules enabled.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {featureKeys.map((key) => (
                        <div key={key} className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span className="text-sm">{FEATURE_LABELS[key] ?? key}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Billing snapshot */}
            {(b.branding?.billing?.mrr || b.branding?.stripe_connect?.connected || b.branding?.concierge_setup) && (
              <Card className="border-border/60 overflow-hidden">
                <CardContent className="p-6">
                  <h3 className="text-sm font-semibold flex items-center gap-2 mb-4">
                    <Building2 className="w-4 h-4 text-amber-500" />
                    Billing Snapshot
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {b.branding?.billing?.mrr !== undefined && (
                      <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
                        <div className="text-[11px] uppercase tracking-wider text-muted-foreground">MRR</div>
                        <div className="text-xl font-semibold mt-1">${b.branding.billing.mrr}</div>
                      </div>
                    )}
                    {b.branding?.billing?.last4 && (
                      <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
                        <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Card</div>
                        <div className="text-xl font-semibold mt-1">•••• {b.branding.billing.last4}</div>
                      </div>
                    )}
                    <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Stripe</div>
                      <div className="flex items-center gap-1.5 mt-1">
                        {b.branding?.stripe_connect?.connected ? (
                          <>
                            <Check className="w-4 h-4 text-emerald-500" />
                            <span className="text-sm font-medium">Connected</span>
                          </>
                        ) : (
                          <>
                            <X className="w-4 h-4 text-muted-foreground" />
                            <span className="text-sm text-muted-foreground">Not connected</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="agreement" className="mt-4">
            <AgreementPricingTab business={b} pkg={pkg ?? null} onSaved={() => businessQ.refetch()} />
          </TabsContent>

          <TabsContent value="branding" className="mt-4">
            <BrandingAssetsTab
              businessId={b.id}
              initialBranding={b.branding}
              initialCustomDomain={b.custom_domain}
              onSaved={() => businessQ.refetch()}
            />
          </TabsContent>

          <TabsContent value="history" className="mt-4">
            <PricingHistoryTab businessId={b.id} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}


function InfoCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  color: string;
}) {
  return (
    <Card className="border-border/60 overflow-hidden transition-all hover:shadow-md hover:-translate-y-0.5">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-2">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: `${color}18`, color }}
          >
            <Icon className="w-4 h-4" />
          </div>
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">{label}</span>
        </div>
        <div className="mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}

function StatusBadgeIcon({ className }: { className?: string }) {
  return <Building2 className={cn("w-4 h-4", className)} />;
}

function AgreementPricingTab({
  business,
  pkg,
  onSaved,
}: {
  business: BizRow;
  pkg: PackageRow | null;
  onSaved: () => void;
}) {
  const [monthly, setMonthly] = useState<string>(
    business.custom_price_monthly != null ? String(business.custom_price_monthly) : "",
  );
  const [annual, setAnnual] = useState<string>(
    business.custom_price_annual != null ? String(business.custom_price_annual) : "",
  );
  const [notes, setNotes] = useState<string>(business.custom_notes ?? "");
  const [status, setStatus] = useState<"pending" | "accepted">(business.agreement_status);
  const [acceptedAt, setAcceptedAt] = useState<string | null>(business.agreement_accepted_at);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMonthly(business.custom_price_monthly != null ? String(business.custom_price_monthly) : "");
    setAnnual(business.custom_price_annual != null ? String(business.custom_price_annual) : "");
    setNotes(business.custom_notes ?? "");
    setStatus(business.agreement_status);
    setAcceptedAt(business.agreement_accepted_at);
  }, [business.id, business.custom_price_monthly, business.custom_price_annual, business.custom_notes, business.agreement_status, business.agreement_accepted_at]);

  const effectiveMonthly =
    monthly !== "" ? Number(monthly) : (pkg?.price_monthly ?? 0);
  const effectiveAnnual =
    annual !== "" ? Number(annual) : (pkg?.price_annual ?? 0);

  const save = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        custom_price_monthly: monthly === "" ? null : Number(monthly),
        custom_price_annual: annual === "" ? null : Number(annual),
        custom_notes: notes.trim() || null,
      };
      const { error } = await supabase
        .from("businesses")
        .update(payload as never)
        .eq("id", business.id);
      if (error) throw error;
      toast.success("Agreement saved");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const toggleAgreement = async () => {
    const next = status === "accepted" ? "pending" : "accepted";
    const nextAt = next === "accepted" ? new Date().toISOString() : null;
    setSaving(true);
    try {
      const { error } = await supabase
        .from("businesses")
        .update({
          agreement_status: next,
          agreement_accepted_at: nextAt,
          agreement_updated_at: new Date().toISOString(),
        } as never)
        .eq("id", business.id);
      if (error) throw error;
      setStatus(next);
      setAcceptedAt(nextAt);
      toast.success(next === "accepted" ? "Agreement marked accepted" : "Agreement reset to pending");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <Card className="lg:col-span-2 border-border/60">
        <CardContent className="p-6 space-y-5">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <FileSignature className="w-4 h-4 text-violet-500" /> Custom pricing override
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Leave a field blank to inherit the package price
              {pkg ? ` (${pkg.name}: $${pkg.price_monthly}/mo · $${pkg.price_annual}/yr)` : ""}.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <Label>Monthly price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={monthly}
                onChange={(e) => setMonthly(e.target.value)}
                placeholder={pkg ? String(pkg.price_monthly) : "0"}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Annual price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={annual}
                onChange={(e) => setAnnual(e.target.value)}
                placeholder={pkg ? String(pkg.price_annual) : "0"}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Contract notes</Label>
            <Textarea
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Custom terms, discount rationale, contract reference…"
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-4 py-3">
            <div>
              <div className="text-xs text-muted-foreground">Effective rate</div>
              <div className="text-sm font-medium">
                ${effectiveMonthly.toLocaleString()}/mo · ${effectiveAnnual.toLocaleString()}/yr
              </div>
            </div>
            <Button onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/60">
        <CardContent className="p-6 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <FileSignature className="w-4 h-4 text-amber-500" /> Agreement tracking
          </h3>
          <div className="flex items-center gap-2">
            {status === "accepted" ? (
              <Badge className="bg-emerald-500 hover:bg-emerald-500 text-white">
                <Check className="w-3 h-3 mr-1" /> Agreement Accepted
              </Badge>
            ) : (
              <Badge variant="outline" className="border-amber-500 text-amber-600">
                <Clock className="w-3 h-3 mr-1" /> Pending Sign-off
              </Badge>
            )}
          </div>
          {acceptedAt && (
            <div className="text-xs text-muted-foreground">
              Accepted on {new Date(acceptedAt).toLocaleString()}
            </div>
          )}
          <Button
            variant={status === "accepted" ? "outline" : "default"}
            className="w-full"
            onClick={toggleAgreement}
            disabled={saving}
          >
            {status === "accepted" ? "Mark as pending" : "Mark as accepted"}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            Modules and features remain gated by the ModuleGuard until the assigned package and
            per-business overrides include them.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
