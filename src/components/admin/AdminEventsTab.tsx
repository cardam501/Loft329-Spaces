import { showWriteError } from "@/lib/rls-error";
import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { useTenant } from "@/lib/tenant-context";
import { adminCancelEvent, adminRefundTicket, adminSetHostPermission, toggleCheckIn, adminAdjustEventCapacity, adminCancelTicket, adminRescheduleEvent, adminSetTicketStatus, adminSendRescheduleTest, buildRescheduleMessage } from "@/lib/events.functions";
import { reconcilePendingTickets } from "@/lib/event-payments.functions";
import { getStripeEnvironment } from "@/lib/stripe";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Calendar, Users, Ban, CheckCircle2, RefreshCw, ShieldCheck, Search, Settings2, XCircle, CalendarClock, FileText } from "lucide-react";

type EventRow = {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  capacity: number;
  tickets_total: number | null;
  tickets_sold: number | null;
  ticket_price: number | null;
  event_status: string;
  is_public: boolean | null;
  host_id: string | null;
  created_by: string;
  cancellation_reason: string | null;
  total_revenue: number | null;
  review_status: string | null;
  requires_insurance: boolean | null;
  serves_alcohol: boolean | null;
  is_high_risk: boolean | null;
  insurance_document_url: string | null;
};

type TicketRow = {
  id: string;
  event_id: string;
  user_id: string;
  ticket_type: string;
  status: string;
  amount_paid: number;
  checked_in_at: string | null;
};

type PermissionRow = {
  id: string;
  user_id: string;
  source: string;
  active: boolean;
  expires_at: string | null;
  notes: string | null;
};

type ProfileRow = { id: string; first_name: string; last_name: string; email: string };

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const fmtUSD = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const statusColor = (s: string) => {
  switch (s) {
    case "published": return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
    case "draft": return "bg-amber-500/15 text-amber-700 dark:text-amber-400";
    case "pending": return "bg-amber-500/15 text-amber-700 dark:text-amber-400";
    case "cancelled": return "bg-rose-500/15 text-rose-700 dark:text-rose-400";
    case "completed": return "bg-sky-500/15 text-sky-700 dark:text-sky-400";
    default: return "bg-muted text-muted-foreground";
  }
};

export function AdminEventsTab() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileRow>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "published" | "draft" | "cancelled">("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  

  const cancelFn = useServerFn(adminCancelEvent);
  const refundFn = useServerFn(adminRefundTicket);
  const permFn = useServerFn(adminSetHostPermission);
  const checkInFn = useServerFn(toggleCheckIn);
  const adjustCapFn = useServerFn(adminAdjustEventCapacity);
  const cancelTicketFn = useServerFn(adminCancelTicket);
  const rescheduleFn = useServerFn(adminRescheduleEvent);
  const rescheduleTestFn = useServerFn(adminSendRescheduleTest);
  const setStatusFn = useServerFn(adminSetTicketStatus);
  const reconcileFn = useServerFn(reconcilePendingTickets);


  const [grantSearch, setGrantSearch] = useState("");
  const [grantExpiry, setGrantExpiry] = useState("");
  const [grantNotes, setGrantNotes] = useState("");
  const [searchResults, setSearchResults] = useState<ProfileRow[]>([]);
  const [capDraft, setCapDraft] = useState<Record<string, { capacity: string; total: string; free: string }>>({});
  const [rsDraft, setRsDraft] = useState<Record<string, { start: string; end: string; note: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    const [evRes, tkRes, pRes] = await Promise.all([
      supabase
        .from("events")
        .select("id,title,start_time,end_time,capacity,tickets_total,tickets_sold,ticket_price,event_status,is_public,host_id,created_by,cancellation_reason,total_revenue,review_status,requires_insurance,serves_alcohol,is_high_risk,insurance_document_url")
        .eq("business_id", tenantId)
        .order("start_time", { ascending: false }),
      supabase
        .from("event_tickets")
        .select("id,event_id,user_id,ticket_type,status,amount_paid,checked_in_at")
        .eq("business_id", tenantId),
      supabase
        .from("event_host_permissions")
        .select("id,user_id,source,active,expires_at,notes")
        .order("created_at", { ascending: false }),
    ]);
    const evs = (evRes.data as EventRow[]) ?? [];
    const tks = (tkRes.data as TicketRow[]) ?? [];
    const perms = (pRes.data as PermissionRow[]) ?? [];
    setEvents(evs);
    setTickets(tks);
    setPermissions(perms);

    const ids = new Set<string>();
    evs.forEach((e) => { if (e.host_id) ids.add(e.host_id); ids.add(e.created_by); });
    tks.forEach((t) => ids.add(t.user_id));
    perms.forEach((p) => ids.add(p.user_id));
    if (ids.size) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id,first_name,last_name,email")
        .in("id", Array.from(ids));
      const map: Record<string, ProfileRow> = {};
      (profs as ProfileRow[] | null)?.forEach((p) => { map[p.id] = p; });
      setProfiles(map);
    }
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void load(); }, [load]);


  const updateStatus = async (eventId: string, status: string) => {
    const { error } = await supabase.from("events").update({ event_status: status } as never).eq("id", eventId);
    if (error) { showWriteError(error); return; }
    toast.success(`Event ${status}`);
    void load();
  };

  const reviewEvent = async (eventId: string, decision: "approved" | "rejected") => {
    const update: Record<string, unknown> = { review_status: decision };
    if (decision === "approved") update.event_status = "published";
    if (decision === "rejected") update.event_status = "draft";
    const { error } = await supabase.from("events").update(update as never).eq("id", eventId);
    if (error) { showWriteError(error); return; }
    toast.success(decision === "approved" ? "Event approved & published" : "Event rejected");
    void load();
  };

  const viewInsurance = async (path: string) => {
    const { data, error } = await supabase.storage.from("event-insurance").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) { toast.error(error?.message ?? "Could not open document"); return; }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };


  const handleCancel = async (eventId: string) => {
    const reason = window.prompt("Cancellation reason (optional)") ?? undefined;
    try {
      await cancelFn({ data: { eventId, reason } });
      toast.success("Event cancelled — attendees notified");
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleRefund = async (ticketId: string) => {
    if (!confirm("Refund this ticket?")) return;
    try {
      await refundFn({ data: { ticketId } });
      toast.success("Ticket refunded");
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleReconcile = async (eventId: string) => {
    try {
      const r = await reconcileFn({ data: { eventId, environment: getStripeEnvironment() } });
      if (r.checked === 0) toast.success("No pending tickets to reconcile");
      else toast.success(`Reconciled ${r.confirmed}/${r.checked}${r.stillPending ? ` · ${r.stillPending} still unpaid` : ""}`);
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };


  const handleCheckIn = async (ticketId: string, checkedIn: boolean) => {
    try {
      await checkInFn({ data: { ticketId, checkedIn } });
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleSetPermission = async (userId: string, active: boolean, opts?: { expiresAt?: string | null; notes?: string }) => {
    try {
      await permFn({ data: { userId, active, source: "admin", expiresAt: opts?.expiresAt ?? null, notes: opts?.notes } });
      toast.success(active ? "Hosting granted" : "Hosting revoked");
      setGrantSearch("");
      setGrantExpiry("");
      setGrantNotes("");
      setSearchResults([]);
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleCancelTicket = async (ticketId: string) => {
    const reason = window.prompt("Cancel reason (optional)") ?? undefined;
    try {
      await cancelTicketFn({ data: { ticketId, reason } });
      toast.success("Ticket cancelled");
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleAdjustCapacity = async (eventId: string) => {
    const draft = capDraft[eventId];
    if (!draft) return;
    const payload: { eventId: string; capacity?: number; ticketsTotal?: number; ticketsFreeTotal?: number } = { eventId };
    if (draft.capacity !== "") payload.capacity = Math.max(0, parseInt(draft.capacity, 10) || 0);
    if (draft.total !== "") payload.ticketsTotal = Math.max(0, parseInt(draft.total, 10) || 0);
    if (draft.free !== "") payload.ticketsFreeTotal = Math.max(0, parseInt(draft.free, 10) || 0);
    try {
      await adjustCapFn({ data: payload });
      toast.success("Capacity updated");
      setCapDraft((d) => ({ ...d, [eventId]: { capacity: "", total: "", free: "" } }));
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleReschedule = async (eventId: string) => {
    const draft = rsDraft[eventId];
    if (!draft?.start || !draft?.end) { toast.error("Pick a start and end time"); return; }
    try {
      const res = await rescheduleFn({ data: { eventId, startTime: new Date(draft.start).toISOString(), endTime: new Date(draft.end).toISOString(), note: draft.note || undefined } });
      toast.success(`Rescheduled — ${res.notified} attendee(s) notified`);
      setRsDraft((d) => ({ ...d, [eventId]: { start: "", end: "", note: "" } }));
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleSendRescheduleTest = async (eventId: string) => {
    const draft = rsDraft[eventId];
    if (!draft?.start) { toast.error("Pick a new start time first"); return; }
    try {
      await rescheduleTestFn({ data: { eventId, startTime: new Date(draft.start).toISOString(), note: draft.note || undefined } });
      toast.success("Test notification sent — check your notifications");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleTicketStatus = async (ticketId: string, status: "pending" | "confirmed" | "checked_in" | "cancelled" | "refunded") => {
    try {
      await setStatusFn({ data: { ticketId, status } });
      toast.success(`Ticket → ${status}`);
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const searchUsers = async (q: string) => {
    setGrantSearch(q);
    if (q.trim().length < 2) { setSearchResults([]); return; }
    const { data } = await supabase
      .from("profiles")
      .select("id,first_name,last_name,email")
      .or(`email.ilike.%${q}%,first_name.ilike.%${q}%,last_name.ilike.%${q}%`)
      .limit(8);
    setSearchResults((data as ProfileRow[] | null) ?? []);
  };

  const userLabel = (uid: string | null | undefined) => {
    if (!uid) return "—";
    const p = profiles[uid];
    if (!p) return uid.slice(0, 8);
    return `${p.first_name} ${p.last_name}`.trim() || p.email;
  };

  const filtered = events.filter((e) => filter === "all" ? true : e.event_status === filter);
  const ticketsByEvent: Record<string, TicketRow[]> = {};
  tickets.forEach((t) => {
    (ticketsByEvent[t.event_id] = ticketsByEvent[t.event_id] || []).push(t);
  });

  if (loading) return <div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>;

  return (
    <div className="space-y-6">
      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard label="Total events" value={events.length} Icon={Calendar} />
        <StatCard label="Published" value={events.filter(e => e.event_status === "published").length} Icon={CheckCircle2} />
        <StatCard label="Tickets sold" value={tickets.filter(t => t.status === "confirmed" || t.status === "checked_in").length} Icon={Users} />
        <StatCard label="Revenue" value={fmtUSD(events.reduce((s, e) => s + Number(e.total_revenue ?? 0), 0))} Icon={ShieldCheck} />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "published", "draft", "cancelled"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void load()} className="ml-auto gap-1">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Events list */}
      <div className="space-y-3">
        {filtered.length === 0 && (
          <p className="text-sm text-muted-foreground py-8 text-center">No events match this filter.</p>
        )}
        {filtered.map((evt) => {
          const evTickets = ticketsByEvent[evt.id] ?? [];
          const sold = evTickets.filter((t) => t.status === "confirmed" || t.status === "checked_in").length;
          const isOpen = expanded === evt.id;
          return (
            <Card key={evt.id}>
              <CardContent className="py-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{evt.title}</span>
                      <Badge className={statusColor(evt.event_status)} variant="secondary">{evt.event_status}</Badge>
                      {!evt.is_public && <Badge variant="outline">Private</Badge>}
                      {evt.review_status === "pending_review" && <Badge className="bg-amber-100 text-amber-800" variant="secondary">Pending review</Badge>}
                      {evt.review_status === "pending_insurance" && <Badge className="bg-amber-100 text-amber-800" variant="secondary">Pending insurance</Badge>}
                      {evt.review_status === "rejected" && <Badge className="bg-red-100 text-red-800" variant="secondary">Rejected</Badge>}
                      {evt.serves_alcohol && <Badge className="bg-rose-100 text-rose-800" variant="secondary">Alcohol</Badge>}
                      {evt.is_high_risk && <Badge className="bg-orange-100 text-orange-800" variant="secondary">High-risk</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {new Date(evt.start_time).toLocaleString()} · Host: {userLabel(evt.host_id ?? evt.created_by)} · {sold}/{evt.tickets_total ?? evt.capacity} sold
                      {evt.cancellation_reason && <> · Cancelled: {evt.cancellation_reason}</>}
                    </div>
                    {evt.requires_insurance && (
                      <div className="mt-1">
                        {evt.insurance_document_url ? (
                          <button onClick={() => viewInsurance(evt.insurance_document_url!)} className="text-xs text-blue-600 underline underline-offset-2 inline-flex items-center gap-1">
                            <FileText className="h-3 w-3" /> View liability insurance document
                          </button>
                        ) : (
                          <span className="text-xs text-amber-700">Insurance required — not yet uploaded</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {(evt.review_status === "pending_review" || evt.review_status === "pending_insurance") ? (
                      <>
                        <Button size="sm" disabled={!evt.insurance_document_url} onClick={() => reviewEvent(evt.id, "approved")} className="gap-1">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => reviewEvent(evt.id, "rejected")} className="gap-1">
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </>
                    ) : (
                      <>
                        {evt.event_status !== "published" && evt.event_status !== "cancelled" && (
                          <Button size="sm" onClick={() => updateStatus(evt.id, "published")}>
                            Approve
                          </Button>
                        )}
                        {evt.event_status === "published" && (
                          <Button size="sm" variant="outline" onClick={() => updateStatus(evt.id, "draft")}>
                            Unpublish
                          </Button>
                        )}
                      </>
                    )}
                    {evt.event_status !== "cancelled" && (
                      <Button size="sm" variant="destructive" onClick={() => handleCancel(evt.id)} className="gap-1">
                        <Ban className="h-3.5 w-3.5" /> Cancel
                      </Button>
                    )}
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button size="sm" variant="outline" className="gap-1">
                          <Settings2 className="h-3.5 w-3.5" /> Capacity
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-72 space-y-3">
                        <div className="text-xs text-muted-foreground">
                          Sold: {sold} · Current total: {evt.tickets_total ?? evt.capacity}
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="text-[10px] uppercase text-muted-foreground">Capacity</label>
                            <Input
                              type="number"
                              min={sold}
                              placeholder={String(evt.capacity)}
                              value={capDraft[evt.id]?.capacity ?? ""}
                              onChange={(e) => setCapDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { capacity: "", total: "", free: "" }), capacity: e.target.value } }))}
                            />
                          </div>
                          <div>
                            <label className="text-[10px] uppercase text-muted-foreground">Total</label>
                            <Input
                              type="number"
                              min={sold}
                              placeholder={String(evt.tickets_total ?? "")}
                              value={capDraft[evt.id]?.total ?? ""}
                              onChange={(e) => setCapDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { capacity: "", total: "", free: "" }), total: e.target.value } }))}
                            />
                          </div>
                          <div>
                            <label className="text-[10px] uppercase text-muted-foreground">Free</label>
                            <Input
                              type="number"
                              min={0}
                              value={capDraft[evt.id]?.free ?? ""}
                              onChange={(e) => setCapDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { capacity: "", total: "", free: "" }), free: e.target.value } }))}
                            />
                          </div>
                        </div>
                        <Button size="sm" className="w-full" onClick={() => handleAdjustCapacity(evt.id)}>
                          Save
                        </Button>
                      </PopoverContent>
                    </Popover>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button size="sm" variant="outline" className="gap-1">
                          <CalendarClock className="h-3.5 w-3.5" /> Reschedule
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-80 space-y-3">
                        <div className="text-xs text-muted-foreground">
                          Current: {new Date(evt.start_time).toLocaleString()} → {new Date(evt.end_time).toLocaleString()}
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] uppercase text-muted-foreground">New start</label>
                          <Input
                            type="datetime-local"
                            value={rsDraft[evt.id]?.start ?? toLocalInput(evt.start_time)}
                            onChange={(e) => setRsDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { start: "", end: "", note: "" }), start: e.target.value } }))}
                          />
                          <label className="text-[10px] uppercase text-muted-foreground">New end</label>
                          <Input
                            type="datetime-local"
                            value={rsDraft[evt.id]?.end ?? toLocalInput(evt.end_time)}
                            onChange={(e) => setRsDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { start: "", end: "", note: "" }), end: e.target.value } }))}
                          />
                          <Input
                            placeholder="Optional note to attendees"
                            value={rsDraft[evt.id]?.note ?? ""}
                            onChange={(e) => setRsDraft((d) => ({ ...d, [evt.id]: { ...(d[evt.id] ?? { start: "", end: "", note: "" }), note: e.target.value } }))}
                          />
                        </div>
                        {(() => {
                          const draft = rsDraft[evt.id];
                          const previewIso = draft?.start ? new Date(draft.start).toISOString() : evt.start_time;
                          const previewMsg = buildRescheduleMessage(evt.title, previewIso, draft?.note || undefined);
                          const recipientCount = evTickets.filter((t) => t.status === "confirmed" || t.status === "checked_in" || t.status === "pending").length;
                          return (
                            <div className="rounded-md border border-border/60 bg-muted/40 p-2.5 space-y-1.5">
                              <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center justify-between">
                                <span>Notification preview</span>
                                <span>{recipientCount} recipient{recipientCount === 1 ? "" : "s"}</span>
                              </div>
                              <div className="text-xs font-medium">Event rescheduled</div>
                              <div className="text-xs text-muted-foreground whitespace-pre-wrap">{previewMsg}</div>
                            </div>
                          );
                        })()}
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" className="flex-1" onClick={() => handleSendRescheduleTest(evt.id)}>
                            Send test to me
                          </Button>
                          <Button size="sm" className="flex-1" onClick={() => handleReschedule(evt.id)}>
                            Reschedule & notify
                          </Button>
                        </div>
                      </PopoverContent>
                    </Popover>
                    <Button size="sm" variant="ghost" onClick={() => setExpanded(isOpen ? null : evt.id)}>
                      {isOpen ? "Hide" : "Attendees"} ({evTickets.length})
                    </Button>
                  </div>
                </div>

                {isOpen && (
                  <div className="mt-4 border-t border-border/60 pt-4">
                    {evTickets.some((t) => t.status === "pending") && (
                      <div className="mb-3 flex items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        <span>{evTickets.filter((t) => t.status === "pending").length} pending ticket(s) — re-check Stripe for completed payments.</span>
                        <Button size="sm" variant="outline" onClick={() => handleReconcile(evt.id)}>
                          Reconcile pending
                        </Button>
                      </div>
                    )}
                    {evTickets.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No tickets yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {evTickets.map((t) => (
                          <div key={t.id} className="flex items-center justify-between gap-3 text-sm">
                            <div className="min-w-0 flex-1">
                              <span className="font-medium">{userLabel(t.user_id)}</span>
                              <span className="text-muted-foreground ml-2">
                                {t.ticket_type} · {t.status}
                                {Number(t.amount_paid) > 0 && ` · ${fmtUSD(Number(t.amount_paid))}`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Select
                                value={t.status}
                                onValueChange={(v) => handleTicketStatus(t.id, v as "pending" | "confirmed" | "checked_in" | "cancelled" | "refunded")}
                              >
                                <SelectTrigger className="h-8 w-36 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="pending">Pending</SelectItem>
                                  <SelectItem value="confirmed">Confirmed</SelectItem>
                                  <SelectItem value="checked_in">Checked in</SelectItem>
                                  <SelectItem value="cancelled">Cancelled</SelectItem>
                                  <SelectItem value="refunded">Refunded</SelectItem>
                                </SelectContent>
                              </Select>
                              {t.status !== "refunded" && Number(t.amount_paid) > 0 && (
                                <Button size="sm" variant="ghost" onClick={() => handleRefund(t.id)}>
                                  Refund
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Hosting permissions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" /> Hosting permissions
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            All members can host events by default. Use this to suspend or revoke hosting for a specific user
            (e.g. fraud, abuse, platform violations, or safety concerns), or to grant hosting to a non-member.
          </p>
          <div className="space-y-2">

            <div className="flex items-center gap-2">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search by name or email…"
                  value={grantSearch}
                  onChange={(e) => void searchUsers(e.target.value)}
                  className="pl-7"
                />
              </div>
              <Input
                type="date"
                value={grantExpiry}
                onChange={(e) => setGrantExpiry(e.target.value)}
                className="w-44"
                title="Expiry (optional)"
              />
            </div>
            <Input
              placeholder="Notes (optional)"
              value={grantNotes}
              onChange={(e) => setGrantNotes(e.target.value)}
              className="max-w-md"
            />
            {searchResults.length > 0 && (
              <div className="border border-border/60 rounded-md divide-y max-w-md">
                {searchResults.map((u) => (
                  <div key={u.id} className="flex items-center justify-between p-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{`${u.first_name} ${u.last_name}`.trim() || u.email}</div>
                      <div className="text-xs text-muted-foreground truncate">{u.email}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => handleSetPermission(u.id, false, {
                          notes: grantNotes || undefined,
                        })}
                      >
                        Suspend
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => handleSetPermission(u.id, true, {
                          expiresAt: grantExpiry ? new Date(grantExpiry).toISOString() : null,
                          notes: grantNotes || undefined,
                        })}
                      >
                        Grant
                      </Button>
                    </div>

                  </div>
                ))}
              </div>
            )}
          </div>
          {permissions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No explicit host permissions.</p>
          ) : (
            <div className="space-y-1.5">
              {permissions.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 text-sm">
                  <div>
                    <span className="font-medium">{userLabel(p.user_id)}</span>
                    <span className="text-muted-foreground ml-2">
                      {p.source} · {p.active ? "active" : "revoked"}
                      {p.expires_at && ` · expires ${new Date(p.expires_at).toLocaleDateString()}`}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant={p.active ? "outline" : "default"}
                    onClick={() => handleSetPermission(p.user_id, !p.active)}
                  >
                    {p.active ? "Revoke" : "Reactivate"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({ label, value, Icon }: { label: string; value: number | string; Icon: typeof Calendar }) {
  return (
    <Card>
      <CardContent className="py-4 flex items-center justify-between">
        <div>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="serif text-2xl mt-1">{value}</div>
        </div>
        <Icon className="h-5 w-5 text-muted-foreground" />
      </CardContent>
    </Card>
  );
}
