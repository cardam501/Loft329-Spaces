import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";

export const Route = createFileRoute("/staff-analytics")({
  component: () => (
    <BusinessStatusGuard>
      <StaffAnalyticsPage />
    </BusinessStatusGuard>
  ),
});

type Profile = { id: string; first_name: string | null; last_name: string | null; email: string };
type Member = { id: string; user_id: string; role: string };
type Shift = { user_id: string; start_time: string; end_time: string; status: string };
type Assignment = { user_id: string; event_id: string; role: string };
type EventRow = { id: string; start_time: string; title: string };

type Row = {
  user_id: string;
  name: string;
  role: string;
  hoursWorked: number;
  shiftsCovered: number;
  eventsHosted: number;
};

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}
function startOfMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function StaffAnalyticsPage() {
  const { user, loading } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;

  const [from, setFrom] = useState<string>(isoDate(startOfMonth()));
  const [to, setTo] = useState<string>(isoDate(new Date()));
  const [isAdmin, setIsAdmin] = useState(false);
  const [busy, setBusy] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [events, setEvents] = useState<Record<string, EventRow>>({});

  async function refresh() {
    if (!tenantId) return;
    setBusy(true);
    try {
      const fromISO = new Date(`${from}T00:00:00`).toISOString();
      const toISO = new Date(`${to}T23:59:59.999`).toISOString();

      const [{ data: m }, { data: sh }, { data: as }] = await Promise.all([
        supabase.from("staff_members").select("id,user_id,role")
          .eq("business_id", tenantId).eq("active", true),
        supabase.from("staff_shifts").select("user_id,start_time,end_time,status")
          .eq("business_id", tenantId).gte("start_time", fromISO).lte("start_time", toISO),
        supabase.from("staff_event_assignments").select("user_id,event_id,role")
          .eq("business_id", tenantId).eq("role", "host"),
      ]);
      setMembers((m ?? []) as Member[]);
      setShifts((sh ?? []) as Shift[]);
      const asRows = (as ?? []) as Assignment[];
      setAssignments(asRows);

      const userIds = Array.from(new Set((m ?? []).map((x: any) => x.user_id)));
      if (userIds.length) {
        const { data: profs } = await supabase.from("profiles")
          .select("id,first_name,last_name,email").in("id", userIds);
        const pmap: Record<string, Profile> = {};
        (profs as Profile[] | null)?.forEach((p) => { pmap[p.id] = p; });
        setProfiles(pmap);
      }
      const eventIds = Array.from(new Set(asRows.map((a) => a.event_id)));
      if (eventIds.length) {
        const { data: evs } = await supabase.from("events")
          .select("id,start_time,title").in("id", eventIds)
          .gte("start_time", fromISO).lte("start_time", toISO);
        const emap: Record<string, EventRow> = {};
        (evs as EventRow[] | null)?.forEach((e) => { emap[e.id] = e; });
        setEvents(emap);
      } else {
        setEvents({});
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to load analytics");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data } = await supabase.rpc("has_role", { _user_id: user.id, _role: "admin" });
      setIsAdmin(data === true);
      await refresh();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, tenantId]);

  const visibleMembers = isAdmin ? members : members.filter((m) => m.user_id === user?.id);

  const rows: Row[] = useMemo(() => {
    const list: Row[] = visibleMembers.map((m) => {
      const mine = shifts.filter((s) => s.user_id === m.user_id && s.status !== "cancelled");
      const hours = mine.reduce((sum, s) => {
        if (s.status !== "completed") return sum;
        const d = (new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 3600000;
        return sum + Math.max(0, d);
      }, 0);
      const eventsHosted = assignments.filter(
        (a) => a.user_id === m.user_id && events[a.event_id],
      ).length;
      const p = profiles[m.user_id];
      const name = p
        ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.email
        : m.user_id.slice(0, 8);
      return {
        user_id: m.user_id,
        name,
        role: m.role,
        hoursWorked: Math.round(hours * 10) / 10,
        shiftsCovered: mine.length,
        eventsHosted,
      };
    });
    return list.sort((a, b) => b.hoursWorked - a.hoursWorked);
  }, [visibleMembers, shifts, assignments, events, profiles]);

  const totals = useMemo(() => rows.reduce(
    (acc, r) => ({
      hours: acc.hours + r.hoursWorked,
      shifts: acc.shifts + r.shiftsCovered,
      events: acc.events + r.eventsHosted,
    }),
    { hours: 0, shifts: 0, events: 0 },
  ), [rows]);

  if (loading) return <PageShell><p className="text-muted-foreground">Loading…</p></PageShell>;
  if (!user) {
    return (
      <PageShell>
        <p>Sign in to view staff analytics.</p>
        <Link to="/auth" className="text-primary underline">Sign in</Link>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Analytics</h1>
          <p className="text-sm text-muted-foreground">
            Hours worked, shifts covered, and events hosted per staff member for the selected date range.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link to="/staff">Schedule</Link></Button>
          <Button asChild variant="outline"><Link to="/staff-availability">Availability</Link></Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <div>
            <Label htmlFor="from">From</Label>
            <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="to">To</Label>
            <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Button onClick={refresh} disabled={busy}>{busy ? "Loading…" : "Apply"}</Button>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Total hours worked" value={`${Math.round(totals.hours * 10) / 10}h`} />
        <StatCard label="Total shifts covered" value={totals.shifts} />
        <StatCard label="Total events hosted" value={totals.events} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Per staff breakdown</CardTitle></CardHeader>
        <CardContent className="p-0">
          {busy ? (
            <div className="p-8 text-center text-muted-foreground">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground">No staff members yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left">
                  <tr>
                    <th className="p-3">Staff</th>
                    <th className="p-3">Role</th>
                    <th className="p-3 text-right">Hours worked</th>
                    <th className="p-3 text-right">Shifts covered</th>
                    <th className="p-3 text-right">Events hosted</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.user_id} className="border-t">
                      <td className="p-3 font-medium">{r.name}</td>
                      <td className="p-3 text-muted-foreground">{r.role}</td>
                      <td className="p-3 text-right">{r.hoursWorked}h</td>
                      <td className="p-3 text-right">{r.shiftsCovered}</td>
                      <td className="p-3 text-right">{r.eventsHosted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="p-3 text-xs text-muted-foreground border-t">
            Hours worked counts shifts with status “completed”. Shifts covered counts all non-cancelled shifts starting in range. Events hosted counts events starting in range where the staff member is assigned as host.
          </p>
        </CardContent>
      </Card>
    </PageShell>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="text-2xl font-bold mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/20">
      <div className="max-w-5xl mx-auto p-3 sm:p-6 space-y-4">{children}</div>
    </div>
  );
}
