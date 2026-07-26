import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import {
  listStaffMembers, listStaffShifts, listStaffEventAssignments,
  createStaffShift, cancelStaffShift,
} from "@/lib/staff.functions";
import {
  computeStaffBusy, type StaffShift, type StaffEventAssignment, type StaffBusyWindow,
} from "@/lib/availability";

import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";

export const Route = createFileRoute("/staff")({
  component: () => (
    <BusinessStatusGuard>
      <ModuleGuard module="staff" label="Staff">
        <StaffPage />
      </ModuleGuard>
    </BusinessStatusGuard>
  ),
});

type Profile = { id: string; first_name: string | null; last_name: string | null; email: string };
type Space = { id: string; name: string };

function fmt(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function StaffPage() {
  const { user, loading } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [members, setMembers] = useState<any[]>([]);
  const [shifts, setShifts] = useState<StaffShift[]>([]);
  const [assignments, setAssignments] = useState<StaffEventAssignment[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [busy, setBusy] = useState(true);

  const fetchMembers = useServerFn(listStaffMembers);
  const fetchShifts = useServerFn(listStaffShifts);
  const fetchAssignments = useServerFn(listStaffEventAssignments);

  async function refresh() {
    setBusy(true);
    try {
      const [m, sh, ea, sp] = await Promise.all([
        fetchMembers({ data: { business_id: tenantId } }),
        fetchShifts({ data: { business_id: tenantId } }),
        fetchAssignments(),
        supabase.from("spaces").select("id,name").eq("business_id", tenantId).order("display_order"),
      ]);

      setMembers(m ?? []);
      setShifts((sh ?? []) as StaffShift[]);
      setAssignments((ea ?? []) as StaffEventAssignment[]);
      setSpaces((sp.data as Space[]) ?? []);

      const ids = Array.from(
        new Set([...(m ?? []).map((x: any) => x.user_id), ...(sh ?? []).map((x: any) => x.user_id)]),
      );
      if (ids.length) {
        const { data: profs } = await supabase
          .from("profiles").select("id, first_name, last_name, email").in("id", ids);
        const map: Record<string, Profile> = {};
        (profs as Profile[] | null)?.forEach((p) => { map[p.id] = p; });
        setProfiles(map);
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to load staff data");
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
  }, [user?.id]);

  if (loading) return <PageShell><p className="text-muted-foreground">Loading…</p></PageShell>;
  if (!user) {
    return (
      <PageShell>
        <p>Sign in to view the staff roster.</p>
        <Link to="/auth" className="text-primary underline">Sign in</Link>
      </PageShell>
    );
  }

  // Filter to current user when not admin.
  const visibleMembers = isAdmin ? members : members.filter((m) => m.user_id === user.id);

  return (
    <PageShell>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Schedule</h1>
          <p className="text-sm text-muted-foreground">
            Shifts and event assignments. Staff appear busy in the unified scheduler
            for any window they're working — admins cannot double-book them.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline"><Link to="/staff-availability">Availability</Link></Button>
          {isAdmin ? (
            <NewShiftDialog spaces={spaces} members={members} profiles={profiles} onCreated={refresh} />
          ) : null}
        </div>
      </div>

      {busy ? (
        <Card><CardContent className="p-12 text-center text-muted-foreground">Loading roster…</CardContent></Card>
      ) : visibleMembers.length === 0 ? (
        <Card><CardContent className="p-12 text-center text-muted-foreground">No staff members yet.</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visibleMembers.map((m) => (
            <StaffCard
              key={m.id}
              member={m}
              profile={profiles[m.user_id]}
              shifts={shifts}
              assignments={assignments}
              isAdmin={isAdmin}
              onCancelShift={async (id) => {
                try {
                  await cancelStaffShift({ data: { id } });
                  toast.success("Shift cancelled");
                  await refresh();
                } catch (e: any) {
                  toast.error(e?.message ?? "Failed to cancel");
                }
              }}
            />
          ))}
        </div>
      )}
    </PageShell>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/20">
      <div className="max-w-6xl mx-auto p-3 sm:p-6 space-y-4">{children}</div>
    </div>
  );
}

function StaffCard({
  member, profile, shifts, assignments, isAdmin, onCancelShift,
}: {
  member: any;
  profile?: Profile;
  shifts: StaffShift[];
  assignments: StaffEventAssignment[];
  isAdmin: boolean;
  onCancelShift: (id: string) => void;
}) {
  const busy = useMemo<StaffBusyWindow[]>(
    () => computeStaffBusy(member.user_id, shifts, assignments),
    [member.user_id, shifts, assignments],
  );
  const upcoming = busy.filter((b) => b.end > new Date());
  const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ");
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center justify-between gap-2">
          <span>{fullName || profile?.email || "Staff member"}</span>
          <Badge variant="secondary">{member.role}</Badge>
        </CardTitle>
        <p className="text-xs text-muted-foreground">{profile?.email}</p>
      </CardHeader>
      <CardContent className="space-y-2">
        {upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">No upcoming busy windows.</p>
        ) : (
          <ul className="space-y-2">
            {upcoming.map((w) => (
              <li
                key={`${w.source}-${w.sourceId}`}
                className="flex items-start justify-between gap-2 text-sm border-l-2 border-primary/60 pl-2"
              >
                <div>
                  <div className="font-medium">{w.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmt(w.start.toISOString())} → {fmt(w.end.toISOString())}
                    {w.spaceId ? <> · <span className="font-mono">{w.spaceId}</span></> : null}
                  </div>
                </div>
                <Badge variant={w.source === "event" ? "default" : "outline"} className="text-[10px]">
                  {w.source}
                </Badge>
                {isAdmin && w.source === "shift" ? (
                  <Button size="sm" variant="ghost" onClick={() => onCancelShift(w.sourceId)}>
                    Cancel
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function NewShiftDialog({
  spaces, members, profiles, onCreated,
}: {
  spaces: Space[];
  members: any[];
  profiles: Record<string, Profile>;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [spaceId, setSpaceId] = useState<string>("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [role, setRole] = useState("staff");
  const [saving, setSaving] = useState(false);
  const submit = useServerFn(createStaffShift);

  const business_id = members[0]?.business_id;

  async function save() {
    if (!userId || !start || !end || !business_id) {
      toast.error("Pick a staff member and a time window");
      return;
    }
    setSaving(true);
    try {
      await submit({
        data: {
          business_id,
          user_id: userId,
          space_id: spaceId || null,
          start_time: new Date(start).toISOString(),
          end_time: new Date(end).toISOString(),
          role,
        },
      });
      toast.success("Shift created");
      setOpen(false);
      setUserId(""); setSpaceId(""); setStart(""); setEnd("");
      onCreated();
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to create shift");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>+ New shift</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Schedule a shift</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Staff member</Label>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger><SelectValue placeholder="Select staff" /></SelectTrigger>
              <SelectContent>
                {members.map((m) => {
                  const p = profiles[m.user_id];
                  const name = [p?.first_name, p?.last_name].filter(Boolean).join(" ") || p?.email || m.user_id;
                  return <SelectItem key={m.id} value={m.user_id}>{name}</SelectItem>;
                })}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Space (optional)</Label>
            <Select value={spaceId} onValueChange={setSpaceId}>
              <SelectTrigger><SelectValue placeholder="No specific space" /></SelectTrigger>
              <SelectContent>
                {spaces.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Start</Label>
              <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <Label>End</Label>
              <Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>Role</Label>
            <Input value={role} onChange={(e) => setRole(e.target.value)} placeholder="staff" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Create shift"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
