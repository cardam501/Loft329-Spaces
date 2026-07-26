import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Check, X, Clock, History, BarChart3, User as UserIcon, Inbox } from "lucide-react";
import { toast } from "sonner";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line } from "recharts";

import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";

export const Route = createFileRoute("/admin-bookings")({
  component: () => (
    <BusinessStatusGuard>
      <AdminBookingsPage />
    </BusinessStatusGuard>
  ),
});

interface BookingRow {
  id: string;
  user_id: string;
  space_id: string;
  title: string | null;
  start_time: string;
  end_time: string;
  status: string;
  total_amount: number | null;
  created_at: string;
  cancellation_reason: string | null;
}
interface SpaceLite { id: string; name: string }
interface ProfileLite { id: string; first_name: string | null; last_name: string | null; email: string }

const PENDING_STATUSES = ["pending", "awaiting_payment", "awaiting_approval"];

function AdminBookingsPage() {
  const { user, isAdmin, loading } = useAuth();
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [spaces, setSpaces] = useState<SpaceLite[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({});
  const [busy, setBusy] = useState(true);
  const [filterSpace, setFilterSpace] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [drawerUser, setDrawerUser] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    void reload();
  }, [isAdmin]);

  async function reload() {
    setBusy(true);
    const [bRes, sRes] = await Promise.all([
      supabase.from("bookings")
        .select("id,user_id,space_id,title,start_time,end_time,status,total_amount,created_at,cancellation_reason")
        .order("created_at", { ascending: false })
        .limit(500),
      supabase.from("spaces").select("id,name").order("display_order"),
    ]);
    const bs = (bRes.data as BookingRow[]) ?? [];
    setBookings(bs);
    setSpaces((sRes.data as SpaceLite[]) ?? []);
    const uids = Array.from(new Set(bs.map((b) => b.user_id)));
    if (uids.length) {
      const { data: profs } = await supabase.from("profiles").select("id,first_name,last_name,email").in("id", uids);
      const map: Record<string, ProfileLite> = {};
      (profs ?? []).forEach((p: any) => { map[p.id] = p; });
      setProfiles(map);
    }
    setBusy(false);
  }

  const pending = useMemo(() => bookings.filter((b) => PENDING_STATUSES.includes(b.status)), [bookings]);

  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      if (filterSpace !== "all" && b.space_id !== filterSpace) return false;
      if (filterStatus !== "all" && b.status !== filterStatus) return false;
      if (search) {
        const p = profiles[b.user_id];
        const hay = `${b.title ?? ""} ${p?.email ?? ""} ${p?.first_name ?? ""} ${p?.last_name ?? ""}`.toLowerCase();
        if (!hay.includes(search.toLowerCase())) return false;
      }
      return true;
    });
  }, [bookings, filterSpace, filterStatus, search, profiles]);

  // Utilization per space (this month)
  const utilization = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const daysSoFar = Math.max(1, Math.ceil((now.getTime() - monthStart.getTime()) / 86400_000));
    const availablePerSpace = daysSoFar * 12; // 12 bookable hours/day
    return spaces.map((s) => {
      const hours = bookings
        .filter((b) => b.space_id === s.id && b.status === "confirmed" && new Date(b.start_time) >= monthStart)
        .reduce((sum, b) => sum + (new Date(b.end_time).getTime() - new Date(b.start_time).getTime()) / 3_600_000, 0);
      return { name: s.name, pct: Math.min(100, Math.round((hours / availablePerSpace) * 100)), hours: Math.round(hours) };
    });
  }, [bookings, spaces]);

  // Bookings per day (last 14 days)
  const trend = useMemo(() => {
    const out: { day: string; count: number }[] = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now); d.setDate(now.getDate() - i); d.setHours(0,0,0,0);
      const next = new Date(d); next.setDate(d.getDate() + 1);
      const count = bookings.filter((b) => {
        const t = new Date(b.created_at);
        return t >= d && t < next;
      }).length;
      out.push({ day: d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" }), count });
    }
    return out;
  }, [bookings]);

  async function setStatus(id: string, status: string, reason?: string) {
    const patch: { status: string; cancellation_reason?: string; admin_override?: boolean } = { status };
    if (reason) patch.cancellation_reason = reason;
    if (status === "confirmed") patch.admin_override = true;
    const { error } = await (supabase.from("bookings") as any).update(patch).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(`Booking ${status}`);
    void reload();
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;
  if (!user || !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card><CardContent className="p-6 text-center space-y-2">
          <p>Admin access required.</p>
          <Link to="/" className="text-primary underline">Back home</Link>
        </CardContent></Card>
      </div>
    );
  }

  const profileName = (uid: string) => {
    const p = profiles[uid];
    if (!p) return uid.slice(0, 8);
    return [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email;
  };
  const spaceName = (id: string) => spaces.find((s) => s.id === id)?.name ?? id;

  return (
    <div className="min-h-screen bg-muted/20">
      <div className="max-w-7xl mx-auto p-3 sm:p-6 space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Booking Terminal</h1>
          <p className="text-sm text-muted-foreground">
            Approvals, history, utilization analytics, and member booking profiles in one place.
          </p>
        </div>

        <Tabs defaultValue="approvals">
          <TabsList>
            <TabsTrigger value="approvals"><Inbox className="h-4 w-4 mr-1" /> Approvals <Badge variant="secondary" className="ml-2">{pending.length}</Badge></TabsTrigger>
            <TabsTrigger value="history"><History className="h-4 w-4 mr-1" /> History</TabsTrigger>
            <TabsTrigger value="analytics"><BarChart3 className="h-4 w-4 mr-1" /> Analytics</TabsTrigger>
          </TabsList>

          <TabsContent value="approvals" className="space-y-2">
            {busy ? (
              <Card><CardContent className="p-8 text-center text-muted-foreground">Loading…</CardContent></Card>
            ) : pending.length === 0 ? (
              <Card><CardContent className="p-8 text-center text-muted-foreground">No pending requests 🎉</CardContent></Card>
            ) : pending.map((b) => (
              <Card key={b.id}>
                <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold truncate">{b.title ?? "Reservation"}</div>
                    <div className="text-xs text-muted-foreground">
                      {spaceName(b.space_id)} · {new Date(b.start_time).toLocaleString()} – {new Date(b.end_time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    </div>
                    <button onClick={() => setDrawerUser(b.user_id)} className="text-xs text-primary hover:underline mt-1 flex items-center gap-1">
                      <UserIcon className="h-3 w-3" /> {profileName(b.user_id)}
                    </button>
                  </div>
                  <Badge variant="outline" className="capitalize"><Clock className="h-3 w-3 mr-1" />{b.status.replace(/_/g, " ")}</Badge>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setStatus(b.id, "confirmed")}><Check className="h-4 w-4 mr-1" /> Approve</Button>
                    <Button size="sm" variant="destructive" onClick={() => setStatus(b.id, "cancelled", "Denied by admin")}>
                      <X className="h-4 w-4 mr-1" /> Deny
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="history" className="space-y-3">
            <Card>
              <CardContent className="p-3 flex flex-col sm:flex-row gap-2">
                <Input placeholder="Search title / member…" value={search} onChange={(e) => setSearch(e.target.value)} className="flex-1" />
                <Select value={filterSpace} onValueChange={setFilterSpace}>
                  <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All spaces</SelectItem>
                    {spaces.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {["confirmed","awaiting_payment","pending","cancelled","completed","refunded"].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g," ")}</SelectItem>)}
                  </SelectContent>
                </Select>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-3 py-2">When</th>
                      <th className="text-left px-3 py-2">Member</th>
                      <th className="text-left px-3 py-2">Space</th>
                      <th className="text-left px-3 py-2">Title</th>
                      <th className="text-left px-3 py-2">Status</th>
                      <th className="text-right px-3 py-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, 200).map((b) => (
                      <tr key={b.id} className="border-t hover:bg-muted/30">
                        <td className="px-3 py-2 whitespace-nowrap text-xs">{new Date(b.start_time).toLocaleString()}</td>
                        <td className="px-3 py-2">
                          <button onClick={() => setDrawerUser(b.user_id)} className="text-primary hover:underline">
                            {profileName(b.user_id)}
                          </button>
                        </td>
                        <td className="px-3 py-2">{spaceName(b.space_id)}</td>
                        <td className="px-3 py-2 truncate max-w-[200px]">{b.title ?? "—"}</td>
                        <td className="px-3 py-2"><Badge variant="outline" className="capitalize text-xs">{b.status.replace(/_/g," ")}</Badge></td>
                        <td className="px-3 py-2 text-right">${(b.total_amount ?? 0).toFixed(0)}</td>
                      </tr>
                    ))}
                    {filtered.length === 0 && (
                      <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">No bookings match.</td></tr>
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="analytics" className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">Space utilization (this month)</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={utilization}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} domain={[0, 100]} unit="%" />
                    <Tooltip />
                    <Bar dataKey="pct" name="Utilization %" fill="hsl(var(--primary))" radius={[4,4,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">Bookings created · last 14 days</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="count" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Sheet open={!!drawerUser} onOpenChange={(o) => !o && setDrawerUser(null)}>
        <SheetContent className="w-full sm:max-w-md">
          {drawerUser && (
            <>
              <SheetHeader>
                <SheetTitle>{profileName(drawerUser)}</SheetTitle>
                <SheetDescription>{profiles[drawerUser]?.email}</SheetDescription>
              </SheetHeader>
              <div className="mt-4 space-y-2 max-h-[70vh] overflow-y-auto">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Booking history</div>
                {bookings.filter((b) => b.user_id === drawerUser).map((b) => (
                  <div key={b.id} className="text-sm border rounded-lg p-2.5 space-y-0.5">
                    <div className="font-medium truncate">{b.title ?? "Reservation"}</div>
                    <div className="text-xs text-muted-foreground">
                      {spaceName(b.space_id)} · {new Date(b.start_time).toLocaleString()}
                    </div>
                    <Badge variant="outline" className="capitalize text-[10px]">{b.status.replace(/_/g," ")}</Badge>
                  </div>
                ))}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
