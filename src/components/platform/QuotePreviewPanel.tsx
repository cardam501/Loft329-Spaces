import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calculator, FileDown, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";

type Feature = {
  key: string;
  label: string;
  description: string | null;
  sort_order: number;
  price_monthly: number;
  price_annual: number;
};

type PackageRow = {
  id: string;
  slug: string;
  name: string;
  price_monthly: number;
  price_annual: number;
  is_active: boolean;
};

type PackageFeature = { package_id: string; feature_key: string; enabled: boolean };
type Cycle = "monthly" | "annual";

function fmt(n: number) {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

export function QuotePreviewPanel() {
  const [features, setFeatures] = useState<Feature[]>([]);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [matrix, setMatrix] = useState<PackageFeature[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [cycle, setCycle] = useState<Cycle>("monthly");
  const [discountPct, setDiscountPct] = useState<string>("0");
  const [comparePkgId, setComparePkgId] = useState<string>("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [f, p, m] = await Promise.all([
        supabase
          .from("platform_features")
          .select("key,label,description,sort_order,price_monthly,price_annual")
          .order("sort_order"),
        supabase
          .from("platform_packages")
          .select("id,slug,name,price_monthly,price_annual,is_active")
          .eq("is_active", true)
          .order("sort_order"),
        supabase.from("package_features").select("package_id,feature_key,enabled"),
      ]);
      const feats = (f.data ?? []) as Feature[];
      setFeatures(feats);
      setPackages((p.data ?? []) as PackageRow[]);
      setMatrix((m.data ?? []) as PackageFeature[]);
      // Default: all modules enabled
      const init: Record<string, boolean> = {};
      for (const row of feats) init[row.key] = true;
      setSelected(init);
      setLoading(false);
    })();
  }, []);

  const rate = (f: Feature) => (cycle === "monthly" ? f.price_monthly : f.price_annual) || 0;

  const contributors = useMemo(
    () => features.filter((f) => selected[f.key]),
    [features, selected],
  );

  const subtotal = useMemo(
    () => contributors.reduce((sum, f) => sum + rate(f), 0),
    [contributors, cycle],
  );

  const discount = Math.max(0, Math.min(100, Number(discountPct) || 0));
  const discountAmount = subtotal * (discount / 100);
  const total = Math.max(0, subtotal - discountAmount);

  // Compare against selected package
  const comparePkg = packages.find((p) => p.id === comparePkgId) ?? null;
  const packageTotal = comparePkg
    ? (cycle === "monthly" ? comparePkg.price_monthly : comparePkg.price_annual) || 0
    : 0;
  const packageIncludedKeys = new Set(
    matrix.filter((r) => r.package_id === comparePkgId && r.enabled).map((r) => r.feature_key),
  );
  const delta = comparePkg ? total - packageTotal : 0;

  function toggle(key: string, v: boolean) {
    setSelected((s) => ({ ...s, [key]: v }));
  }
  function selectAll(v: boolean) {
    const next: Record<string, boolean> = {};
    for (const f of features) next[f.key] = v;
    setSelected(next);
  }
  function loadFromPackage() {
    if (!comparePkg) return;
    const next: Record<string, boolean> = {};
    for (const f of features) next[f.key] = packageIncludedKeys.has(f.key);
    setSelected(next);
  }

  const maxContribution = contributors.reduce((max, f) => Math.max(max, rate(f)), 0);

  function exportPdf() {
    const cycleLabel = cycle === "monthly" ? "/mo" : "/yr";
    const rows = features
      .map((f) => {
        const on = !!selected[f.key];
        const r = rate(f);
        const share = on && subtotal > 0 ? ((r / subtotal) * 100).toFixed(1) + "%" : "—";
        const inPackage = comparePkg ? packageIncludedKeys.has(f.key) : null;
        const badge =
          inPackage === true
            ? '<span class="badge badge-pkg">In package</span>'
            : inPackage === false && on
              ? '<span class="badge badge-addon">Add-on</span>'
              : "";
        return `
          <tr class="${on ? "" : "muted"}">
            <td>${on ? "✓" : "○"}</td>
            <td><strong>${escapeHtml(f.label)}</strong> ${badge}${
              f.description ? `<div class="desc">${escapeHtml(f.description)}</div>` : ""
            }</td>
            <td class="num">${fmt(r)}</td>
            <td class="num">${share}</td>
          </tr>`;
      })
      .join("");

    const compareBlock = comparePkg
      ? `
        <div class="card">
          <div class="card-title">Vs. ${escapeHtml(comparePkg.name)}</div>
          <div class="row"><span>Package price</span><span class="num">${fmt(packageTotal)}</span></div>
          <div class="row"><span>Custom quote</span><span class="num">${fmt(total)}</span></div>
          <div class="row total"><span>Difference</span><span class="num">${delta >= 0 ? "+" : "−"}${fmt(Math.abs(delta))}</span></div>
        </div>`
      : "";

    const html = `<!doctype html><html><head><meta charset="utf-8"/>
      <title>Custom Quote Summary</title>
      <style>
        * { box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111; margin: 32px; }
        h1 { font-size: 20px; margin: 0 0 4px; }
        .meta { color: #666; font-size: 12px; margin-bottom: 20px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px; }
        th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
        th { background: #f9fafb; text-transform: uppercase; font-size: 10px; letter-spacing: 0.05em; color: #6b7280; }
        td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
        tr.muted td { color: #9ca3af; }
        .desc { color: #6b7280; font-size: 11px; margin-top: 2px; }
        .badge { display: inline-block; font-size: 9px; padding: 1px 6px; border-radius: 999px; border: 1px solid #d1d5db; margin-left: 6px; vertical-align: middle; }
        .badge-pkg { border-color: #9ca3af; color: #374151; }
        .badge-addon { border-color: #f59e0b; color: #b45309; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; }
        .card-title { text-transform: uppercase; font-size: 10px; letter-spacing: 0.05em; color: #6b7280; margin-bottom: 8px; }
        .row { display: flex; justify-content: space-between; font-size: 13px; padding: 4px 0; }
        .row.total { border-top: 1px solid #e5e7eb; margin-top: 6px; padding-top: 8px; font-weight: 600; font-size: 15px; }
        .num { font-variant-numeric: tabular-nums; }
        @media print { body { margin: 16mm; } .no-print { display: none; } }
        .actions { margin-bottom: 16px; }
        button { padding: 8px 14px; font-size: 13px; border: 1px solid #d1d5db; background: #111; color: #fff; border-radius: 6px; cursor: pointer; }
      </style></head><body>
      <div class="actions no-print"><button onclick="window.print()">Print / Save as PDF</button></div>
      <h1>Custom Quote Summary</h1>
      <div class="meta">Generated ${new Date().toLocaleString()} · Billing cycle: ${cycle === "monthly" ? "Monthly" : "Annual"}</div>
      <table>
        <thead><tr><th>Incl.</th><th>Module</th><th class="num">Rate (${cycleLabel})</th><th class="num">Share</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="grid">
        <div class="card">
          <div class="card-title">Quote breakdown</div>
          <div class="row"><span>Subtotal (${contributors.length} module${contributors.length === 1 ? "" : "s"})</span><span class="num">${fmt(subtotal)}</span></div>
          ${discount > 0 ? `<div class="row"><span>Discount (${discount}%)</span><span class="num">−${fmt(discountAmount)}</span></div>` : ""}
          <div class="row total"><span>Custom total ${cycleLabel}</span><span class="num">${fmt(total)}</span></div>
        </div>
        ${compareBlock}
      </div>
      <script>window.addEventListener('load', () => setTimeout(() => window.print(), 300));<\/script>
      </body></html>`;

    const w = window.open("", "_blank", "width=900,height=1000");
    if (!w) return;
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <Calculator className="w-4 h-4" /> Custom Quote Preview
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Toggle modules to recalculate a custom quote from the module base rates. Each
            contributing module is highlighted below with its share of the total.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Select value={cycle} onValueChange={(v) => setCycle(v as Cycle)}>
            <SelectTrigger className="w-32 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="monthly">Monthly</SelectItem>
              <SelectItem value="annual">Annual</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={exportPdf}
            disabled={loading || contributors.length === 0}
            className="h-9"
          >
            <FileDown className="w-3.5 h-3.5 mr-1.5" /> Export PDF
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="text-sm text-muted-foreground py-4">Loading…</div>
        ) : features.length === 0 ? (
          <div className="text-sm text-muted-foreground py-4">
            No modules defined — set module base pricing above first.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1.5">
                <Label className="text-xs">Compare with package</Label>
                <Select value={comparePkgId} onValueChange={setComparePkgId}>
                  <SelectTrigger className="w-56 h-9 text-xs">
                    <SelectValue placeholder="No comparison" />
                  </SelectTrigger>
                  <SelectContent>
                    {packages.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Discount %</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={discountPct}
                  onChange={(e) => setDiscountPct(e.target.value)}
                  className="w-28 h-9"
                />
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={loadFromPackage}
                  disabled={!comparePkg}
                >
                  Load from package
                </Button>
                <Button variant="ghost" size="sm" onClick={() => selectAll(true)}>
                  All on
                </Button>
                <Button variant="ghost" size="sm" onClick={() => selectAll(false)}>
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Clear
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Include</th>
                    <th className="text-left px-3 py-2 font-medium">Module</th>
                    <th className="text-right px-3 py-2 font-medium w-32">
                      Rate ({cycle === "monthly" ? "/mo" : "/yr"})
                    </th>
                    <th className="text-right px-3 py-2 font-medium w-24">Share</th>
                    <th className="px-3 py-2 font-medium w-48">Contribution</th>
                  </tr>
                </thead>
                <tbody>
                  {features.map((f) => {
                    const on = !!selected[f.key];
                    const r = rate(f);
                    const share = on && subtotal > 0 ? (r / subtotal) * 100 : 0;
                    const barWidth = maxContribution > 0 ? (r / maxContribution) * 100 : 0;
                    const inPackage = comparePkg ? packageIncludedKeys.has(f.key) : null;
                    return (
                      <tr
                        key={f.key}
                        className={`border-t transition-colors ${on ? "bg-emerald-50/40" : "opacity-60"}`}
                      >
                        <td className="px-3 py-2">
                          <Switch checked={on} onCheckedChange={(v) => toggle(f.key, v)} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{f.label}</span>
                            {inPackage === true && (
                              <Badge variant="outline" className="text-[9px]">
                                In package
                              </Badge>
                            )}
                            {inPackage === false && on && (
                              <Badge
                                variant="outline"
                                className="text-[9px] text-amber-700 border-amber-400"
                              >
                                Add-on
                              </Badge>
                            )}
                          </div>
                          {f.description && (
                            <div className="text-xs text-muted-foreground">{f.description}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmt(r)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-xs text-muted-foreground">
                          {on ? `${share.toFixed(1)}%` : "—"}
                        </td>
                        <td className="px-3 py-2">
                          {on ? (
                            <div className="h-2 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 transition-all"
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          ) : (
                            <div className="h-2" />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border p-4 space-y-2">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">
                  Quote breakdown
                </div>
                <div className="flex justify-between text-sm">
                  <span>
                    Subtotal ({contributors.length} module{contributors.length === 1 ? "" : "s"})
                  </span>
                  <span className="tabular-nums">{fmt(subtotal)}</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-sm text-emerald-700">
                    <span>Discount ({discount}%)</span>
                    <span className="tabular-nums">−{fmt(discountAmount)}</span>
                  </div>
                )}
                <div className="border-t pt-2 flex justify-between items-baseline">
                  <span className="text-sm font-medium">Custom total</span>
                  <span className="text-xl font-semibold tabular-nums">
                    {fmt(total)}
                    <span className="text-xs text-muted-foreground ml-1">
                      /{cycle === "monthly" ? "mo" : "yr"}
                    </span>
                  </span>
                </div>
              </div>

              {comparePkg && (
                <div className="rounded-lg border p-4 space-y-2">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">
                    Vs. {comparePkg.name}
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Package price</span>
                    <span className="tabular-nums">{fmt(packageTotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Custom quote</span>
                    <span className="tabular-nums">{fmt(total)}</span>
                  </div>
                  <div
                    className={`border-t pt-2 flex justify-between items-center ${
                      delta > 0 ? "text-amber-700" : delta < 0 ? "text-emerald-700" : ""
                    }`}
                  >
                    <span className="text-sm font-medium flex items-center gap-1.5">
                      {delta > 0 ? (
                        <TrendingUp className="w-4 h-4" />
                      ) : delta < 0 ? (
                        <TrendingDown className="w-4 h-4" />
                      ) : null}
                      Difference
                    </span>
                    <span className="text-lg font-semibold tabular-nums">
                      {delta >= 0 ? "+" : "−"}
                      {fmt(Math.abs(delta))}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
