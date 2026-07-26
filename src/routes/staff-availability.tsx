import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";

export const Route = createFileRoute("/staff-availability")({
  component: () => (
    <BusinessStatusGuard>
      <StaffAvailabilityPage />
    </BusinessStatusGuard>
  ),
});

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Profile = { id: string; first_name: string | null; last_name: string | null; email: string };
type Member = { id: string; user_id: string; role: string; business_id: string };
type Availability = {
  id: string; user_id: string; day_of_week: number;
  start_minute: number; end_minute: number;
};
type TimeOff = {
  id: string; user_id: string; start_time: string; end_time: string;
  reason: string | null; status: string;
};

function minToHHMM(m: number) {
  const h = Math.floor(m / 60).toString().padStart(2, "0");
  const mm = (m % 60).toString().padStart(2, "0");
  return `${h}:${mm}`;
}
function hhmmToMin(s: string) {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}
function fmtDT(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function StaffAvailabilityPage() {
  const { user, loading } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;

  const [members, setMembers] = useState<Member[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [availability, setAvailability] = useState<Availability[]>([]);
  const [timeOff, setTimeOff] = useState<TimeOff[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [busy, setBusy] = useState(true);
  const [selectedUser, setSelectedUser] = useState<string>("");

  async function refresh() {
    setBusy(true);
    try {
      const [{ data: m }, { data: av }, { data: to }] = await Promise.all([
        supabase.from("staff_members").select("id,user_id,role,business_id")
          .eq("business_id", tenantId).eq("active", true),
        supabase.from("staff_availability").select("*").eq("business_id", tenantId),
        supabase.from("staff_time_off").select("*").eq("business_id", tenantId)
          .order("start_time", { ascending: true }),
      ]);
      setMembers((m ?? []) as Member[]);
      setAvailability((av ?? []) as Availability[]);
      setTimeOff((to ?? []) as TimeOff[]);
      const ids = Array.from(new Set((m ?? []).map((x: any) => x.user_id)));
      if (ids.length) {
        const { data: profs } = await supabase.from("profiles")
          .select("id,first_name,last_name,email").in("id", ids);
        const map: Record<string, Profile> = {};
        (profs as Profile[] | null)?.forEach((p) => { map[p.id] = p; });
        setProfiles(map);
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to load");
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

  useEffect(() => {
    if (!selectedUser && members.length) {
      const mine = members.find((m) => m.user_id === user?.id);
      setSelectedUser((mine ?? members[0]).user_id);
    }
  }, [members, selectedUser, user?.id]);

  const visibleMembers = isAdmin ? members : members.filter((m) => m.user_id === user?.id);
  const activeMember = members.find((m) => m.user_id === selectedUser);
  const canEdit = isAdmin;

  if (loading) return <PageShell><p className="text-muted-foreground">Loading…</p></PageShell>;
  if (!user) {
    return (
      <PageShell>
        <p>Sign in to view staff availability.</p>
        <Link to="/auth" className="text-primary underline">Sign in</Link>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Availability</h1>
          <p className="text-sm text-muted-foreground">
            Weekly working hours and upcoming time-off. Admins can edit; staff can view their own.
          </p>
        </div>
        <Button asChild variant="outline"><Link to="/staff">← Schedule</Link></Button>
      </div>

      {busy ? (
        <Card><CardContent className="p-12 text-center text-muted-foreground">Loading…</CardContent></Card>
      ) : visibleMembers.length === 0 ? (
        <Card><CardContent className="p-12 text-center text-muted-foreground">No staff members yet.</CardContent></Card>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Staff member</CardTitle>
            </CardHeader>
            <CardContent>
              <Select value={selectedUser} onValueChange={setSelectedUser}>
                <SelectTrigger className="max-w-sm">
                  <SelectValue placeholder="Select a staff member" />
                </SelectTrigger>
                <SelectContent>
                  {visibleMembers.map((m) => {
                    const p = profiles[m.user_id];
                    const label = [p?.first_name, p?.last_name].filter(Boolean).join(" ")
                      || p?.email || m.user_id;
                    return <SelectItem key={m.id} value={m.user_id}>{label}</SelectItem>;
                  })}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {activeMember ? (
            <>
              <WeeklyAvailabilityCard
                tenantId={tenantId}
                member={activeMember}
                availability={availability.filter((a) => a.user_id === activeMember.user_id)}
                canEdit={canEdit}
                onChange={refresh}
              />
              <TimeOffCard
                tenantId={tenantId}
                member={activeMember}
                items={timeOff.filter((t) => t.user_id === activeMember.user_id)}
                canEdit={canEdit}
                onChange={refresh}
              />
            </>
          ) : null}
        </>
      )}
    </PageShell>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/20">
      <div className="max-w-5xl mx-auto p-3 sm:p-6 space-y-4">{children}</div>
    </div>
  );
}

function WeeklyAvailabilityCard({
  tenantId, member, availability, canEdit, onChange,
}: {
  tenantId: string;
  member: Member;
  availability: Availability[];
  canEdit: boolean;
  onChange: () => void;
}) {
  const byDay = useMemo(() => {
    const map: Record<number, Availability[]> = {};
    for (let d = 0; d < 7; d++) map[d] = [];
    availability.forEach((a) => { map[a.day_of_week]?.push(a); });
    Object.values(map).forEach((list) => list.sort((a, b) => a.start_minute - b.start_minute));
    return map;
  }, [availability]);

  async function addSlot(day: number) {
    const { error } = await supabase.from("staff_availability").insert({
      business_id: tenantId,
      user_id: member.user_id,
      day_of_week: day,
      start_minute: 9 * 60,
      end_minute: 17 * 60,
    });
    if (error) return toast.error(error.message);
    toast.success("Added");
    onChange();
  }

  async function updateSlot(id: string, patch: Partial<Availability>) {
    const { error } = await supabase.from("staff_availability").update(patch).eq("id", id);
    if (error) return toast.error(error.message);
    onChange();
  }

  async function deleteSlot(id: string) {
    const { error } = await supabase.from("staff_availability").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Removed");
    onChange();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Weekly availability</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {DAYS.map((label, day) => (
          <div key={day} className="border rounded-md p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="font-medium text-sm">{label}</div>
              {canEdit ? (
                <Button size="sm" variant="ghost" onClick={() => addSlot(day)}>
                  + Add window
                </Button>
              ) : null}
            </div>
            {byDay[day].length === 0 ? (
              <p className="text-xs text-muted-foreground">Not available.</p>
            ) : (
              <div className="space-y-2">
                {byDay[day].map((slot) => (
                  <div key={slot.id} className="flex items-center gap-2 flex-wrap">
                    <Input
                      type="time"
                      className="w-28"
                      value={minToHHMM(slot.start_minute)}
                      disabled={!canEdit}
                      onChange={(e) => updateSlot(slot.id, { start_minute: hhmmToMin(e.target.value) })}
                    />
                    <span className="text-muted-foreground text-sm">→</span>
                    <Input
                      type="time"
                      className="w-28"
                      value={minToHHMM(slot.end_minute)}
                      disabled={!canEdit}
                      onChange={(e) => updateSlot(slot.id, { end_minute: hhmmToMin(e.target.value) })}
                    />
                    {canEdit ? (
                      <Button size="sm" variant="ghost" onClick={() => deleteSlot(slot.id)}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function TimeOffCard({
  tenantId, member, items, canEdit, onChange,
}: {
  tenantId: string;
  member: Member;
  items: TimeOff[];
  canEdit: boolean;
  onChange: () => void;
}) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!start || !end) return toast.error("Pick a start and end");
    setSaving(true);
    try {
      const { error } = await supabase.from("staff_time_off").insert({
        business_id: tenantId,
        user_id: member.user_id,
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        reason: reason || null,
      });
      if (error) throw error;
      toast.success("Time-off added");
      setStart(""); setEnd(""); setReason("");
      onChange();
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to add");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    const { error } = await supabase.from("staff_time_off").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Removed");
    onChange();
  }

  const now = new Date();
  const upcoming = items.filter((t) => new Date(t.end_time) > now);
  const past = items.filter((t) => new Date(t.end_time) <= now);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Time off</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {canEdit ? (
          <div className="grid gap-2 sm:grid-cols-4 border rounded-md p-3">
            <div>
              <Label className="text-xs">Start</Label>
              <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">End</Label>
              <Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
            <div className="sm:col-span-1">
              <Label className="text-xs">Reason</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional" />
            </div>
            <div className="flex items-end">
              <Button className="w-full" onClick={add} disabled={saving}>
                {saving ? "Saving…" : "Add"}
              </Button>
            </div>
          </div>
        ) : null}

        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground mb-2">Upcoming</div>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No upcoming time off.</p>
          ) : (
            <ul className="space-y-2">
              {upcoming.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-2 border-l-2 border-primary/60 pl-2 text-sm">
                  <div>
                    <div className="font-medium">{fmtDT(t.start_time)} → {fmtDT(t.end_time)}</div>
                    {t.reason ? <div className="text-xs text-muted-foreground">{t.reason}</div> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{t.status}</Badge>
                    {canEdit ? (
                      <Button size="sm" variant="ghost" onClick={() => remove(t.id)}>Remove</Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {past.length ? (
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground mb-2">Past</div>
            <ul className="space-y-1">
              {past.slice(-5).reverse().map((t) => (
                <li key={t.id} className="text-xs text-muted-foreground">
                  {fmtDT(t.start_time)} → {fmtDT(t.end_time)}{t.reason ? ` · ${t.reason}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
