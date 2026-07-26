import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  History,
  Package,
  Sparkles,
  Undo2,
  FileSignature,
  RefreshCw,
  ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

type HistoryRow = {
  id: string;
  business_id: string;
  package_id: string | null;
  package_name_snapshot: string | null;
  package_price_monthly: number | null;
  package_price_annual: number | null;
  custom_price_monthly: number | null;
  custom_price_annual: number | null;
  effective_price_monthly: number | null;
  effective_price_annual: number | null;
  change_type:
    | "initial"
    | "package_assigned"
    | "package_changed"
    | "package_price_updated"
    | "custom_override"
    | "override_cleared"
    | "agreement_update";
  source: "package_default" | "custom_override" | "mixed";
  notes: string | null;
  effective_from: string;
  created_at: string;
};

const CHANGE_META: Record<
  HistoryRow["change_type"],
  { label: string; icon: React.ComponentType<{ className?: string }>; color: string }
> = {
  initial: { label: "Initial pricing", icon: Sparkles, color: "#6366f1" },
  package_assigned: { label: "Package assigned", icon: Package, color: "#10b981" },
  package_changed: { label: "Package switched", icon: ArrowRight, color: "#0ea5e9" },
  package_price_updated: { label: "Package price updated", icon: RefreshCw, color: "#f59e0b" },
  custom_override: { label: "Custom override applied", icon: FileSignature, color: "#8b5cf6" },
  override_cleared: { label: "Override cleared", icon: Undo2, color: "#64748b" },
  agreement_update: { label: "Agreement updated", icon: FileSignature, color: "#ec4899" },
};

const SOURCE_META: Record<HistoryRow["source"], { label: string; className: string }> = {
  package_default: {
    label: "Package default",
    className: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  },
  custom_override: {
    label: "Custom override",
    className: "border-violet-500/40 text-violet-600 dark:text-violet-400",
  },
  mixed: {
    label: "Mixed",
    className: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  },
};

function money(v: number | null | undefined) {
  if (v === null || v === undefined) return "—";
  return `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function PricingHistoryTab({ businessId }: { businessId: string }) {
  const q = useQuery({
    queryKey: ["pricing-history", businessId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pricing_history")
        .select("*")
        .eq("business_id", businessId)
        .order("effective_from", { ascending: false });
      if (error) throw error;
      return (data ?? []) as HistoryRow[];
    },
  });

  if (q.isLoading) {
    return (
      <Card className="border-border/60">
        <CardContent className="p-6 text-sm text-muted-foreground">Loading history…</CardContent>
      </Card>
    );
  }

  if (q.error) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="p-6 text-sm text-destructive">
          Failed to load pricing history.
        </CardContent>
      </Card>
    );
  }

  const rows = q.data ?? [];

  if (rows.length === 0) {
    return (
      <Card className="border-border/60">
        <CardContent className="p-8 text-center">
          <History className="w-8 h-8 mx-auto mb-3 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            No pricing changes recorded yet. Assign a package or set custom pricing to start the timeline.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/60">
      <CardContent className="p-6">
        <div className="flex items-center gap-2 mb-5">
          <History className="w-4 h-4 text-indigo-500" />
          <h3 className="text-sm font-semibold">Pricing Timeline</h3>
          <span className="text-xs text-muted-foreground">
            {rows.length} {rows.length === 1 ? "entry" : "entries"}
          </span>
        </div>

        <ol className="relative border-l border-border/60 ml-3 space-y-6">
          {rows.map((row) => {
            const meta = CHANGE_META[row.change_type];
            const src = SOURCE_META[row.source];
            const Icon = meta.icon;
            const prev = rows[rows.indexOf(row) + 1];
            const deltaMonthly =
              prev && prev.effective_price_monthly != null && row.effective_price_monthly != null
                ? Number(row.effective_price_monthly) - Number(prev.effective_price_monthly)
                : null;

            return (
              <li key={row.id} className="pl-6 relative">
                <span
                  className="absolute -left-[13px] top-1 flex h-6 w-6 items-center justify-center rounded-full ring-4 ring-background"
                  style={{ background: `${meta.color}22`, color: meta.color }}
                >
                  <Icon className="w-3 h-3" />
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{meta.label}</span>
                  <Badge variant="outline" className={cn("text-[10px]", src.className)}>
                    {src.label}
                  </Badge>
                  <span className="text-xs text-muted-foreground ml-auto">
                    {new Date(row.effective_from).toLocaleString()}
                  </span>
                </div>

                {row.package_name_snapshot && (
                  <div className="text-xs text-muted-foreground mt-1">
                    Package: <span className="font-medium">{row.package_name_snapshot}</span>
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-md border bg-muted/20 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Monthly
                    </div>
                    <div className="text-sm font-semibold">
                      {money(row.effective_price_monthly)}
                    </div>
                    {row.custom_price_monthly != null &&
                      row.package_price_monthly != null &&
                      Number(row.custom_price_monthly) !== Number(row.package_price_monthly) && (
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          package {money(row.package_price_monthly)} · override{" "}
                          {money(row.custom_price_monthly)}
                        </div>
                      )}
                  </div>
                  <div className="rounded-md border bg-muted/20 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Annual
                    </div>
                    <div className="text-sm font-semibold">
                      {money(row.effective_price_annual)}
                    </div>
                    {row.custom_price_annual != null &&
                      row.package_price_annual != null &&
                      Number(row.custom_price_annual) !== Number(row.package_price_annual) && (
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          package {money(row.package_price_annual)} · override{" "}
                          {money(row.custom_price_annual)}
                        </div>
                      )}
                  </div>
                </div>

                {deltaMonthly !== null && deltaMonthly !== 0 && (
                  <div
                    className={cn(
                      "text-[11px] mt-2 font-medium",
                      deltaMonthly > 0 ? "text-emerald-600" : "text-rose-600",
                    )}
                  >
                    {deltaMonthly > 0 ? "▲" : "▼"} {money(Math.abs(deltaMonthly))} vs previous monthly
                  </div>
                )}

                {row.notes && (
                  <p className="text-xs text-muted-foreground mt-2 italic">{row.notes}</p>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
