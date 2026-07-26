import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { setModuleEnabled, type ModuleKey } from "@/hooks/use-module-enabled";
import { useAuth } from "@/lib/auth-context";
import { toast } from "sonner";
import { Save, RotateCcw } from "lucide-react";

const MODULES: { key: ModuleKey; label: string }[] = [
  { key: "messaging", label: "Messaging (Direct)" },
  { key: "live_chat", label: "Live Chat (Community)" },
  { key: "events", label: "Events" },
  { key: "bookings", label: "Bookings" },
  { key: "calendar", label: "Calendar" },
  { key: "staff", label: "Staff / Employees" },
  { key: "analytics", label: "Analytics" },
  { key: "notifications", label: "Notifications" },
];


type Business = { id: string; name: string; status: string };
type Row = { business_id: string; module_key: string; enabled: boolean };

// key: `${business_id}:${module_key}` -> enabled
type Matrix = Record<string, boolean>;

function buildMatrix(rows: Row[], bizs: Business[]): Matrix {
  const m: Matrix = {};
  for (const b of bizs) {
    for (const mod of MODULES) {
      m[`${b.id}:${mod.key}`] = true; // default enabled
    }
  }
  for (const r of rows) {
    m[`${r.business_id}:${r.module_key}`] = r.enabled;
  }
  return m;
}

export function ModuleMatrixTab() {
  const { user } = useAuth();
  const [bizs, setBizs] = useState<Business[]>([]);
  const [savedMatrix, setSavedMatrix] = useState<Matrix>({});
  const [draftMatrix, setDraftMatrix] = useState<Matrix>({});
  const [saving, setSaving] = useState(false);

  async function load() {
    const [b, r] = await Promise.all([
      supabase.from("businesses").select("id,name,status").order("name"),
      supabase.from("business_modules").select("business_id,module_key,enabled"),
    ]);
    const bizList = (b.data ?? []) as Business[];
    const rowList = (r.data ?? []) as Row[];
    const built = buildMatrix(rowList, bizList);
    setBizs(bizList);
    setSavedMatrix(built);
    setDraftMatrix(built);
  }
  useEffect(() => { void load(); }, []);

  const dirtyKeys = useMemo(() => {
    return Object.keys(draftMatrix).filter((k) => draftMatrix[k] !== savedMatrix[k]);
  }, [draftMatrix, savedMatrix]);

  function toggle(bid: string, key: ModuleKey, val: boolean) {
    setDraftMatrix((m) => ({ ...m, [`${bid}:${key}`]: val }));
  }

  function reset() {
    setDraftMatrix(savedMatrix);
  }

  async function save() {
    if (dirtyKeys.length === 0) return;
    setSaving(true);
    try {
      for (const k of dirtyKeys) {
        const [bid, moduleKey] = k.split(":");
        await setModuleEnabled(bid, moduleKey as ModuleKey, draftMatrix[k], user?.id);
      }
      toast.success(`Saved ${dirtyKeys.length} module change${dirtyKeys.length === 1 ? "" : "s"}`);
      await load();
    } catch (e) {
      toast.error("Failed to save module changes");
      console.error(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Module Matrix (Super Admin)</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Toggle modules per business. Changes are staged as a draft and only persisted when you click <strong>Save Module Changes</strong>.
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
            {saving ? "Saving…" : "Save Module Changes"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-xs uppercase text-muted-foreground">
            <th className="text-left p-2">Business</th>
            {MODULES.map((m) => <th key={m.key} className="p-2">{m.label}</th>)}
          </tr></thead>
          <tbody>
            {bizs.map((b) => (
              <tr key={b.id} className="border-t">
                <td className="p-2 font-medium">
                  {b.name}
                  <div className="text-[10px] text-muted-foreground">{b.status}</div>
                </td>
                {MODULES.map((m) => {
                  const k = `${b.id}:${m.key}`;
                  const val = draftMatrix[k] ?? true;
                  const dirty = draftMatrix[k] !== savedMatrix[k];
                  return (
                    <td key={m.key} className={`p-2 text-center ${dirty ? "bg-amber-50" : ""}`}>
                      <Checkbox
                        checked={val}
                        onCheckedChange={(v) => toggle(b.id, m.key, v === true)}
                        aria-label={`${m.label} for ${b.name}`}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
