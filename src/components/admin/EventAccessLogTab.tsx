import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Download, Eye, Lock, Ticket, RefreshCw } from "lucide-react";

type Row = {
  id: string;
  created_at: string;
  event_id: string | null;
  user_id: string | null;
  action: string;
  viewer_role: string | null;
  effective_price: number | null;
  currency: string | null;
  source: string | null;
  metadata: Record<string, unknown> | null;
};

type EventLite = { id: string; title: string };
type ProfileLite = { id: string; first_name: string | null; last_name: string | null; email: string };

const ACTION_META: Record<string, { label: string; tone: string; Icon: typeof Eye }> = {
  view_member_price: { label: "Viewed (member price)", tone: "bg-emerald-100 text-emerald-700", Icon: Eye },
  view_nonmember_price: { label: "Viewed (public price)", tone: "bg-slate-100 text-slate-700", Icon: Eye },
  view_restricted: { label: "Hit restriction lock", tone: "bg-amber-100 text-amber-700", Icon: Lock },
  view_price: { label: "Viewed price", tone: "bg-slate-100 text-slate-700", Icon: Eye },
  purchase_free: { label: "Free ticket claimed", tone: "bg-blue-100 text-blue-700", Icon: Ticket },
  purchase_paid: { label: "Paid ticket purchased", tone: "bg-violet-100 text-violet-700", Icon: Ticket },
};

function labelFor(action: string) {
  return ACTION_META[action] ?? { label: action, tone: "bg-slate-100 text-slate-700", Icon: Eye };
}

export function EventAccessLogTab() {
  const [rows, setRows] = useState<Row[]>([]);
  const [events, setEvents] = useState<Record<string, EventLite>>({});
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({});
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  async function reload() {
    setLoading(true);
    const { data, error } = await supabase
      .from("event_access_log")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      console.error("[event_access_log_fail] load", error);
      setRows([]);
      setLoading(false);
      return;
    }
    const list = (data as Row[]) ?? [];
    setRows(list);

    const evtIds = Array.from(new Set(list.map((r) => r.event_id).filter(Boolean) as string[]));
    const userIds = Array.from(new Set(list.map((r) => r.user_id).filter(Boolean) as string[]));
    const [eRes, pRes] = await Promise.all([
      evtIds.length
        ? supabase.from("events").select("id,title").in("id", evtIds)
        : Promise.resolve({ data: [] as EventLite[] }),
      userIds.length
        ? supabase.from("profiles").select("id,first_name,last_name,email").in("id", userIds)
        : Promise.resolve({ data: [] as ProfileLite[] }),
    ]);
    const eMap: Record<string, EventLite> = {};
    ((eRes.data as EventLite[]) ?? []).forEach((e) => { eMap[e.id] = e; });
    setEvents(eMap);
    const pMap: Record<string, ProfileLite> = {};
    ((pRes.data as ProfileLite[]) ?? []).forEach((p) => { pMap[p.id] = p; });
    setProfiles(pMap);
    setLoading(false);
  }

  useEffect(() => { void reload(); }, []);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (actionFilter !== "all" && r.action !== actionFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const evt = r.event_id ? events[r.event_id]?.title ?? "" : "";
        const prof = r.user_id ? profiles[r.user_id] : undefined;
        const name = prof ? `${prof.first_name ?? ""} ${prof.last_name ?? ""} ${prof.email}` : "";
        if (!`${evt} ${name} ${r.action}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [rows, actionFilter, search, events, profiles]);

  const stats = useMemo(() => {
    const acc = { views: 0, restricted: 0, free: 0, paid: 0, revenue: 0 };
    for (const r of rows) {
      if (r.action.startsWith("view_") && r.action !== "view_restricted") acc.views += 1;
      if (r.action === "view_restricted") acc.restricted += 1;
      if (r.action === "purchase_free") acc.free += 1;
      if (r.action === "purchase_paid") {
        acc.paid += 1;
        acc.revenue += Number(r.effective_price ?? 0);
      }
    }
    return acc;
  }, [rows]);

  function exportCsv() {
    const header = ["timestamp", "action", "event", "user", "email", "role", "price", "source"];
    const lines = [header.join(",")];
    for (const r of filtered) {
      const evt = r.event_id ? events[r.event_id]?.title ?? r.event_id : "";
      const prof = r.user_id ? profiles[r.user_id] : undefined;
      const name = prof ? `${prof.first_name ?? ""} ${prof.last_name ?? ""}`.trim() : r.user_id ?? "";
      const email = prof?.email ?? "";
      const cells = [
        new Date(r.created_at).toISOString(),
        r.action,
        evt,
        name,
        email,
        r.viewer_role ?? "",
        r.effective_price ?? "",
        r.source ?? "",
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
      lines.push(cells.join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `event-access-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Pricing views" value={stats.views} />
        <Stat label="Restricted hits" value={stats.restricted} />
        <Stat label="Free claims" value={stats.free} />
        <Stat label="Paid tickets" value={stats.paid} />
        <Stat label="Tracked revenue" value={`$${stats.revenue.toFixed(2)}`} />
      </div>

      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <CardTitle className="text-base">Event Access Log</CardTitle>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void reload()}>
              <RefreshCw className="h-4 w-4 mr-1" /> Refresh
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4 mr-1" /> Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              placeholder="Search by event, member, or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="flex-1"
            />
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="sm:w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                <SelectItem value="view_member_price">Member price view</SelectItem>
                <SelectItem value="view_nonmember_price">Public price view</SelectItem>
                <SelectItem value="view_restricted">Restricted (members only)</SelectItem>
                <SelectItem value="purchase_free">Free ticket claimed</SelectItem>
                <SelectItem value="purchase_paid">Paid ticket purchased</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-3 py-2">When</th>
                  <th className="text-left px-3 py-2">Action</th>
                  <th className="text-left px-3 py-2">Event</th>
                  <th className="text-left px-3 py-2">User</th>
                  <th className="text-left px-3 py-2">Role</th>
                  <th className="text-right px-3 py-2">Price</th>
                  <th className="text-left px-3 py-2">Source</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">No access events recorded yet.</td></tr>
                ) : filtered.map((r) => {
                  const meta = labelFor(r.action);
                  const evt = r.event_id ? events[r.event_id] : undefined;
                  const prof = r.user_id ? profiles[r.user_id] : undefined;
                  const name = prof ? `${prof.first_name ?? ""} ${prof.last_name ?? ""}`.trim() || prof.email : (r.user_id ?? "—");
                  return (
                    <tr key={r.id} className="border-t hover:bg-muted/30">
                      <td className="px-3 py-2 whitespace-nowrap text-xs">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2">
                        <Badge className={`gap-1 ${meta.tone}`} variant="outline">
                          <meta.Icon className="h-3 w-3" /> {meta.label}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 truncate max-w-[220px]">{evt?.title ?? (r.event_id ?? "—")}</td>
                      <td className="px-3 py-2">
                        <div className="leading-tight">
                          <div className="truncate max-w-[180px]">{name}</div>
                          {prof?.email ? <div className="text-xs text-muted-foreground truncate max-w-[180px]">{prof.email}</div> : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{r.viewer_role ?? "—"}</td>
                      <td className="px-3 py-2 text-right">{r.effective_price == null ? "—" : `$${Number(r.effective_price).toFixed(2)}`}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{r.source ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border/60 bg-white p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}
