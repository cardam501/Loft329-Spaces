import { showWriteError } from "@/lib/rls-error";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useFeature } from "@/lib/use-feature";
import { BookingsDisabledNotice } from "@/components/booking/BookingsDisabledNotice";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { Calendar as CalendarIcon, Clock, MapPin, Pencil, X, AlertTriangle, Loader2, CalendarPlus } from "lucide-react";
import { Link } from "@tanstack/react-router";

type Row = {
  id: string;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  space_id: string;
  status: string;
  payment_status: string | null;
  total_amount: number | null;
  overage_charge: number | null;
  booking_type_id: string | null;
};

type SpaceMap = Record<string, string>;

const STATUS_STYLES: Record<string, string> = {
  confirmed: "bg-emerald-100 text-emerald-700 border-emerald-200",
  awaiting_payment: "bg-amber-100 text-amber-800 border-amber-200",
  pending: "bg-sky-100 text-sky-700 border-sky-200",
  cancelled: "bg-muted text-muted-foreground border-border",
};
const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmed",
  awaiting_payment: "Payment Pending",
  pending: "Pending Approval",
  cancelled: "Cancelled",
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const RESCHEDULE_WINDOW_HOURS = 72;

function withinWindow(startIso: string) {
  const diffH = (new Date(startIso).getTime() - Date.now()) / 36e5;
  return diffH >= RESCHEDULE_WINDOW_HOURS;
}

export function MyBookingsTab({ userId, refreshKey = 0 }: { userId: string; refreshKey?: number }) {
  const bookingsEnabled = useFeature("bookings");
  const [rows, setRows] = useState<Row[]>([]);
  const [spaceNames, setSpaceNames] = useState<SpaceMap>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("bookings")
        .select("id,title,description,start_time,end_time,space_id,status,payment_status,total_amount,overage_charge,booking_type_id")
        .eq("user_id", userId)
        .order("start_time", { ascending: false });
      if (error) {
        console.warn("[MyBookings] failed to load bookings", error);
        setRows([]);
      } else {
        setRows(Array.isArray(data) ? (data as Row[]) : []);
      }
    } catch (err) {
      console.warn("[MyBookings] unexpected error loading bookings", err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!bookingsEnabled || !userId) return;
    void refresh();
    (async () => {
      try {
        const { data, error } = await supabase.from("spaces").select("id,name");
        if (error) {
          console.warn("[MyBookings] failed to load spaces", error);
          return;
        }
        const m: SpaceMap = {};
        (Array.isArray(data) ? data : []).forEach((s) => {
          if (s && typeof s.id === "string") m[s.id] = s.name ?? s.id;
        });
        setSpaceNames(m);
      } catch (err) {
        console.warn("[MyBookings] spaces query threw", err);
      }
    })();
    const ch = supabase
      .channel(`my_bookings_${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `user_id=eq.${userId}` }, () => void refresh())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [userId, refresh, refreshKey, bookingsEnabled]);

  const safeTime = (iso: string | null | undefined) => {
    if (!iso) return 0;
    const t = new Date(iso).getTime();
    return Number.isFinite(t) ? t : 0;
  };
  const upcoming = useMemo(
    () => rows.filter((r) => r && r.end_time && safeTime(r.end_time) >= Date.now() && r.status !== "cancelled"),
    [rows],
  );
  const past = useMemo(
    () => rows.filter((r) => r && (safeTime(r.end_time) < Date.now() || r.status === "cancelled")),
    [rows],
  );

  if (!bookingsEnabled) {
    return (
      <div className="p-6">
        <BookingsDisabledNotice />
      </div>
    );
  }

  const doCancel = async () => {
    if (!cancelling) return;
    if (!withinWindow(cancelling.start_time)) {
      toast.error(`Cancellations must be made at least ${RESCHEDULE_WINDOW_HOURS} hours before the booking start time.`);
      return;
    }
    setBusy(true);
    const { error } = await supabase
      .from("bookings")
      .update({ status: "cancelled", cancellation_reason: "Cancelled by user" })
      .eq("id", cancelling.id);
    setBusy(false);
    if (error) { showWriteError(error); return; }
    toast.success("Booking cancelled");
    setCancelling(null);
    void refresh();
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-xl font-semibold">My Bookings</h2>
        <p className="text-sm text-muted-foreground">Manage your reservations. Edits and cancellations are allowed up to {RESCHEDULE_WINDOW_HOURS} hours before the start time.</p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-muted/20 p-10 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
            <CalendarPlus className="h-6 w-6 text-primary" />
          </div>
          <div className="space-y-1">
            <h3 className="text-lg font-semibold">No bookings yet</h3>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">
              You haven’t reserved any space for this business. Create your first private booking to get started.
            </p>
          </div>
          <Button asChild>
            <Link to="/booking"><CalendarPlus className="h-4 w-4 mr-2" /> Create your first booking</Link>
          </Button>
        </div>
      ) : (
        <>
          <Section title="Upcoming" rows={upcoming} spaceNames={spaceNames} onEdit={setEditing} onCancel={setCancelling} />
          <Section title="Past & Cancelled" rows={past} spaceNames={spaceNames} muted />
        </>
      )}

      <EditDialog
        booking={editing}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void refresh(); }}
      />

      <Dialog open={!!cancelling} onOpenChange={(o) => !o && setCancelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel booking?</DialogTitle>
            <DialogDescription>
              {cancelling && (
                <>
                  This will cancel <b>{cancelling.title}</b> on {fmtDate(cancelling.start_time)}.
                  {!withinWindow(cancelling.start_time) && (
                    <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 text-xs">
                      <AlertTriangle className="h-4 w-4 mt-0.5" />
                      <span>Cancellations must be made at least {RESCHEDULE_WINDOW_HOURS} hours in advance.</span>
                    </div>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelling(null)} disabled={busy}>Keep booking</Button>
            <Button
              variant="destructive"
              onClick={doCancel}
              disabled={busy || (cancelling ? !withinWindow(cancelling.start_time) : true)}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cancel booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({
  title, rows, spaceNames, onEdit, onCancel, muted,
}: {
  title: string;
  rows: Row[];
  spaceNames: SpaceMap;
  onEdit?: (r: Row) => void;
  onCancel?: (r: Row) => void;
  muted?: boolean;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-muted-foreground mb-2">{title}</h3>
      {rows.length === 0 ? (
        <div className="text-sm text-muted-foreground italic">No bookings.</div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => {
            const canManage = r.status !== "cancelled" && withinWindow(r.start_time);
            return (
              <div key={r.id} className={`rounded-xl border p-4 flex flex-col md:flex-row md:items-center gap-3 md:justify-between ${muted ? "opacity-75" : "bg-card"}`}>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="font-semibold truncate">{r.title}</div>
                    <Badge variant="outline" className={STATUS_STYLES[r.status] ?? ""}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
                    {r.payment_status === "pending" && r.status !== "cancelled" && (
                      <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">Payment pending</Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1"><CalendarIcon className="h-3 w-3" />{fmtDate(r.start_time)}</span>
                    <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />→ {fmtDate(r.end_time)}</span>
                    <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{spaceNames[r.space_id] ?? r.space_id}{r.booking_type_id ? ` · ${r.booking_type_id}` : ""}</span>
                  </div>
                </div>
                {onEdit && onCancel && (
                  <div className="flex gap-2 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => onEdit(r)} disabled={!canManage}>
                      <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                    </Button>
                    <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10" onClick={() => onCancel(r)} disabled={!canManage}>
                      <X className="h-3.5 w-3.5 mr-1" /> Cancel
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function toLocalInputs(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function EditDialog({
  booking, onClose, onSaved,
}: {
  booking: Row | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [hours, setHours] = useState(2);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!booking) return;
    const { date: d, time: t } = toLocalInputs(booking.start_time);
    const dur = (new Date(booking.end_time).getTime() - new Date(booking.start_time).getTime()) / 36e5;
    setDate(d);
    setTime(t);
    setHours(Math.max(0.5, dur));
    setErr(null);
  }, [booking]);

  const save = async () => {
    if (!booking) return;
    setErr(null);
    const [hh, mm] = time.split(":").map(Number);
    if (mm !== 0 && mm !== 30) { setErr("Bookings must start at :00 or :30"); return; }
    const [y, mo, d] = date.split("-").map(Number);
    const start = new Date(y, mo - 1, d, hh, mm, 0, 0);
    const end = new Date(start.getTime() + hours * 36e5);
    if (!withinWindow(booking.start_time)) {
      setErr(`Edits must be made at least ${RESCHEDULE_WINDOW_HOURS} hours before the current start time.`);
      return;
    }
    if (start.getTime() <= Date.now()) { setErr("New start time must be in the future."); return; }
    setBusy(true);
    const { error } = await supabase
      .from("bookings")
      .update({ start_time: start.toISOString(), end_time: end.toISOString() })
      .eq("id", booking.id);
    setBusy(false);
    if (error) { setErr(error.message); return; }
    toast.success("Booking updated");
    onSaved();
  };

  return (
    <Dialog open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit booking</DialogTitle>
          <DialogDescription>Update the date, start time, or duration. Conflicting times will be rejected.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="text-muted-foreground">Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Start time</span>
            <input type="time" step={1800} value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Duration (hours)</span>
            <input type="number" min={0.5} step={0.5} value={hours} onChange={(e) => setHours(Math.max(0.5, Number(e.target.value)))} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
          </label>
          {err && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 text-destructive text-xs p-2 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5" /> {err}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          <Button onClick={save} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
