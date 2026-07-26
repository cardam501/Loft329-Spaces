import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Save, RotateCcw } from "lucide-react";
import { toast } from "sonner";

type Feature = {
  key: string;
  label: string;
  description: string | null;
  sort_order: number;
  price_monthly: number;
  price_annual: number;
};

type Draft = Record<string, { price_monthly: string; price_annual: string }>;

function makeDraft(rows: Feature[]): Draft {
  const d: Draft = {};
  for (const r of rows) {
    d[r.key] = {
      price_monthly: String(r.price_monthly ?? 0),
      price_annual: String(r.price_annual ?? 0),
    };
  }
  return d;
}

export function ModulePricingPanel() {
  const [features, setFeatures] = useState<Feature[]>([]);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    const { data, error } = await supabase
      .from("platform_features")
      .select("key,label,description,sort_order,price_monthly,price_annual")
      .order("sort_order");
    if (error) {
      toast.error(error.message);
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as Feature[];
    setFeatures(rows);
    setDraft(makeDraft(rows));
    setLoading(false);
  }
  useEffect(() => { void load(); }, []);

  const dirtyKeys = features
    .filter((f) => {
      const d = draft[f.key];
      if (!d) return false;
      return Number(d.price_monthly) !== Number(f.price_monthly)
        || Number(d.price_annual) !== Number(f.price_annual);
    })
    .map((f) => f.key);

  function update(key: string, field: "price_monthly" | "price_annual", value: string) {
    setDraft((d) => ({ ...d, [key]: { ...d[key], [field]: value } }));
  }

  function reset() {
    setDraft(makeDraft(features));
  }

  async function save() {
    if (dirtyKeys.length === 0) return;
    setSaving(true);
    try {
      for (const key of dirtyKeys) {
        const d = draft[key];
        const monthly = Number(d.price_monthly);
        const annual = Number(d.price_annual);
        if (!Number.isFinite(monthly) || !Number.isFinite(annual) || monthly < 0 || annual < 0) {
          throw new Error(`Invalid price for ${key}`);
        }
        const { error } = await supabase
          .from("platform_features")
          .update({ price_monthly: monthly, price_annual: annual })
          .eq("key", key);
        if (error) throw error;
      }
      toast.success(`Saved ${dirtyKeys.length} module price update${dirtyKeys.length === 1 ? "" : "s"}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save module pricing");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Module Base Pricing</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Standalone monthly and annual rate for each individual module. These base rates feed new-business creation and custom quote calculations. Overall package pricing (below) remains unchanged.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {dirtyKeys.length > 0 && (
            <Badge variant="outline" className="text-amber-600 border-amber-500/50 bg-amber-50">
              {dirtyKeys.length} unsaved
            </Badge>
          )}
          <Button variant="ghost" size="sm" onClick={reset} disabled={dirtyKeys.length === 0 || saving}>
            <RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Reset
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={dirtyKeys.length === 0 || saving}>
            <Save className="w-3.5 h-3.5 mr-1.5" />
            {saving ? "Saving…" : "Save Module Pricing"}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-muted-foreground py-4">Loading modules…</div>
        ) : features.length === 0 ? (
          <div className="text-sm text-muted-foreground py-4">No modules defined.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase text-muted-foreground">
                  <th className="text-left p-2">Module</th>
                  <th className="text-left p-2 w-40">Monthly ($)</th>
                  <th className="text-left p-2 w-40">Annual ($)</th>
                </tr>
              </thead>
              <tbody>
                {features.map((f) => {
                  const d = draft[f.key] ?? { price_monthly: "0", price_annual: "0" };
                  const dirty = dirtyKeys.includes(f.key);
                  return (
                    <tr key={f.key} className={`border-t ${dirty ? "bg-amber-50/60" : ""}`}>
                      <td className="p-2">
                        <div className="font-medium">{f.label}</div>
                        <div className="text-xs text-muted-foreground">{f.description ?? f.key}</div>
                      </td>
                      <td className="p-2">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={d.price_monthly}
                          onChange={(e) => update(f.key, "price_monthly", e.target.value)}
                        />
                      </td>
                      <td className="p-2">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={d.price_annual}
                          onChange={(e) => update(f.key, "price_annual", e.target.value)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
