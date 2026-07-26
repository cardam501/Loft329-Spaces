import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { supabase } from "@/integrations/supabase/client";
import { getAnalyticsDashboardFn } from "@/lib/analytics.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
         BarChart, Bar } from "recharts";


export const Route = createFileRoute("/analytics")({
  head: () => ({ meta: [{ title: "Analytics — Spaces" },
    { name: "description", content: "Unified real-time analytics dashboard." }] }),
  component: AnalyticsPage,
});

type Row = Record<string, unknown>;

function AnalyticsPage() {
  const { user, isAdmin, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/auth" />;
  if (!isAdmin) return (
    <div className="container-editorial py-10">
      <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
        Analytics is restricted to admins.
      </CardContent></Card>
    </div>
  );
  return (
    <ModuleGuard module="analytics" label="Analytics">
      <AnalyticsInner />
    </ModuleGuard>
  );
}

function AnalyticsInner() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [data, setData] = useState<{
    growth: Row[]; flow: Row[]; util: Row[]; tickets: Row[]; revenue: Row[]; staff: Row[];
  }>({ growth: [], flow: [], util: [], tickets: [], revenue: [], staff: [] });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      // Server-side ModuleGuard enforcement: the server fn calls
      // assertModuleEnabled('analytics') before returning data. Blocked
      // callers get a ModuleDisabledError (403) and an audit log entry.
      try {
        const res = await getAnalyticsDashboardFn({ data: { business_id: tenantId ?? null } });
        if (cancelled) return;
        setData({
          growth: (res.growth ?? []) as Row[],
          flow: (res.flow ?? []) as Row[],
          util: (res.util ?? []) as Row[],
          tickets: (res.tickets ?? []) as Row[],
          revenue: (res.revenue ?? []) as Row[],
          staff: (res.staff ?? []) as Row[],
        });
      } catch (err) {
        console.error("[analytics_load_fail]", err);
      }
    }
    void load();
    const ch = supabase.channel("analytics-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "event_tickets" }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "stripe_orders" }, () => void load())
      .subscribe();
    const id = setInterval(() => void load(), 60_000);
    return () => { cancelled = true; clearInterval(id); void supabase.removeChannel(ch); };
  }, [tenantId]);



  return (
    <div className="container-editorial py-6 space-y-4">
      <h1 className="text-2xl serif">Analytics Command Center</h1>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title="User growth (last 90d)">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={data.growth}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="day" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line dataKey="new_users" stroke="#2563eb" />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Membership flow (weekly)">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.flow}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="week" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="joined" fill="#16a34a" />
              <Bar dataKey="lost" fill="#dc2626" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Space utilization (hours/week)">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.util}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="week" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="booked_hours" fill="#0ea5e9" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Ticket velocity (per day)">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={data.tickets}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="day" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line dataKey="tickets_sold" stroke="#ea580c" />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Revenue streams (gross cents)">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.revenue}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="day" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="gross_cents" fill="#7c3aed" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Staff performance">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr><th className="text-left p-2">Staff</th><th className="text-left p-2">Role</th>
                    <th className="text-right p-2">Shifts</th><th className="text-right p-2">Events</th></tr>
              </thead>
              <tbody>
                {data.staff.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No staff data.</td></tr>
                ) : data.staff.map((s, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2 text-xs">{String(s.user_id ?? "").slice(0, 8)}…</td>
                    <td className="p-2 text-xs">{String(s.role ?? "")}</td>
                    <td className="p-2 text-right">{Number(s.shifts_scheduled ?? 0)}</td>
                    <td className="p-2 text-right">{Number(s.events_hosted ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">{title}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
