import { showWriteError } from "@/lib/rls-error";
import { useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Plus, Calendar as CalendarIcon, Users, MapPin, Lock, Globe, DollarSign,
  ArrowLeft, Tag as TagIcon, Ticket, MessageSquare, Sparkles, CheckCircle2,
  Search, Filter, Video, Building2, X, ShieldCheck, AlertTriangle, ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import {
  claimFreeTicket,
  postEventMessage,
  toggleCheckIn,
  hostUpdateEvent,
  hostCancelEvent,
  hostRescheduleEvent,
  hostAdjustCapacity,
  hostSetTicketStatus,
  createEventWithBooking,
} from "@/lib/events.functions";
import {
  createEventTicketCheckout,
  cancelMyTicket,
  hostRefundTicket,
  verifyTicketPayment,
  reconcilePendingTickets,

} from "@/lib/event-payments.functions";

import {
  EmbeddedCheckoutProvider,
  EmbeddedCheckout,
} from "@stripe/react-stripe-js";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";

const EVENT_CATEGORIES = [
  "Workshop", "Concert", "Networking", "Class", "Performance",
  "Community", "Fundraiser", "Social", "Meeting", "Other",
];

type LocationType = "in_person" | "online" | "hybrid";
type Participation = "everyone" | "members_only" | "non_members_only";

type Space = { id: string; name: string; description: string | null; capacity: number };
type EventRow = {
  id: string;
  title: string;
  description: string;
  space_id: string;
  start_time: string;
  end_time: string;
  capacity: number;
  is_public: boolean | null;
  ticket_price: number | null;
  tags: string[] | null;
  tickets_sold: number | null;
  tickets_total: number | null;
  event_status: string;
  host_id: string | null;
  created_by: string;
  category: string | null;
  banner_url: string | null;
  location_type: string | null;
  location_details: string | null;
  online_url: string | null;
  participation: string | null;
  review_status: string | null;
  requires_insurance: boolean | null;
  serves_alcohol: boolean | null;
  is_high_risk: boolean | null;
};
type TicketRow = {
  id: string; event_id: string; user_id: string; ticket_type: string;
  status: string; amount_paid: number; checked_in_at: string | null;
  quantity: number | null;
  purchased_at?: string | null;
  created_at?: string | null;
};

const TICKET_STATUS_STYLE: Record<string, string> = {
  available: "bg-sky-50 text-sky-700 border-0",
  reserved: "bg-[var(--business-bg)] text-[var(--business-primary-ink)] border-0",
  pending: "bg-amber-50 text-amber-700 border-0",
  confirmed: "bg-emerald-50 text-emerald-700 border-0",
  checked_in: "bg-emerald-600 text-white border-0",
  cancelled: "bg-zinc-100 text-zinc-600 border-0",
  refunded: "bg-red-50 text-red-700 border-0",
};
const ticketStatusLabel = (s: string) =>
  s === "pending" ? "Pending payment" : s === "checked_in" ? "Checked in" : s.charAt(0).toUpperCase() + s.slice(1);
type MessageRow = { id: string; event_id: string; author_id: string; body: string; created_at: string };

type View =
  | { kind: "list" }
  | { kind: "create" }
  | { kind: "detail"; eventId: string }
  | { kind: "tickets" }
  | { kind: "host" };

const PARTICIPATION_LABEL: Record<Participation, string> = {
  everyone: "Open to all",
  members_only: "Members only",
  non_members_only: "Non-members",
};

function locationLabel(e: EventRow, space?: Space): string {
  const lt = (e.location_type as LocationType) ?? "in_person";
  if (lt === "online") return e.location_details?.trim() || "Online event";
  if (lt === "hybrid") return `Hybrid · ${space?.name ?? e.space_id}`;
  return e.location_details?.trim() || space?.name || e.space_id;
}

export function EventsTab({ isAdmin, userId }: { isAdmin: boolean; userId: string }) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [events, setEvents] = useState<EventRow[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [myTickets, setMyTickets] = useState<TicketRow[]>([]);
  const [canHost, setCanHost] = useState(false);
  const [loading, setLoading] = useState(true);

  // search + filters
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("upcoming");
  const [priceFilter, setPriceFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    const [ev, sp, mt, hp] = await Promise.all([
      supabase.from("events").select("*").order("start_time", { ascending: true }),
      supabase.from("spaces").select("id,name,description,capacity").order("display_order"),
      supabase.from("event_tickets").select("*").eq("user_id", userId),
      supabase.rpc("can_host_event", { _user_id: userId }),
    ]);
    setEvents((ev.data as EventRow[]) ?? []);
    setSpaces((sp.data as Space[]) ?? []);
    setMyTickets((mt.data as TicketRow[]) ?? []);
    setCanHost(!!hp.data);
    setLoading(false);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  // After Stripe checkout returns, reconcile the ticket immediately rather
  // than waiting for the webhook (fallback for missing/delayed webhooks).
  const verifyTicket = useServerFn(verifyTicketPayment);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const purchased = params.get("purchased");
    const sessionId = params.get("session_id");
    if (purchased !== "1" || !sessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await verifyTicket({ data: { sessionId, environment: getStripeEnvironment() } });
        if (cancelled) return;
        if (r.synced) {
          toast.success("Ticket confirmed");
          await load();
        }
      } catch (e) {
        console.error("verifyTicketPayment failed", e);
      } finally {
        const url = new URL(window.location.href);
        url.searchParams.delete("purchased");
        url.searchParams.delete("session_id");
        window.history.replaceState({}, "", url.toString());
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const categories = useMemo(() => {
    const set = new Set<string>();
    events.forEach((e) => { if (e.category) set.add(e.category); });
    return Array.from(set).sort();
  }, [events]);

  const filtered = useMemo(() => {
    const now = Date.now();
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      // Hide events still pending review / insurance / rejected from everyone except the host and admins
      const isOwnEvent = e.host_id === userId || e.created_by === userId;
      const approved = !e.review_status || e.review_status === "approved";
      if (!approved && !isOwnEvent && !isAdmin) return false;
      if (q) {
        const hay = `${e.title} ${e.description} ${e.category ?? ""} ${(e.tags ?? []).join(" ")} ${e.location_details ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (categoryFilter !== "all" && e.category !== categoryFilter) return false;
      if (locationFilter !== "all" && ((e.location_type as LocationType) ?? "in_person") !== locationFilter) return false;
      if (priceFilter === "free" && Number(e.ticket_price ?? 0) > 0) return false;
      if (priceFilter === "paid" && Number(e.ticket_price ?? 0) <= 0) return false;
      const end = new Date(e.end_time).getTime();
      if (statusFilter === "upcoming" && (e.event_status === "cancelled" || end < now)) return false;
      if (statusFilter === "past" && end >= now) return false;
      if (statusFilter === "cancelled" && e.event_status !== "cancelled") return false;
      return true;
    });
  }, [events, query, categoryFilter, statusFilter, priceFilter, locationFilter, userId, isAdmin]);

  const hasActiveFilters = query.trim() !== "" || categoryFilter !== "all" || priceFilter !== "all" || locationFilter !== "all" || statusFilter !== "upcoming";

  if (view.kind === "create") {
    return <CreateEventForm spaces={spaces} userId={userId} onCancel={() => setView({ kind: "list" })} onCreated={() => { setView({ kind: "list" }); void load(); }} />;
  }
  if (view.kind === "detail") {
    return <EventDetail eventId={view.eventId} userId={userId} isAdmin={isAdmin} canHost={canHost} spaces={spaces} onBack={() => { setView({ kind: "list" }); void load(); }} />;
  }
  if (view.kind === "tickets") {
    return <MyTickets userId={userId} onBack={() => setView({ kind: "list" })} onOpen={(id) => setView({ kind: "detail", eventId: id })} />;
  }
  if (view.kind === "host") {
    return <HostDashboard userId={userId} onBack={() => setView({ kind: "list" })} onOpen={(id) => setView({ kind: "detail", eventId: id })} onCreate={() => setView({ kind: "create" })} />;
  }

  const ticketEventIds = new Set(myTickets.filter((t) => t.status !== "refunded" && t.status !== "cancelled").map((t) => t.event_id));
  const selectClass = "border border-border rounded-md px-2.5 py-2 text-sm bg-white min-w-0";

  return (
    <div className="p-4 sm:p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h2 className="text-xl font-bold">Community Events</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setView({ kind: "tickets" })}>
            <Ticket className="h-4 w-4 mr-1.5" /> My Tickets
          </Button>
          {(canHost || isAdmin) && (
            <Button variant="outline" size="sm" onClick={() => setView({ kind: "host" })}>
              <Sparkles className="h-4 w-4 mr-1.5" /> Host Dashboard
            </Button>
          )}
          {(canHost || isAdmin) && (
            <Button onClick={() => setView({ kind: "create" })} className="text-white border-0" style={{ background: "linear-gradient(135deg, hsl(24 95% 53%), hsl(160 84% 39%))" }}>
              <Plus className="h-4 w-4 mr-1.5" /> Create Event
            </Button>
          )}
        </div>
      </div>

      {/* Search + filters */}
      <div className="mb-6 space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search events by name, category, tag…"
            className="w-full border border-border rounded-lg pl-9 pr-9 py-2.5 text-sm"
          />
          {query && (
            <button onClick={() => setQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground pr-1">
            <Filter className="h-3.5 w-3.5" /> Filters
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectClass}>
            <option value="upcoming">Upcoming</option>
            <option value="past">Past</option>
            <option value="cancelled">Cancelled</option>
            <option value="all">All statuses</option>
          </select>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={selectClass}>
            <option value="all">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={priceFilter} onChange={(e) => setPriceFilter(e.target.value)} className={selectClass}>
            <option value="all">Any price</option>
            <option value="free">Free</option>
            <option value="paid">Paid</option>
          </select>
          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className={selectClass}>
            <option value="all">Any location</option>
            <option value="in_person">In person</option>
            <option value="online">Online</option>
            <option value="hybrid">Hybrid</option>
          </select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" className="col-span-2 sm:col-auto" onClick={() => { setQuery(""); setCategoryFilter("all"); setStatusFilter("upcoming"); setPriceFilter("all"); setLocationFilter("all"); }}>
              Clear
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center text-muted-foreground text-sm">Loading events…</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-muted-foreground">
          <CalendarIcon className="h-10 w-10 mx-auto mb-3 opacity-40" />
          <div className="font-medium text-foreground mb-1">{events.length === 0 ? "No events yet" : "No events match your filters"}</div>
          <div className="text-sm">{events.length === 0 ? ((canHost || isAdmin) ? "Create the first community event." : "Check back soon!") : "Try adjusting your search or filters."}</div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((e) => (
            <EventCard key={e.id} event={e} space={spaces.find((s) => s.id === e.space_id)} hasTicket={ticketEventIds.has(e.id)} onOpen={() => setView({ kind: "detail", eventId: e.id })} />
          ))}
        </div>
      )}
    </div>
  );
}

function EventCard({ event, space, hasTicket, onOpen }: { event: EventRow; space?: Space; hasTicket: boolean; onOpen: () => void }) {
  const start = new Date(event.start_time);
  const end = new Date(event.end_time);
  const cap = event.tickets_total ?? event.capacity;
  const sold = event.tickets_sold ?? 0;
  const remaining = Math.max(0, cap - sold);
  const isCancelled = event.event_status === "cancelled";
  const lt = (event.location_type as LocationType) ?? "in_person";
  const participation = (event.participation as Participation) ?? "everyone";
  return (
    <button type="button" onClick={onOpen} className="text-left rounded-xl border border-border/60 bg-white overflow-hidden hover:shadow-md transition-shadow flex flex-col">
      {event.banner_url ? (
        <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
          <img src={event.banner_url} alt={event.title} loading="lazy" className="h-full w-full object-cover" />
        </div>
      ) : (
        <div className="aspect-[16/9] w-full flex items-center justify-center" style={{ background: "linear-gradient(135deg, hsl(24 95% 53% / 0.12), hsl(160 84% 39% / 0.12))" }}>
          <CalendarIcon className="h-8 w-8 text-muted-foreground/50" />
        </div>
      )}
      <div className="p-5 flex flex-col flex-1">
        <div className="flex items-start justify-between mb-2 gap-2">
          <h3 className="font-semibold text-base leading-tight">{event.title}</h3>
          <div className="flex flex-col gap-1 items-end shrink-0">
            {isCancelled && <Badge className="bg-red-50 text-red-700 border-0 text-[10px]">Cancelled</Badge>}
            {event.review_status === "pending_review" && <Badge className="bg-amber-50 text-amber-700 border-0 text-[10px]">Pending review</Badge>}
            {event.review_status === "pending_insurance" && <Badge className="bg-amber-50 text-amber-700 border-0 text-[10px]">Pending insurance</Badge>}
            {event.review_status === "rejected" && <Badge className="bg-red-50 text-red-700 border-0 text-[10px]">Rejected</Badge>}
            {event.is_public ? (
              <Badge className="bg-emerald-50 text-emerald-700 border-0 text-[10px] gap-1"><Globe className="h-3 w-3" />Public</Badge>
            ) : (
              <Badge className="bg-purple-50 text-purple-700 border-0 text-[10px] gap-1"><Lock className="h-3 w-3" />Private</Badge>
            )}
            {hasTicket && <Badge className="bg-amber-50 text-amber-700 border-0 text-[10px] gap-1"><Ticket className="h-3 w-3" />Ticketed</Badge>}
          </div>
        </div>
        {(event.category || participation !== "everyone") && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {event.category && <Badge variant="secondary" className="text-[10px] gap-1"><TagIcon className="h-3 w-3" />{event.category}</Badge>}
            {participation !== "everyone" && <Badge variant="outline" className="text-[10px]">{PARTICIPATION_LABEL[participation]}</Badge>}
          </div>
        )}
        <p className="text-sm text-muted-foreground line-clamp-2 mb-3">{event.description}</p>
        <div className="space-y-1.5 text-xs text-muted-foreground mt-auto">
          <div className="flex items-center gap-1.5"><CalendarIcon className="h-3.5 w-3.5 shrink-0" />{start.toLocaleDateString()} · {start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })} – {end.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })}</div>
          <div className="flex items-center gap-1.5">{lt === "online" ? <Video className="h-3.5 w-3.5 shrink-0" /> : lt === "hybrid" ? <Globe className="h-3.5 w-3.5 shrink-0" /> : <MapPin className="h-3.5 w-3.5 shrink-0" />}<span className="truncate">{locationLabel(event, space)}</span></div>
          <div className="flex items-center gap-1.5"><Users className="h-3.5 w-3.5 shrink-0" />{sold} sold · {remaining} remaining of {cap}</div>
          {event.ticket_price && Number(event.ticket_price) > 0 ? (
            <div className="flex items-center gap-1.5 text-emerald-700 font-medium"><DollarSign className="h-3.5 w-3.5 shrink-0" />${Number(event.ticket_price).toFixed(2)}</div>
          ) : (
            <div className="flex items-center gap-1.5 text-emerald-700 font-medium">Free</div>
          )}
        </div>
      </div>
    </button>
  );
}

function EventDetail({ eventId, userId, isAdmin, canHost, spaces, onBack }: { eventId: string; userId: string; isAdmin: boolean; canHost: boolean; spaces: Space[]; onBack: () => void }) {
  const [event, setEvent] = useState<EventRow | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [myTicket, setMyTicket] = useState<TicketRow | null>(null);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, { first_name: string; last_name: string; email: string }>>({});
  const [membershipMap, setMembershipMap] = useState<Record<string, string>>({});
  const [reconcileLog, setReconcileLog] = useState<Array<{ id: string; created_at: string; admin_id: string; metadata: Record<string, unknown> | null }>>([]);
  const [msgBody, setMsgBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkoutSecret, setCheckoutSecret] = useState<string | null>(null);
  const [qty, setQty] = useState(1);

  const claim = useServerFn(claimFreeTicket);
  const post = useServerFn(postEventMessage);
  const toggle = useServerFn(toggleCheckIn);
  const buyTicket = useServerFn(createEventTicketCheckout);
  const cancelTicket = useServerFn(cancelMyTicket);
  const updateEvent = useServerFn(hostUpdateEvent);
  const cancelEventFn = useServerFn(hostCancelEvent);
  const rescheduleFn = useServerFn(hostRescheduleEvent);
  const adjustCap = useServerFn(hostAdjustCapacity);
  const setTicketStatusFn = useServerFn(hostSetTicketStatus);
  const refundTicketFn = useServerFn(hostRefundTicket);
  const reconcileFn = useServerFn(reconcilePendingTickets);


  const isHost = event && (event.host_id === userId || event.created_by === userId);
  const canManage = isAdmin || isHost;

  const load = useCallback(async () => {
    const [ev, msgs, mine, all, audit] = await Promise.all([
      supabase.from("events").select("*").eq("id", eventId).maybeSingle(),
      supabase.from("event_messages").select("*").eq("event_id", eventId).order("created_at", { ascending: false }),
      supabase
        .from("event_tickets")
        .select("*")
        .eq("event_id", eventId)
        .eq("user_id", userId)
        .not("status", "in", "(cancelled,refunded,expired)")
        .order("purchased_at", { ascending: false })
        .limit(1),
      supabase.from("event_tickets").select("*").eq("event_id", eventId),
      supabase.from("admin_audit_log")
        .select("id, created_at, admin_id, metadata")
        .eq("action", "reconcile_pending_tickets")
        .eq("target_table", "event_tickets")
        .eq("target_id", eventId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    setEvent(ev.data as EventRow | null);
    setMessages((msgs.data as MessageRow[]) ?? []);
    const mineRows = (mine.data as TicketRow[] | null) ?? [];
    setMyTicket(mineRows[0] ?? null);
    setTickets((all.data as TicketRow[]) ?? []);
    setReconcileLog((audit.data as Array<{ id: string; created_at: string; admin_id: string; metadata: Record<string, unknown> | null }>) ?? []);

    const ids = new Set<string>();
    ((all.data as TicketRow[]) ?? []).forEach((t) => ids.add(t.user_id));
    ((msgs.data as MessageRow[]) ?? []).forEach((m) => ids.add(m.author_id));
    ((audit.data as Array<{ admin_id: string }>) ?? []).forEach((a) => ids.add(a.admin_id));
    if (ids.size) {
      const { data: pf } = await supabase.from("profiles").select("id,first_name,last_name,email").in("id", Array.from(ids));
      const map: Record<string, { first_name: string; last_name: string; email: string }> = {};
      (pf as { id: string; first_name: string; last_name: string; email: string }[] | null)?.forEach((p) => { map[p.id] = { first_name: p.first_name, last_name: p.last_name, email: p.email }; });
      setProfilesMap(map);

      // Membership type per attendee (host/admin attendee panel)
      const attendeeIds = Array.from(new Set(((all.data as TicketRow[]) ?? []).map((t) => t.user_id)));
      if (attendeeIds.length) {
        const { data: mem } = await supabase
          .from("members")
          .select("user_id, status, membership_types(name)")
          .in("user_id", attendeeIds);
        const mmap: Record<string, string> = {};
        for (const row of (mem ?? []) as Array<{ user_id: string; status: string; membership_types: { name: string } | null }>) {
          const name = row.membership_types?.name;
          if (!name) continue;
          if (!mmap[row.user_id] || row.status === "active") mmap[row.user_id] = name;
        }
        setMembershipMap(mmap);
      }
    }
  }, [eventId, userId]);

  useEffect(() => { void load(); }, [load]);

  const onClaim = async () => {
    setBusy(true);
    try {
      await claim({ data: { eventId, quantity: qty } });
      toast.success(qty > 1 ? `${qty} tickets claimed` : "Ticket claimed");
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };

  const onBuy = async () => {
    setBusy(true);
    try {
      const cs = await buyTicket({ data: { eventId, userId, quantity: qty, returnUrl: `${window.location.origin}/dashboard?tab=events&purchased=1&session_id={CHECKOUT_SESSION_ID}`, environment: getStripeEnvironment() } });
      setCheckoutSecret(cs);
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };

  const onCancel = async (t: TicketRow) => {
    setBusy(true);
    try {
      const r = await cancelTicket({ data: { ticketId: t.id, environment: getStripeEnvironment() } });
      toast.success(r.status === "refunded" ? "Ticket cancelled and refunded" : "Ticket cancelled");
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };

  const onPostMessage = async () => {
    if (!msgBody.trim()) return;
    setBusy(true);
    try {
      await post({ data: { eventId, body: msgBody } });
      setMsgBody("");
      toast.success("Update posted");
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };

  const onToggleCheckIn = async (t: TicketRow) => {
    try {
      await toggle({ data: { ticketId: t.id, checkedIn: t.status !== "checked_in" } });
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    }
  };

  const onHostCancelTicket = async (t: TicketRow) => {
    if (!window.confirm("Cancel this attendee's ticket? They will be notified.")) return;
    try {
      await setTicketStatusFn({ data: { ticketId: t.id, status: "cancelled" } });
      toast.success("Ticket cancelled");
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    }
  };

  const onHostRefundTicket = async (t: TicketRow) => {
    if (!window.confirm("Refund this attendee's payment via Stripe?")) return;
    try {
      await refundTicketFn({ data: { ticketId: t.id, environment: getStripeEnvironment() } });
      toast.success("Ticket refunded");
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    }
  };

  const onReconcile = async () => {
    setBusy(true);
    try {
      const r = await reconcileFn({ data: { eventId, environment: getStripeEnvironment() } });
      if (r.checked === 0) {
        toast.success("No pending tickets to reconcile");
      } else {
        toast.success(`Reconciled ${r.confirmed}/${r.checked} pending tickets${r.stillPending ? ` · ${r.stillPending} still unpaid` : ""}`);
      }
      await load();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };


  if (!event) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  const cap = event.tickets_total ?? event.capacity;
  const sold = event.tickets_sold ?? 0;
  const remaining = Math.max(0, cap - sold);
  const start = new Date(event.start_time);
  const end = new Date(event.end_time);
  const isFree = !event.ticket_price || Number(event.ticket_price) === 0;
  const cancelled = event.event_status === "cancelled";
  const lt = (event.location_type as LocationType) ?? "in_person";
  const participation = (event.participation as Participation) ?? "everyone";
  const space = spaces.find((s) => s.id === event.space_id);
  const hostProfile = event.host_id ? profilesMap[event.host_id] : undefined;
  const hostName = hostProfile ? `${hostProfile.first_name} ${hostProfile.last_name}`.trim() || hostProfile.email : null;

  if (checkoutSecret) {
    return (
      <div className="p-6 md:p-10 max-w-3xl mx-auto">
        <button onClick={() => setCheckoutSecret(null)} className="text-sm text-muted-foreground mb-4 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Cancel</button>
        <EmbeddedCheckoutProvider stripe={getStripe()} options={{ fetchClientSecret: async () => checkoutSecret }}>
          <EmbeddedCheckout />
        </EmbeddedCheckoutProvider>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 md:p-10">
      <button onClick={onBack} className="text-sm text-muted-foreground mb-4 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Back to events</button>
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="rounded-2xl border border-border/60 bg-white overflow-hidden">
            {event.banner_url && (
              <div className="aspect-[21/9] w-full overflow-hidden bg-muted">
                <img src={event.banner_url} alt={event.title} className="h-full w-full object-cover" />
              </div>
            )}
            <div className="p-6">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    {event.category && <Badge variant="secondary" className="text-[11px] gap-1"><TagIcon className="h-3 w-3" />{event.category}</Badge>}
                    {participation !== "everyone" && <Badge variant="outline" className="text-[11px]">{PARTICIPATION_LABEL[participation]}</Badge>}
                  </div>
                  <h1 className="text-2xl font-bold">{event.title}</h1>
                  <p className="text-sm text-muted-foreground mt-1">{start.toLocaleString()} – {end.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>
                </div>
                {cancelled && <Badge className="bg-red-50 text-red-700 border-0 shrink-0">Cancelled</Badge>}
              </div>
              <p className="text-sm whitespace-pre-wrap">{event.description}</p>

              <div className="grid sm:grid-cols-2 gap-3 mt-4 pt-4 border-t border-border/60 text-sm">
                <div className="flex items-start gap-2">
                  {lt === "online" ? <Video className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" /> : lt === "hybrid" ? <Globe className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" /> : <MapPin className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />}
                  <div>
                    <div className="text-muted-foreground text-xs">{lt === "online" ? "Online" : lt === "hybrid" ? "Hybrid" : "Location"}</div>
                    <div className="font-medium">{locationLabel(event, space)}</div>
                    {(lt === "online" || lt === "hybrid") && event.online_url && (
                      <a href={event.online_url} target="_blank" rel="noopener noreferrer" className="text-xs text-emerald-700 underline break-all">{event.online_url}</a>
                    )}
                  </div>
                </div>
                {hostName && (
                  <div className="flex items-start gap-2">
                    <Sparkles className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                    <div><div className="text-muted-foreground text-xs">Host</div><div className="font-medium">{hostName}</div></div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4 mt-4 pt-4 border-t border-border/60 text-sm">
                <div><div className="text-muted-foreground text-xs">Capacity</div><div className="font-medium">{sold} / {cap}</div></div>
                <div><div className="text-muted-foreground text-xs">Remaining</div><div className="font-medium">{remaining}</div></div>
                <div><div className="text-muted-foreground text-xs">Price</div><div className="font-medium">{isFree ? "Free" : `$${Number(event.ticket_price).toFixed(2)}`}</div></div>
              </div>
            </div>
          </div>

          {/* Messages / updates */}
          <div className="rounded-2xl border border-border/60 bg-white p-6">
            <div className="flex items-center gap-2 mb-3"><MessageSquare className="h-4 w-4" /><h3 className="font-semibold text-sm">Event Updates</h3></div>
            {canManage && (
              <div className="mb-4">
                <textarea value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Post an update for attendees…" rows={2} className="w-full border border-border rounded-md px-3 py-2 text-sm resize-none" />
                <div className="flex justify-end mt-2">
                  <Button size="sm" onClick={onPostMessage} disabled={busy || !msgBody.trim()}>Post update</Button>
                </div>
              </div>
            )}
            {messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">No updates yet.</p>
            ) : (
              <div className="space-y-3">
                {messages.map((m) => {
                  const p = profilesMap[m.author_id];
                  const name = p ? `${p.first_name} ${p.last_name}`.trim() || p.email : "Host";
                  return (
                    <div key={m.id} className="text-sm border-l-2 border-orange-300 pl-3">
                      <div className="text-xs text-muted-foreground">{name} · {new Date(m.created_at).toLocaleString()}</div>
                      <div className="whitespace-pre-wrap">{m.body}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Attendees (host/admin only) */}
          {canManage && (
            <div className="rounded-2xl border border-border/60 bg-white p-6">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2"><Users className="h-4 w-4" /><h3 className="font-semibold text-sm">Attendees ({tickets.length})</h3></div>
                {tickets.some((t) => t.status === "pending") && (
                  <Button size="sm" variant="outline" onClick={onReconcile} disabled={busy}>
                    Reconcile pending
                  </Button>
                )}
              </div>
              {tickets.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tickets yet.</p>
              ) : (
                <div className="divide-y divide-border/60">
                  {tickets.map((t) => {
                    const p = profilesMap[t.user_id];
                    const name = p ? `${p.first_name} ${p.last_name}`.trim() || p.email : t.user_id.slice(0, 8);
                    const email = p?.email;
                    const membership = membershipMap[t.user_id];
                    const isActive = t.status === "confirmed" || t.status === "checked_in" || t.status === "pending";
                    const isPaid = t.ticket_type === "paid" && Number(t.amount_paid) > 0 && t.status !== "refunded";
                    const payState = t.ticket_type === "free"
                      ? "Free"
                      : Number(t.amount_paid) > 0
                        ? `Paid · $${Number(t.amount_paid).toFixed(2)}`
                        : t.status === "pending" ? "Payment pending" : "Unpaid";
                    const purchased = t.purchased_at ?? t.created_at;
                    return (
                      <div key={t.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{name}</div>
                          {email && (
                            <div className="text-xs text-muted-foreground truncate">
                              <a href={`mailto:${email}`} className="hover:underline">{email}</a>
                            </div>
                          )}
                          <div className="text-xs text-muted-foreground">
                            {membership ?? "No membership"}
                            {" · "}{t.ticket_type}
                            {(t.quantity ?? 1) > 1 && ` ×${t.quantity}`}
                            {" · "}{ticketStatusLabel(t.status)}
                            {" · "}{payState}
                            {purchased && ` · registered ${new Date(purchased).toLocaleDateString()}`}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(t.status === "confirmed" || t.status === "checked_in") && (
                            <Button size="sm" variant={t.status === "checked_in" ? "secondary" : "outline"} onClick={() => onToggleCheckIn(t)}>
                              {t.status === "checked_in" ? <><CheckCircle2 className="h-3 w-3 mr-1" /> Checked in</> : "Check in"}
                            </Button>
                          )}
                          {isActive && (
                            <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" onClick={() => onHostCancelTicket(t)}>
                              Cancel
                            </Button>
                          )}
                          {isPaid && (
                            <Button size="sm" variant="outline" className="text-amber-700 hover:text-amber-800" onClick={() => onHostRefundTicket(t)}>
                              Refund
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Reconciliation log (host/admin only — RLS-scoped to events they own) */}
          {canManage && reconcileLog.length > 0 && (
            <div className="rounded-2xl border border-border/60 bg-white p-6">
              <div className="flex items-center gap-2 mb-3">
                <CheckCircle2 className="h-4 w-4" />
                <h3 className="font-semibold text-sm">Reconciliation log</h3>
              </div>
              <div className="divide-y divide-border/60">
                {reconcileLog.map((row) => {
                  const meta = (row.metadata ?? {}) as {
                    summary?: { total?: number; checked?: number; confirmed?: number; stillPending?: number; missingSession?: number };
                    actor_role?: string;
                    environment?: string;
                    tickets?: Array<{ stripe_session_id?: string | null; outcome?: string }>;
                  };
                  const s = meta.summary ?? {};
                  const p = profilesMap[row.admin_id];
                  const who = p ? `${p.first_name} ${p.last_name}`.trim() || p.email : row.admin_id.slice(0, 8);
                  const sessions = (meta.tickets ?? [])
                    .map((t) => t.stripe_session_id)
                    .filter((x): x is string => !!x);
                  return (
                    <div key={row.id} className="py-2.5 text-xs">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-medium">{who} <span className="text-muted-foreground">({meta.actor_role ?? "—"})</span></span>
                        <span className="text-muted-foreground">{new Date(row.created_at).toLocaleString()}</span>
                      </div>
                      <div className="text-muted-foreground mt-0.5">
                        Checked {s.checked ?? 0} · confirmed {s.confirmed ?? 0}
                        {s.stillPending ? ` · still pending ${s.stillPending}` : ""}
                        {s.missingSession ? ` · missing session ${s.missingSession}` : ""}
                        {meta.environment ? ` · ${meta.environment}` : ""}
                      </div>
                      {sessions.length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Stripe sessions ({sessions.length})</summary>
                          <ul className="mt-1 ml-4 list-disc font-mono break-all">
                            {sessions.map((id) => <li key={id}>{id}</li>)}
                          </ul>
                        </details>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}


          {/* Host Tools (host or admin) */}
          {canManage && !cancelled && (
            <HostToolsPanel
              event={event}
              busy={busy}
              setBusy={setBusy}
              onChanged={load}
              updateEvent={updateEvent}
              cancelEventFn={cancelEventFn}
              rescheduleFn={rescheduleFn}
              adjustCap={adjustCap}
            />
          )}
        </div>

        {/* Ticket panel */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-border/60 bg-white p-6 sticky top-4">
            <h3 className="font-semibold text-base mb-3">Get your ticket</h3>
            {cancelled ? (
              <p className="text-sm text-red-600">Event cancelled.</p>
            ) : myTicket && myTicket.status !== "refunded" && myTicket.status !== "cancelled" ? (
              <div className="text-sm space-y-3">
                <div>
                  <Badge className={`${TICKET_STATUS_STYLE[myTicket.status] ?? "bg-muted text-foreground border-0"} mb-2`}>{ticketStatusLabel(myTicket.status)}</Badge>
                  <p className="text-foreground font-medium">
                    You have {myTicket.quantity ?? 1} {myTicket.ticket_type} ticket{(myTicket.quantity ?? 1) === 1 ? "" : "s"}.
                  </p>
                  {myTicket.status === "pending" ? (
                    <p className="text-xs text-amber-700 mt-1">
                      Payment is still processing. Your seat is held and you have chat access; the ticket will confirm automatically once Stripe completes.
                    </p>
                  ) : myTicket.status === "confirmed" ? (
                    <p className="text-xs text-emerald-700 mt-1">Confirmed — you have full access to event updates and chat.</p>
                  ) : myTicket.status === "checked_in" ? (
                    <p className="text-xs text-emerald-700 mt-1">Checked in at the event.</p>
                  ) : null}
                </div>
                {(myTicket.status === "confirmed" || myTicket.status === "pending") && (
                  <Button onClick={() => onCancel(myTicket)} disabled={busy} variant="outline" size="sm" className="w-full text-red-600 hover:text-red-700">
                    {myTicket.ticket_type === "paid" && Number(myTicket.amount_paid) > 0 ? "Cancel & request refund" : "Cancel ticket"}
                  </Button>
                )}
              </div>
            ) : remaining <= 0 ? (
              <p className="text-sm text-red-600">Sold out</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-muted-foreground block mb-1">Quantity</label>
                  <select value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-full border border-border rounded-md px-3 py-2 text-sm bg-white">
                    {Array.from({ length: Math.min(10, remaining) }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
                {isFree ? (
                  <Button onClick={onClaim} disabled={busy} className="w-full">Claim free ticket{qty > 1 ? `s (${qty})` : ""}</Button>
                ) : (
                  <Button onClick={onBuy} disabled={busy} className="w-full">Buy {qty > 1 ? `${qty} tickets` : "ticket"} — ${(Number(event.ticket_price) * qty).toFixed(2)}</Button>
                )}
                <p className="text-[11px] text-muted-foreground text-center">{remaining} remaining</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MyTickets({ userId, onBack, onOpen }: { userId: string; onBack: () => void; onOpen: (eventId: string) => void }) {
  const [rows, setRows] = useState<(TicketRow & { event?: EventRow })[]>([]);
  useEffect(() => {
    (async () => {
      const { data: tickets } = await supabase.from("event_tickets").select("*").eq("user_id", userId).order("purchased_at", { ascending: false });
      const ids = Array.from(new Set((tickets ?? []).map((t) => (t as TicketRow).event_id)));
      const { data: events } = ids.length ? await supabase.from("events").select("*").in("id", ids) : { data: [] };
      const evMap = new Map<string, EventRow>(((events as EventRow[]) ?? []).map((e) => [e.id, e]));
      setRows(((tickets as TicketRow[]) ?? []).map((t) => ({ ...t, event: evMap.get(t.event_id) })));
    })();
  }, [userId]);
  return (
    <div className="p-4 sm:p-6 md:p-10">
      <button onClick={onBack} className="text-sm text-muted-foreground mb-4 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Back</button>
      <h2 className="text-xl font-bold mb-4">My Tickets</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No tickets yet.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((t) => (
            <button key={t.id} onClick={() => t.event && onOpen(t.event.id)} className="w-full text-left rounded-xl border border-border/60 bg-white p-4 hover:shadow-sm transition">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{t.event?.title ?? "Event"}</div>
                  <div className="text-xs text-muted-foreground">{t.event && new Date(t.event.start_time).toLocaleString()}</div>
                </div>
                <Badge className={TICKET_STATUS_STYLE[t.status] ?? "bg-muted text-foreground border-0"}>{ticketStatusLabel(t.status)}</Badge>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HostDashboard({ userId, onBack, onOpen, onCreate }: { userId: string; onBack: () => void; onOpen: (id: string) => void; onCreate: () => void }) {
  const [events, setEvents] = useState<EventRow[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("events").select("*").eq("host_id", userId).order("start_time", { ascending: false });
      setEvents((data as EventRow[]) ?? []);
    })();
  }, [userId]);
  return (
    <div className="p-4 sm:p-6 md:p-10">
      <div className="flex items-center justify-between mb-4">
        <button onClick={onBack} className="text-sm text-muted-foreground inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Back</button>
        <Button onClick={onCreate} size="sm"><Plus className="h-4 w-4 mr-1" /> New event</Button>
      </div>
      <h2 className="text-xl font-bold mb-4">Host Dashboard</h2>
      {events.length === 0 ? (
        <p className="text-muted-foreground text-sm">You haven't created any events yet.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {events.map((e) => (
            <button key={e.id} onClick={() => onOpen(e.id)} className="text-left rounded-xl border border-border/60 bg-white p-4 hover:shadow-sm transition">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium">{e.title}</div>
                <Badge className="bg-muted text-foreground border-0 text-[10px]">{e.event_status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-1">{new Date(e.start_time).toLocaleString()}</div>
              <div className="text-xs mt-2">{e.tickets_sold ?? 0} / {e.tickets_total ?? e.capacity} sold</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


function CreateEventForm({ spaces, userId, onCancel, onCreated }: { spaces: Space[]; userId: string; onCancel: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");
  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? "");
  const [locationType, setLocationType] = useState<LocationType>("in_person");
  const [locationDetails, setLocationDetails] = useState("");
  const [onlineUrl, setOnlineUrl] = useState("");
  const [participation, setParticipation] = useState<Participation>("everyone");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState("18:00");
  const [duration, setDuration] = useState(2);
  const [isPublic, setIsPublic] = useState(true);
  const [capacity, setCapacity] = useState(spaces[0]?.capacity ?? 10);
  const [isTicketed, setIsTicketed] = useState(false);
  const [ticketPrice, setTicketPrice] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [servesAlcohol, setServesAlcohol] = useState(false);
  const [isHighRisk, setIsHighRisk] = useState(false);
  const [insuranceFile, setInsuranceFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const createEvt = useServerFn(createEventWithBooking);

  const selectedSpace = spaces.find((s) => s.id === spaceId);
  const addTag = () => { const t = tagInput.trim(); if (t && !tags.includes(t)) setTags([...tags, t]); setTagInput(""); };

  const isPaidEvent = isTicketed && ticketPrice > 0;
  const requiresInsurance = servesAlcohol || isPaidEvent || isHighRisk;

  const submit = async () => {
    if (!title.trim() || !description.trim() || !spaceId) { toast.error("Please fill in all required fields"); return; }
    if ((locationType === "online" || locationType === "hybrid") && !onlineUrl.trim()) { toast.error("Add an online link for online/hybrid events"); return; }
    if (!agreedToTerms) { toast.error("Please accept the Host Responsibility Agreement before publishing"); return; }
    if (requiresInsurance && !insuranceFile) { toast.error("This event requires liability insurance. Please upload your insurance document before publishing."); return; }
    setSubmitting(true);

    // Upload insurance document if required
    let insuranceUrl: string | null = null;
    if (requiresInsurance && insuranceFile) {
      const safeName = insuranceFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${userId}/${crypto.randomUUID()}-${safeName}`;
      const { error: upErr } = await supabase.storage.from("event-insurance").upload(path, insuranceFile, { upsert: false });
      if (upErr) { setSubmitting(false); toast.error(`Insurance upload failed: ${upErr.message}`); return; }
      insuranceUrl = path;
    }

    const reviewStatus = requiresInsurance ? "pending_review" : "approved";
    void reviewStatus;
    const start = new Date(`${date}T${startTime}:00`);
    const end = new Date(start.getTime() + duration * 60 * 60 * 1000);
    try {
      const res = await createEvt({ data: {
        title: title.trim(),
        description: description.trim(),
        category: category.trim() || null,
        bannerUrl: bannerUrl.trim() || null,
        spaceId,
        locationType,
        locationDetails: locationDetails.trim() || null,
        onlineUrl: onlineUrl.trim() || null,
        participation,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        capacity,
        isPublic,
        ticketPrice: isTicketed ? ticketPrice : 0,
        tags,
        servesAlcohol,
        isHighRisk,
        requiresInsurance,
        insuranceDocumentUrl: insuranceUrl,
      } });
      setSubmitting(false);
      const breakdown = res.price.total > 0
        ? ` Space ${res.price.spaceCost.toFixed(2)}${res.price.cleaningFee ? ` + cleaning ${res.price.cleaningFee.toFixed(2)}` : ""} = $${res.price.total.toFixed(2)}.`
        : "";
      toast.success((requiresInsurance ? "Event submitted for review." : "Event created and space reserved.") + breakdown);
      onCreated();
    } catch (e: unknown) {
      setSubmitting(false);
      showWriteError(e, "Failed to create event");
    }
  };

  const inputClass = "w-full border border-border rounded-md px-3 py-2 text-sm";

  return (
    <div className="p-4 sm:p-6 md:p-10">
      <div className="flex items-start gap-3 mb-6">
        <button onClick={onCancel} className="p-2 -ml-2 rounded-md hover:bg-muted mt-1"><ArrowLeft className="h-4 w-4" /></button>
        <div><h2 className="text-2xl font-bold">Create Event</h2></div>
      </div>
      <div className="rounded-2xl border border-border/60 bg-white p-5 sm:p-6 md:p-8 max-w-3xl mx-auto space-y-6">
        <div>
          <label className="text-sm font-medium block mb-1.5">Event Title *</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Description *</label>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={`${inputClass} resize-none`} />
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium block mb-1.5">Category</label>
            <input value={category} onChange={(e) => setCategory(e.target.value)} list="event-categories" placeholder="e.g. Workshop" className={inputClass} />
            <datalist id="event-categories">{EVENT_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <div>
            <label className="text-sm font-medium block mb-1.5">Banner image URL</label>
            <input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} placeholder="https://…" className={inputClass} />
          </div>
        </div>
        {bannerUrl.trim() && (
          <div className="aspect-[21/9] w-full overflow-hidden rounded-lg border border-border/60 bg-muted">
            <img src={bannerUrl} alt="Banner preview" className="h-full w-full object-cover" />
          </div>
        )}

        {/* Location type */}
        <div>
          <label className="text-sm font-medium block mb-2">Event Format</label>
          <div className="grid grid-cols-3 gap-2">
            {([
              { v: "in_person", label: "In person", icon: Building2 },
              { v: "online", label: "Online", icon: Video },
              { v: "hybrid", label: "Hybrid", icon: Globe },
            ] as const).map(({ v, label, icon: Icon }) => (
              <button key={v} type="button" onClick={() => setLocationType(v)} className={`p-3 rounded-lg border-2 transition-all flex flex-col items-center gap-1 ${locationType === v ? "border-[var(--business-secondary)] bg-[var(--business-bg)]" : "border-border hover:border-border/80"}`}>
                <Icon className="h-4 w-4" /><span className="text-xs font-medium">{label}</span>
              </button>
            ))}
          </div>
        </div>
        {(locationType === "online" || locationType === "hybrid") && (
          <div>
            <label className="text-sm font-medium block mb-1.5">Online link *</label>
            <input value={onlineUrl} onChange={(e) => setOnlineUrl(e.target.value)} placeholder="https://meet…" className={inputClass} />
          </div>
        )}
        <div>
          <label className="text-sm font-medium block mb-1.5">{locationType === "online" ? "Location note (optional)" : "Location / address details (optional)"}</label>
          <input value={locationDetails} onChange={(e) => setLocationDetails(e.target.value)} placeholder={locationType === "online" ? "e.g. Zoom — link sent after registration" : "e.g. Main entrance, 2nd floor"} className={inputClass} />
        </div>

        <div>
          <label className="text-sm font-medium block mb-2">Space / Room *</label>
          <div className="grid sm:grid-cols-2 gap-3">
            {spaces.map((s) => {
              const active = spaceId === s.id;
              return (
                <button key={s.id} type="button" onClick={() => { setSpaceId(s.id); setCapacity(s.capacity); }} className={`text-left p-4 rounded-lg border-2 transition-all ${active ? "border-[var(--business-secondary)] bg-[var(--business-bg)]" : "border-border hover:border-border/80"}`}>
                  <div className="font-semibold text-sm">{s.name}</div>
                  <div className="text-xs text-muted-foreground">Max capacity: {s.capacity}</div>
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid sm:grid-cols-3 gap-4">
          <div><label className="text-sm font-medium block mb-1.5">Date *</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} /></div>
          <div><label className="text-sm font-medium block mb-1.5">Start Time *</label><input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputClass} /></div>
          <div><label className="text-sm font-medium block mb-1.5">Duration (h)</label><select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className={`${inputClass} bg-white`}>{[1,2,3,4,5,6,8].map((h) => <option key={h} value={h}>{h}</option>)}</select></div>
        </div>

        {/* Visibility */}
        <div>
          <label className="text-sm font-medium block mb-2">Visibility</label>
          <div className="grid sm:grid-cols-2 gap-3">
            <button type="button" onClick={() => setIsPublic(true)} className={`p-4 rounded-lg border-2 ${isPublic ? "border-emerald-400 bg-emerald-50/50" : "border-border"}`}><Globe className="h-5 w-5 mb-1 mx-auto text-emerald-600" /><div className="font-semibold text-sm text-center">Public</div></button>
            <button type="button" onClick={() => setIsPublic(false)} className={`p-4 rounded-lg border-2 ${!isPublic ? "border-purple-400 bg-purple-50/50" : "border-border"}`}><Lock className="h-5 w-5 mb-1 mx-auto text-purple-600" /><div className="font-semibold text-sm text-center">Private</div></button>
          </div>
        </div>

        {/* Participation rules */}
        <div>
          <label className="text-sm font-medium block mb-2">Who can participate</label>
          <select value={participation} onChange={(e) => setParticipation(e.target.value as Participation)} className={`${inputClass} bg-white`}>
            <option value="everyone">Open to all (members & non-members)</option>
            <option value="members_only">Members only</option>
            <option value="non_members_only">Non-members only</option>
          </select>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div><label className="text-sm font-medium block mb-1.5">Total Tickets</label><input type="number" min={1} max={selectedSpace?.capacity ?? 100} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} className={inputClass} /></div>
          <div className="flex items-end"><label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={isTicketed} onChange={(e) => setIsTicketed(e.target.checked)} /><DollarSign className="h-3.5 w-3.5" /> Ticketed event</label></div>
        </div>
        {isTicketed && (
          <div><label className="text-sm font-medium block mb-1.5">Ticket Price (USD)</label><input type="number" min={0} step="0.01" value={ticketPrice} onChange={(e) => setTicketPrice(Number(e.target.value))} className={inputClass} /></div>
        )}
        <div>
          <label className="text-sm font-medium block mb-1.5"><TagIcon className="h-3.5 w-3.5 inline mr-1" />Tags</label>
          <div className="flex gap-2"><input value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addTag())} className={`flex-1 ${inputClass}`} /><Button type="button" onClick={addTag}>Add</Button></div>
          {tags.length > 0 && <div className="flex flex-wrap gap-1.5 mt-2">{tags.map((t) => <span key={t} className="text-xs px-2 py-1 rounded-full bg-muted flex items-center gap-1.5">{t}<button onClick={() => setTags(tags.filter((x) => x !== t))}>×</button></span>)}</div>}
        </div>

        {/* Event Risk Screening */}
        <div className="rounded-xl border border-amber-300/70 bg-amber-50/40 p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-1">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h3 className="text-sm font-semibold">Event Risk Screening</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            These answers help us determine whether liability insurance is required for your event.
          </p>
          <div className="space-y-2">
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input type="checkbox" checked={servesAlcohol} onChange={(e) => setServesAlcohol(e.target.checked)} className="h-4 w-4 shrink-0" />
              <span>Will alcohol be served at this event?</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input type="checkbox" checked={isHighRisk} onChange={(e) => setIsHighRisk(e.target.checked)} className="h-4 w-4 shrink-0" />
              <span>Is this a higher-risk activity or event? (e.g. physical activity, equipment, stunts)</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-not-allowed opacity-80">
              <input type="checkbox" checked={isPaidEvent} disabled className="h-4 w-4 shrink-0" />
              <span>Is this a paid event? <span className="text-muted-foreground">(set automatically by ticket price)</span></span>
            </label>
          </div>

          {requiresInsurance && (
            <div className="mt-4 rounded-lg border border-amber-400/70 bg-white p-4">
              <div className="flex items-center gap-2 mb-2">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                <h4 className="text-sm font-semibold">Liability insurance required</h4>
              </div>
              <p className="text-xs text-muted-foreground mb-3">
                Because this event {servesAlcohol ? "serves alcohol" : isPaidEvent ? "is a paid event" : "is higher-risk"}, you must upload a liability insurance document. Publishing is blocked until it's uploaded, and your event will be marked <strong>pending review</strong> until an admin approves it.
              </p>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={(e) => setInsuranceFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-xs file:font-medium"
              />
              {insuranceFile && (
                <p className="text-xs text-emerald-600 mt-2 flex items-center gap-1.5"><CheckCircle2 className="h-3.5 w-3.5" />{insuranceFile.name}</p>
              )}
            </div>
          )}
        </div>



        {/* Host Responsibility Agreement */}
        <div className="rounded-xl border border-border/70 bg-muted/40 p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-3">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold">Host Responsibility Agreement</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Loft29 provides the booking tools, ticketing, communication, and visibility for your event — but as the host, you remain fully responsible for running it. By publishing this event you agree that you are responsible for:
          </p>
          <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs mb-4">
            {[
              "Your attendees",
              "Attendee conduct",
              "Event safety",
              "Event setup & details",
              "Venue requirements",
              "Refunds & cancellations",
              "Ticket management",
              "Attendee communication",
              "Disputes & issues",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <label className="flex items-start gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={agreedToTerms}
              onChange={(e) => setAgreedToTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>I understand and accept that, as the host, I am fully responsible for this event and its attendees. The platform provides tools and visibility only.</span>
          </label>
        </div>

        <div className="flex gap-3 pt-2">
          <Button variant="outline" onClick={onCancel} className="flex-1">Cancel</Button>
          <Button onClick={submit} disabled={submitting || !agreedToTerms || (requiresInsurance && !insuranceFile)} className="flex-1 text-white border-0 disabled:opacity-50" style={{ background: "linear-gradient(135deg, hsl(24 95% 53%), hsl(160 84% 39%))" }}>{submitting ? "Submitting…" : requiresInsurance ? "Submit for Review" : "Publish Event"}</Button>
        </div>
      </div>
    </div>
  );
}

function HostToolsPanel({
  event,
  busy,
  setBusy,
  onChanged,
  updateEvent,
  cancelEventFn,
  rescheduleFn,
  adjustCap,
}: {
  event: EventRow;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onChanged: () => Promise<void> | void;
  updateEvent: (args: { data: { eventId: string; title?: string; description?: string; category?: string | null; banner_url?: string | null; location_details?: string | null; online_url?: string | null; tags?: string[] } }) => Promise<unknown>;
  cancelEventFn: (args: { data: { eventId: string; reason?: string } }) => Promise<unknown>;
  rescheduleFn: (args: { data: { eventId: string; startTime: string; endTime: string; note?: string } }) => Promise<unknown>;
  adjustCap: (args: { data: { eventId: string; ticketsTotal: number } }) => Promise<unknown>;
}) {
  const [mode, setMode] = useState<"none" | "edit" | "reschedule" | "capacity" | "cancel">("none");
  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description);
  const [category, setCategory] = useState(event.category ?? "");
  const [bannerUrl, setBannerUrl] = useState(event.banner_url ?? "");
  const [locationDetails, setLocationDetails] = useState(event.location_details ?? "");
  const [onlineUrl, setOnlineUrl] = useState(event.online_url ?? "");

  const startDt = new Date(event.start_time);
  const endDt = new Date(event.end_time);
  const pad = (n: number) => String(n).padStart(2, "0");
  const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const [startLocal, setStartLocal] = useState(toLocalInput(startDt));
  const [endLocal, setEndLocal] = useState(toLocalInput(endDt));
  const [note, setNote] = useState("");

  const [cap, setCap] = useState(event.tickets_total ?? event.capacity);
  const [cancelReason, setCancelReason] = useState("");

  const sold = event.tickets_sold ?? 0;
  const input = "w-full border border-border rounded-md px-3 py-2 text-sm";

  const wrap = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setMode("none");
      await onChanged();
    } catch (e: unknown) {
      showWriteError(e, "Failed");
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-white p-6">
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="h-4 w-4 text-[var(--business-secondary-ink-on-white)]" />
        <h3 className="font-semibold text-sm">Host Tools</h3>
      </div>
      <p className="text-xs text-muted-foreground mb-4">Manage your event. Attendees are notified automatically when key changes happen.</p>

      {mode === "none" && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setMode("edit")}>Edit details</Button>
          <Button size="sm" variant="outline" onClick={() => setMode("reschedule")}>Reschedule</Button>
          <Button size="sm" variant="outline" onClick={() => setMode("capacity")}>Adjust capacity</Button>
          <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" onClick={() => setMode("cancel")}>Cancel event</Button>
        </div>
      )}

      {mode === "edit" && (
        <div className="space-y-3">
          <div><label className="text-xs font-medium block mb-1">Title</label><input value={title} onChange={(e) => setTitle(e.target.value)} className={input} /></div>
          <div><label className="text-xs font-medium block mb-1">Description</label><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={`${input} resize-none`} /></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="text-xs font-medium block mb-1">Category</label><input value={category} onChange={(e) => setCategory(e.target.value)} className={input} /></div>
            <div><label className="text-xs font-medium block mb-1">Banner URL</label><input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} className={input} /></div>
          </div>
          <div><label className="text-xs font-medium block mb-1">Location notes</label><input value={locationDetails} onChange={(e) => setLocationDetails(e.target.value)} className={input} /></div>
          <div><label className="text-xs font-medium block mb-1">Online link</label><input value={onlineUrl} onChange={(e) => setOnlineUrl(e.target.value)} className={input} /></div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setMode("none")}>Cancel</Button>
            <Button size="sm" disabled={busy || !title.trim() || !description.trim()} onClick={() => wrap(() => updateEvent({ data: {
              eventId: event.id,
              title, description,
              category: category.trim() || null,
              banner_url: bannerUrl.trim() || null,
              location_details: locationDetails.trim() || null,
              online_url: onlineUrl.trim() || null,
            } }), "Event updated")}>Save changes</Button>
          </div>
        </div>
      )}

      {mode === "reschedule" && (
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="text-xs font-medium block mb-1">New start</label><input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className={input} /></div>
            <div><label className="text-xs font-medium block mb-1">New end</label><input type="datetime-local" value={endLocal} onChange={(e) => setEndLocal(e.target.value)} className={input} /></div>
          </div>
          <div><label className="text-xs font-medium block mb-1">Note for attendees (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} className={input} /></div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setMode("none")}>Cancel</Button>
            <Button size="sm" disabled={busy} onClick={() => wrap(() => rescheduleFn({ data: {
              eventId: event.id,
              startTime: new Date(startLocal).toISOString(),
              endTime: new Date(endLocal).toISOString(),
              note: note.trim() || undefined,
            } }), "Event rescheduled — attendees notified")}>Reschedule & notify</Button>
          </div>
        </div>
      )}

      {mode === "capacity" && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{sold} ticket(s) already sold. Capacity cannot drop below this.</p>
          <div><label className="text-xs font-medium block mb-1">Total tickets</label><input type="number" min={Math.max(1, sold)} value={cap} onChange={(e) => setCap(Number(e.target.value))} className={input} /></div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setMode("none")}>Cancel</Button>
            <Button size="sm" disabled={busy || cap < sold} onClick={() => wrap(() => adjustCap({ data: { eventId: event.id, ticketsTotal: cap } }), "Capacity updated")}>Save</Button>
          </div>
        </div>
      )}

      {mode === "cancel" && (
        <div className="space-y-3">
          <p className="text-xs text-red-700">This will cancel the event and notify every attendee. You'll need to refund paid tickets individually in the attendee list.</p>
          <div><label className="text-xs font-medium block mb-1">Reason (shared with attendees)</label><textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} className={`${input} resize-none`} /></div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setMode("none")}>Back</Button>
            <Button size="sm" disabled={busy} className="text-white bg-red-600 hover:bg-red-700 border-0" onClick={() => wrap(() => cancelEventFn({ data: { eventId: event.id, reason: cancelReason.trim() || undefined } }), "Event cancelled")}>Confirm cancel event</Button>
          </div>
        </div>
      )}
    </div>
  );
}
