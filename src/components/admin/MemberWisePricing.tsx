import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { useTenant } from "@/lib/tenant-context";


type MType = { id: string; name: string };
type Space = { id: string; name: string; restricted_to_membership_id: string | null };
type Rule = {
  id?: string;
  membership_type_id: string;
  space_id: string;
  hourly_rate: number;
  privacy_addon: number;
  included_hours_apply: boolean;
  overage_rate: number;
  cleaning_fee: number;
  is_active: boolean;
};

type CellKey = string;
const keyOf = (mtId: string, spaceId: string): CellKey => `${mtId}::${spaceId}`;

export function MemberWisePricing() {
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [mtypes, setMtypes] = useState<MType[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [rules, setRules] = useState<Record<CellKey, Rule>>({});
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState<Set<CellKey>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void load();
     
  }, [tenantId]);

  async function load() {
    if (!tenantId) {
      setMtypes([]); setSpaces([]); setRules({}); setDirty(new Set()); setLoading(false);
      return;
    }
    setLoading(true);
    const [mt, sp, pr] = await Promise.all([
      supabase.from("membership_types").select("id,name").eq("business_id", tenantId).order("display_order"),
      supabase.from("spaces").select("id,name,restricted_to_membership_id").eq("business_id", tenantId).order("display_order"),
      supabase.from("pricing_rules").select("*").eq("business_id", tenantId),
    ]);
    const mtypesData = (mt.data as MType[]) ?? [];
    const spacesData = (sp.data as Space[]) ?? [];
    setMtypes(mtypesData);
    setSpaces(spacesData);

    const map: Record<CellKey, Rule> = {};
    for (const m of mtypesData) {
      for (const s of spacesData) {
        map[keyOf(m.id, s.id)] = {
          membership_type_id: m.id,
          space_id: s.id,
          hourly_rate: 0,
          privacy_addon: 0,
          included_hours_apply: true,
          overage_rate: 0,
          cleaning_fee: 0,
          is_active: true,
        };
      }
    }
    for (const r of (pr.data as Rule[]) ?? []) {
      if (!r.membership_type_id || !r.space_id) continue;
      if (!map[keyOf(r.membership_type_id, r.space_id)]) continue;
      map[keyOf(r.membership_type_id, r.space_id)] = {
        ...map[keyOf(r.membership_type_id, r.space_id)],
        ...r,
      };
    }
    setRules(map);
    setDirty(new Set());
    setLoading(false);
  }


  function update(k: CellKey, patch: Partial<Rule>) {
    setRules((prev) => ({ ...prev, [k]: { ...prev[k], ...patch } }));
    setDirty((prev) => new Set(prev).add(k));
  }

  async function saveAll() {
    if (dirty.size === 0) return;
    setSaving(true);
    const rows = Array.from(dirty).map((k) => rules[k]);
    let ok = 0;
    let fail = 0;
    for (const r of rows) {
      const payload = {
        membership_type_id: r.membership_type_id,
        space_id: r.space_id,
        hourly_rate: Number(r.hourly_rate) || 0,
        privacy_addon: Number(r.privacy_addon) || 0,
        included_hours_apply: r.included_hours_apply,
        overage_rate: Number(r.overage_rate) || 0,
        cleaning_fee: Number(r.cleaning_fee) || 0,
        is_active: r.is_active,
      };
      const { error } = r.id
        ? await supabase.from("pricing_rules").update(payload).eq("id", r.id)
        : await supabase.from("pricing_rules").insert(payload);
      if (error) {
        fail++;
        console.error("pricing save error", error);
      } else ok++;
    }
    setSaving(false);
    if (fail === 0) toast.success(`Saved ${ok} pricing rule${ok === 1 ? "" : "s"}`);
    else toast.error(`Saved ${ok}, failed ${fail}`);
    await load();
  }

  const dirtyCount = dirty.size;
  const filteredMtypes = useMemo(() => mtypes, [mtypes]);

  if (loading) {
    return (
      <div className="py-20 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading pricing matrix…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-lg font-semibold">MemberWisePriceing</h3>
          <p className="text-sm text-muted-foreground mt-1">
            Master pricing matrix: <strong>Membership Type × Space</strong>. Configure hourly rate,
            included-hours behavior, overage, cleaning fee, and toggle availability per combination.
          </p>
        </div>
        <Button onClick={saveAll} disabled={dirtyCount === 0 || saving} className="shrink-0">
          {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
          Save{dirtyCount > 0 ? ` (${dirtyCount})` : ""}
        </Button>
      </div>

      <div className="border border-border/60 rounded-xl bg-white overflow-x-auto">
        <table className="w-full text-sm min-w-[1100px]">
          <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left sticky left-0 bg-muted/40 z-10">Membership</th>
              <th className="px-3 py-2 text-left">Space</th>
              <th className="px-3 py-2 text-right">Hourly Rate</th>
              <th className="px-3 py-2 text-right">Privacy Add-on</th>
              <th className="px-3 py-2 text-center">Included Hrs Apply</th>
              <th className="px-3 py-2 text-right">Overage Rate</th>
              <th className="px-3 py-2 text-right">Cleaning Fee</th>
              <th className="px-3 py-2 text-center">Active</th>
            </tr>
          </thead>
          <tbody>
            {filteredMtypes.flatMap((m) => {
              const visibleSpaces = spaces.filter(
                (s) => !s.restricted_to_membership_id || s.restricted_to_membership_id === m.id
              );
              return visibleSpaces.map((s, si) => {
                const k = keyOf(m.id, s.id);
                const r = rules[k];
                const isDirty = dirty.has(k);
                const rowBg = isDirty ? "bg-amber-50" : si === 0 ? "bg-muted/10" : "";
                const restricted = !!s.restricted_to_membership_id;
                return (
                  <tr key={k} className={`border-t border-border/40 ${rowBg}`}>
                    <td className="px-3 py-2 font-medium sticky left-0 bg-inherit z-10">
                      {si === 0 ? m.name : ""}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {s.name}
                      {restricted && (
                        <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-700 bg-amber-100 rounded px-1.5 py-0.5">
                          Restricted
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={r.hourly_rate}
                        onChange={(e) => update(k, { hourly_rate: parseFloat(e.target.value) || 0 })}
                        className="h-8 text-right"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={r.privacy_addon}
                        onChange={(e) => update(k, { privacy_addon: parseFloat(e.target.value) || 0 })}
                        className="h-8 text-right"
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Switch
                        checked={r.included_hours_apply}
                        onCheckedChange={(v) => update(k, { included_hours_apply: v })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={r.overage_rate}
                        onChange={(e) => update(k, { overage_rate: parseFloat(e.target.value) || 0 })}
                        className="h-8 text-right"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={r.cleaning_fee}
                        onChange={(e) => update(k, { cleaning_fee: parseFloat(e.target.value) || 0 })}
                        className="h-8 text-right"
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Switch
                        checked={r.is_active}
                        onCheckedChange={(v) => update(k, { is_active: v })}
                      />
                    </td>
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Rows highlighted in amber have unsaved changes. Inactive combinations will be rejected by the
        booking engine for that membership + space pair.
      </p>
    </div>
  );
}
