import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ShieldAlert, Search, RefreshCw, Download } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ProfileLite {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}

interface BlockRow {
  id: string;
  admin_id: string | null;
  action: string;
  target_id: string | null;
  reason: string | null;
  metadata: {
    module?: string;
    business_id?: string | null;
    reason?: string;
    path?: string | null;
    blocked_at?: string;
  } | null;
  created_at: string;
}

const MODULE_FILTERS = [
  { value: "focus", label: "Messaging & Analytics" },
  { value: "all", label: "All modules" },
  { value: "messaging", label: "Messaging" },
  { value: "analytics", label: "Analytics" },
  { value: "booking", label: "Booking" },
  { value: "events", label: "Events" },
  { value: "membership", label: "Membership" },
  { value: "staff", label: "Staff" },
  { value: "spaces", label: "Spaces" },
] as const;

const DATE_PRESETS = [
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "all", label: "All time" },
] as const;

export function ModuleBlocksTab() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;

  const [rows, setRows] = useState<BlockRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({});
  const [loading, setLoading] = useState(true);
  const [moduleFilter, setModuleFilter] = useState<string>("focus");
  const [datePreset, setDatePreset] = useState<string>("7d");
  const [search, setSearch] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from("admin_audit_log")
          .select("id,admin_id,action,target_id,reason,metadata,created_at")
          .eq("action", "module_blocked")
          .order("created_at", { ascending: false })
          .limit(500);
        if (error) throw error;
        const all = (data ?? []) as unknown as BlockRow[];
        // Scope to this tenant using metadata.business_id or target_id
        const scoped = all.filter((r) => {
          const bid = r.metadata?.business_id ?? r.target_id ?? null;
          return bid === tenantId;
        });
        if (cancelled) return;
        setRows(scoped);

        const adminIds = Array.from(new Set(scoped.map((r) => r.admin_id).filter(Boolean))) as string[];
        if (adminIds.length) {
          const { data: pdata } = await supabase
            .from("profiles")
            .select("id,first_name,last_name,email")
            .in("id", adminIds);
          if (cancelled) return;
          const map: Record<string, ProfileLite> = {};
          for (const p of (pdata ?? []) as ProfileLite[]) map[p.id] = p;
          setProfiles(map);
        } else {
          setProfiles({});
        }
      } catch (e) {
        console.error("[module_blocks_load_fail]", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tenantId, tick]);

  const filtered = useMemo(() => {
    const now = Date.now();
    const windowMs =
      datePreset === "24h" ? 86_400_000 :
      datePreset === "7d" ? 7 * 86_400_000 :
      datePreset === "30d" ? 30 * 86_400_000 :
      Infinity;
    const term = search.trim().toLowerCase();
    return rows.filter((r) => {
      const mod = r.metadata?.module ?? "";
      if (moduleFilter === "focus") {
        if (mod !== "messaging" && mod !== "analytics") return false;
      } else if (moduleFilter !== "all" && mod !== moduleFilter) {
        return false;
      }
      if (windowMs !== Infinity) {
        const t = new Date(r.created_at).getTime();
        if (now - t > windowMs) return false;
      }
      if (term) {
        const p = r.admin_id ? profiles[r.admin_id] : undefined;
        const who = p ? `${p.first_name ?? ""} ${p.last_name ?? ""} ${p.email ?? ""}` : "";
        const hay = `${who} ${mod} ${r.reason ?? ""} ${r.metadata?.path ?? ""}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [rows, moduleFilter, datePreset, search, profiles]);

  const stats = useMemo(() => {
    const total = filtered.length;
    const messaging = filtered.filter((r) => r.metadata?.module === "messaging").length;
    const analytics = filtered.filter((r) => r.metadata?.module === "analytics").length;
    const uniqueUsers = new Set(filtered.map((r) => r.admin_id).filter(Boolean)).size;
    return { total, messaging, analytics, uniqueUsers };
  }, [filtered]);

  const nameFor = (id: string | null) => {
    if (!id) return "Unknown user";
    const p = profiles[id];
    if (!p) return id.slice(0, 8);
    return `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.email || id.slice(0, 8);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <ShieldAlert className="h-5 w-5" /> Module Access Blocks
          </h2>
          <p className="text-sm text-muted-foreground">
            Server-side denials logged when users try to access disabled modules for this business.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={filtered.length === 0}
            onClick={() => {
              const esc = (v: unknown) => {
                const s = v == null ? "" : String(v);
                return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
              };
              const header = ["timestamp", "user_name", "user_email", "user_id", "module", "reason", "path", "business_id", "audit_id"];
              const lines = filtered.map((r) => {
                const p = r.admin_id ? profiles[r.admin_id] : undefined;
                const fullName = p ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() : "";
                return [
                  new Date(r.created_at).toISOString(),
                  fullName,
                  p?.email ?? "",
                  r.admin_id ?? "",
                  r.metadata?.module ?? "",
                  r.metadata?.reason ?? r.reason ?? "",
                  r.metadata?.path ?? "",
                  r.metadata?.business_id ?? r.target_id ?? "",
                  r.id,
                ].map(esc).join(",");
              });
              const csv = "\uFEFF" + [header.join(","), ...lines].join("\n");
              const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
              a.download = `module-blocks-${stamp}.csv`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
            }}
          >
            <Download className="h-3.5 w-3.5 mr-1.5" /> Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => setTick((n) => n + 1)}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total blocks" value={stats.total} />
        <StatCard label="Messaging" value={stats.messaging} tone="messaging" />
        <StatCard label="Analytics" value={stats.analytics} tone="analytics" />
        <StatCard label="Unique users" value={stats.uniqueUsers} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={moduleFilter} onValueChange={setModuleFilter}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MODULE_FILTERS.map((f) => (
              <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={datePreset} onValueChange={setDatePreset}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            {DATE_PRESETS.map((d) => (
              <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search user, module, path…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">When</th>
                  <th className="px-4 py-3 text-left">User</th>
                  <th className="px-4 py-3 text-left">Module</th>
                  <th className="px-4 py-3 text-left">Reason</th>
                  <th className="px-4 py-3 text-left">Path</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                    No module block events match the current filters.
                  </td></tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.id} className="border-t align-top">
                      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3">{nameFor(r.admin_id)}</td>
                      <td className="px-4 py-3">
                        <ModuleBadge module={r.metadata?.module ?? "unknown"} />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {r.metadata?.reason ?? r.reason ?? "—"}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                        {r.metadata?.path ?? "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone?: "messaging" | "analytics" }) {
  const color =
    tone === "messaging" ? "text-blue-600" :
    tone === "analytics" ? "text-purple-600" :
    "text-foreground";
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={`text-2xl font-semibold mt-1 ${color}`}>{value}</div>
      </CardContent>
    </Card>
  );
}

function ModuleBadge({ module }: { module: string }) {
  const styles: Record<string, string> = {
    messaging: "bg-blue-50 text-blue-700 border-blue-200",
    analytics: "bg-purple-50 text-purple-700 border-purple-200",
    booking: "bg-emerald-50 text-emerald-700 border-emerald-200",
    events: "bg-amber-50 text-amber-700 border-amber-200",
    membership: "bg-pink-50 text-pink-700 border-pink-200",
    staff: "bg-indigo-50 text-indigo-700 border-indigo-200",
    spaces: "bg-teal-50 text-teal-700 border-teal-200",
  };
  const cls = styles[module] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return <Badge variant="outline" className={cls}>{module}</Badge>;
}
