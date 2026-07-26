import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Calendar } from "@/components/ui/calendar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { CheckCircle2, XCircle, Clock, MapPin, CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { footprintsIntersect, getConcreteSpaceFootprint, getDisplaySpaceFootprint } from "@/lib/space-footprints";
import { useTenant } from "@/lib/tenant-context";

interface BookingRow {
  id: string;
  space_id: string;
  start_time: string;
  end_time: string;
  status: string;
  title: string | null;
  booking_type_id?: string | null;
  privacy_mode?: string | null;
  user_id?: string | null;
  is_event?: boolean | null;
}

interface EventMeta {
  title: string;
  category: string | null;
}

function privacyLabel(p?: string | null) {
  if (!p) return null;
  const v = String(p).toLowerCase();
  if (v === "private" || v === "full" || v === "full_privacy") return "Full Privacy";
  if (v === "shared") return "Shared";
  return p.charAt(0).toUpperCase() + p.slice(1);
}

interface SpaceLite { id: string; name: string }

interface Props {
  spaceId: string;
  /** All spaces, used to resolve names for in-cell booking labels */
  spaces?: SpaceLite[];
  /** When true, show all spaces in the month calendar while keeping the day timeline focused */
  showAllSpaces?: boolean;
  /** Optional booking type filter — when set, the timeline shows only bookings of this type (and its blocks) */
  bookingTypeId?: string;
  /** Selected date (YYYY-MM-DD) */
  date: string;
  /** Currently selected start (HH:mm) — to highlight selection */
  start?: string;
  /** Currently selected duration in hours — used to highlight conflict with selection */
  hours?: number;
  /** Open hour (inclusive) and close hour (exclusive) for the day timeline */
  openHour?: number;
  closeHour?: number;
  /** Called when user clicks a date in the calendar */
  onDateChange: (yyyyMmDd: string) => void;
  /** Active business id used to keep availability scoped to one workspace */
  businessId?: string;
}

const HALF_HOUR = 30 * 60 * 1000;

function ymd(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseLocal(yyyyMmDd: string) {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function rangeOverlaps(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return aStart < bEnd && bStart < aEnd;
}

function formatHourMinute12(h: number, m: number) {
  const ampm = h >= 12 ? "PM" : "AM";
  const hour12 = ((h + 11) % 12) + 1;
  return m === 0 ? `${hour12} ${ampm}` : `${hour12}:${String(m).padStart(2, "0")} ${ampm}`;
}


export function BookingAvailability({
  spaceId,
  spaces = [],
  showAllSpaces = false,
  bookingTypeId,
  date,
  start,
  hours = 1,
  openHour = 0,
  closeHour = 24,
  onDateChange,
  businessId,
}: Props) {
  const { tenant } = useTenant();
  const activeBusinessId = businessId ?? tenant.business_id;
  const selectedDate = useMemo(() => parseLocal(date), [date]);

  // Month range to fetch (covers what the calendar shows)
  const [visibleMonth, setVisibleMonth] = useState<Date>(selectedDate);
  const monthStart = useMemo(() => {
    const d = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1);
    d.setDate(d.getDate() - 7);
    return d;
  }, [visibleMonth]);
  const monthEnd = useMemo(() => {
    const d = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
    d.setDate(d.getDate() + 7);
    return d;
  }, [visibleMonth]);

  // Bookings for currently selected space (drives the day timeline)
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  // Bookings for ALL spaces (drives in-cell labels on the calendar)
  const [allBookings, setAllBookings] = useState<BookingRow[]>([]);
  const [openBooking, setOpenBooking] = useState<BookingRow | null>(null);

  // Map of booking_type_id -> Set<space_id> that this booking type blocks
  const [blocksByType, setBlocksByType] = useState<Map<string, Set<string>>>(new Map());
  // Map of booking_type_id -> human name (e.g. "Full Suite", "Suite B")
  const [typeNames, setTypeNames] = useState<Map<string, string>>(new Map());
  // Map of user_id -> membership type name (e.g. "Entrepreneur", "Philanthropic")
  const [membershipByUser, setMembershipByUser] = useState<Map<string, string>>(new Map());
  // Map of booking_id -> event metadata for bookings created from an event
  const [eventByBooking, setEventByBooking] = useState<Map<string, EventMeta>>(new Map());

  useEffect(() => {
    supabase.from("booking_type_blocks").select("booking_type_id,space_id").then(({ data }) => {
      const m = new Map<string, Set<string>>();
      for (const row of (data ?? []) as { booking_type_id: string; space_id: string }[]) {
        const set = m.get(row.booking_type_id) ?? new Set<string>();
        set.add(row.space_id);
        m.set(row.booking_type_id, set);
      }
      setBlocksByType(m);
    });
    supabase.from("booking_types").select("id,name").then(({ data }) => {
      const m = new Map<string, string>();
      for (const row of (data ?? []) as { id: string; name: string }[]) m.set(row.id, row.name);
      setTypeNames(m);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      supabase
        .from("bookings")
        .select("id,space_id,start_time,end_time,status,title,booking_type_id,privacy_mode,user_id,is_event")
        .eq("business_id", activeBusinessId)
        .in("status", ["confirmed", "pending", "awaiting_payment"])
        .gte("start_time", monthStart.toISOString())
        .lt("start_time", monthEnd.toISOString())
        .then(({ data }) => {
          if (cancelled) return;
          const rows = (data ?? []) as BookingRow[];
          const selectedFootprint = getConcreteSpaceFootprint({
            spaceId,
            bookingTypeId,
            blocksByType,
          });
          const expanded: BookingRow[] = [];
          for (const r of rows) {
            const footprint = getDisplaySpaceFootprint({
              spaceId: r.space_id,
              bookingTypeId: r.booking_type_id,
              blocksByType,
            });
            for (const sid of footprint) {
              expanded.push(sid === r.space_id ? r : { ...r, space_id: sid });
            }
          }
          const selectionRows = rows.filter((r) =>
            footprintsIntersect(
              getConcreteSpaceFootprint({
                spaceId: r.space_id,
                bookingTypeId: r.booking_type_id,
                blocksByType,
              }),
              selectedFootprint,
            ),
          );
          let calendarRows: BookingRow[];
          let timelineRows: BookingRow[];
          if (bookingTypeId) {
            calendarRows = selectionRows;
            timelineRows = selectionRows;
          } else if (showAllSpaces) {
            calendarRows = expanded;
            // In "All Spaces" view, the day timeline should reflect bookings
            // across every space (including blocks like Suite B / Full Suite),
            // not just the currently selected space's footprint.
            timelineRows = expanded;
          } else {
            calendarRows = selectionRows;
            timelineRows = calendarRows;
          }
          setAllBookings(calendarRows);
          setBookings(timelineRows);

          // Load membership type names for the users in these bookings
          const userIds = Array.from(new Set(rows.map((r) => r.user_id).filter(Boolean) as string[]));
          if (userIds.length === 0) {
            setMembershipByUser(new Map());
          } else {
            supabase
              .from("members")
              .select("user_id, membership_type_id, status, membership_types(name)")
              .eq("business_id", activeBusinessId)
              .in("user_id", userIds)
              .then(({ data: mdata }) => {
                if (cancelled) return;
                const map = new Map<string, string>();
                for (const row of (mdata ?? []) as Array<{
                  user_id: string;
                  status: string;
                  membership_types: { name: string } | null;
                }>) {
                  const name = row.membership_types?.name;
                  if (!name) continue;
                  // Prefer active memberships if user has multiple rows
                  if (!map.has(row.user_id) || row.status === "active") {
                    map.set(row.user_id, name);
                  }
                }
                setMembershipByUser(map);
              });
          }

          // Load event metadata (title, category) for bookings linked to events
          const eventBookingIds = Array.from(
            new Set(rows.filter((r) => r.is_event).map((r) => r.id)),
          );
          if (eventBookingIds.length === 0) {
            setEventByBooking(new Map());
          } else {
            supabase
              .from("events")
              .select("booking_id, title, category")
              .eq("business_id", activeBusinessId)
              .in("booking_id", eventBookingIds)
              .then(({ data: edata }) => {
                if (cancelled) return;
                const m = new Map<string, EventMeta>();
                for (const row of (edata ?? []) as Array<{ booking_id: string | null; title: string; category: string | null }>) {
                  if (row.booking_id) m.set(row.booking_id, { title: row.title, category: row.category });
                }
                setEventByBooking(m);
              });
          }
        });
    };
    reload();
    // Realtime: re-fetch on any booking change (admin edits, approvals, cancels…)
    const channel = supabase
      .channel("bookings-availability")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `business_id=eq.${activeBusinessId}` }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "booking_type_blocks" }, reload)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [spaceId, showAllSpaces, bookingTypeId, blocksByType, monthStart, monthEnd, activeBusinessId]);

  const spaceNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of spaces) m.set(s.id, s.name);
    return m;
  }, [spaces]);

  // Group ALL bookings (every space) by local YYYY-MM-DD for cell labels
  const allByDay = useMemo(() => {
    const map = new Map<string, BookingRow[]>();
    for (const b of allBookings) {
      const key = ymd(new Date(b.start_time));
      const list = map.get(key) ?? [];
      // De-duplicate: a single booking can appear once per blocked space after expansion.
      // For day-level labels we want to show the booking once.
      if (!list.some((x) => x.id === b.id)) list.push(b);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start_time.localeCompare(b.start_time));
    }
    return map;
  }, [allBookings]);

  // Precompute per-day display data (accent + labels) once per dataset change.
  const capacitySpaceCount = bookingTypeId
    ? Math.max(1, blocksByType.get(bookingTypeId)?.size ?? 1)
    : showAllSpaces
      ? Math.max(1, spaces.length || 1)
      : 1;
  const dayCapacityHours = (closeHour - openHour) * capacitySpaceCount;
  const fmtTimeShort = useCallback((d: Date) => {
    const h = d.getHours();
    const m = d.getMinutes();
    const ampm = h >= 12 ? "PM" : "AM";
    const hh = ((h + 11) % 12) + 1;
    return m === 0 ? `${hh}:00 ${ampm}` : `${hh}:${String(m).padStart(2, "0")} ${ampm}`;
  }, []);
  const dayDisplayMap = useMemo(() => {
    const map = new Map<string, {
      accent: string;
      labels: { id: string; short: string; full: string; booking: BookingRow }[];
      count: number;
    }>();
    for (const [key, list] of allByDay) {
      let bookedHours = 0;
      const labels = list.map((b) => {
        const s = new Date(b.start_time);
        const e = new Date(b.end_time);
        bookedHours += (e.getTime() - s.getTime()) / 3_600_000;
        const space = spaceNameById.get(b.space_id) ?? b.space_id;
        const typeName = b.booking_type_id ? typeNames.get(b.booking_type_id) : undefined;
        const blocked = b.booking_type_id ? blocksByType.get(b.booking_type_id) : undefined;
        const heading = typeName ?? space;
        const range = `${fmtTimeShort(s)}–${fmtTimeShort(e)}`;
        const membership = b.user_id ? membershipByUser.get(b.user_id) : undefined;
        const useType = typeName;
        const blocksHint = blocked && blocked.size > 1
          ? ` · blocks ${Array.from(blocked).map((id) => spaceNameById.get(id) ?? id).join(", ")}`
          : "";
        const pendingHint =
          b.status === "pending" || b.status === "awaiting_payment"
            ? " · payment pending"
            : "";
        const evt = b.is_event ? eventByBooking.get(b.id) : undefined;
        let text: string;
        if (evt) {
          // Event row: lead with event identity so it's distinguishable from regular bookings.
          const cat = evt.category ? ` (${evt.category})` : "";
          text = `🎟 Event: ${evt.title}${cat} — ${heading} — ${range}${blocksHint}${pendingHint}`;
        } else {
          const parts = [heading, membership, useType && useType !== heading ? useType : null, range]
            .filter(Boolean) as string[];
          text = `${parts.join(" — ")}${blocksHint}${pendingHint}`;
        }
        return { id: b.id, short: text, full: text, booking: b };
      });
      const ratio = Math.min(1, bookedHours / dayCapacityHours);
      const accent =
        list.length === 0
          ? "bg-emerald-500"
          : ratio >= 0.75
            ? "bg-destructive"
            : "bg-amber-500";
      map.set(key, { accent, labels, count: list.length });
    }
    return map;
  }, [allByDay, spaceNameById, dayCapacityHours, fmtTimeShort, typeNames, blocksByType, membershipByUser, eventByBooking]);

  // Group bookings by local YYYY-MM-DD
  const byDay = useMemo(() => {
    const map = new Map<string, BookingRow[]>();
    for (const b of bookings) {
      const key = ymd(new Date(b.start_time));
      const list = map.get(key) ?? [];
      // Dedupe by booking id — expanded rows can repeat a single booking
      // once per blocked space footprint.
      if (!list.some((x) => x.id === b.id)) list.push(b);
      map.set(key, list);
    }
    return map;
  }, [bookings]);

  // Slots for selected day timeline
  const slots = useMemo(() => {
    const totalSlots = (closeHour - openHour) * 2;
    const dayBookings = byDay.get(date) ?? [];
    const items: {
      key: string;
      label: string;
      hh: string;
      booked: boolean;
      booking?: BookingRow;
    }[] = [];
    for (let i = 0; i < totalSlots; i++) {
      const slotStart = new Date(selectedDate);
      slotStart.setHours(openHour, 0, 0, 0);
      const t = slotStart.getTime() + i * HALF_HOUR;
      const slotEnd = t + HALF_HOUR;
      const h = Math.floor(openHour + i / 2);
      const m = i % 2 === 0 ? 0 : 30;
      const hh = `${String(h).padStart(2, "0")}:${m === 0 ? "00" : "30"}`;
      const label = formatHourMinute12(h, m);
      const conflict = dayBookings.find((b) =>
        rangeOverlaps(t, slotEnd, new Date(b.start_time).getTime(), new Date(b.end_time).getTime()),
      );
      items.push({
        key: hh,
        label,
        hh,
        booked: !!conflict,
        booking: conflict,
      });
    }

    return items;
  }, [byDay, date, selectedDate, openHour, closeHour]);

  const dayBookings = byDay.get(date) ?? [];
  const totalSlots = slots.length;
  const bookedSlots = slots.filter((s) => s.booked).length;
  const availableSlots = totalSlots - bookedSlots;

  // Selection highlight range (in slot indices)
  const selectionStartIdx = useMemo(() => {
    if (!start) return -1;
    const [h, m] = start.split(":").map(Number);
    const idx = (h - openHour) * 2 + (m === 30 ? 1 : 0);
    return idx;
  }, [start, openHour]);
  const selectionEndIdx = selectionStartIdx >= 0 ? selectionStartIdx + Math.round(hours * 2) : -1;

  return (
    <TooltipProvider delayDuration={120}>
      <div className="space-y-4 md:space-y-6">
        {/* Calendar with hover tooltips */}
        <div className="relative rounded-2xl border border-border/60 bg-gradient-to-b from-card to-card/60 backdrop-blur-sm p-2.5 sm:p-4 md:p-5 shadow-[var(--shadow-soft)] overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-foreground/15 to-transparent" />
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3">
            <h3 className="eyebrow text-[10px] sm:text-xs">Availability</h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] sm:text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/20" /> Available
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500 ring-2 ring-amber-500/20" /> Partial
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-destructive ring-2 ring-destructive/20" /> Fully booked
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500 ring-2 ring-amber-500/20" /> Payment pending
              </span>
            </div>
          </div>
          <CalendarMemoized
            selectedDate={selectedDate}
            visibleMonth={visibleMonth}
            setVisibleMonth={setVisibleMonth}
            onDateChange={onDateChange}
            dayDisplayMap={dayDisplayMap}
            setOpenBooking={setOpenBooking}
          />
        </div>

        {/* Day timeline */}
        <div className="relative rounded-2xl border border-border/60 bg-gradient-to-b from-card to-card/60 backdrop-blur-sm p-3 sm:p-4 md:p-5 shadow-[var(--shadow-soft)] overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-foreground/15 to-transparent" />
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 mb-3 sm:mb-4">
            <h3 className="serif text-base sm:text-lg md:text-xl text-foreground leading-tight">
              {parseLocal(date).toLocaleDateString(undefined, {
                weekday: "long",
                month: "short",
                day: "numeric",
              })}
            </h3>
            <div className="text-[11px] sm:text-xs text-muted-foreground tabular-nums flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 font-semibold">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{availableSlots / 2}h free
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 text-destructive px-2 py-0.5 font-semibold">
                <span className="h-1.5 w-1.5 rounded-full bg-destructive" />{bookedSlots / 2}h booked
              </span>
            </div>
          </div>

          <div className="grid grid-cols-8 sm:grid-cols-12 gap-1">
            {slots.map((s, i) => {
              const inSelection = i >= selectionStartIdx && i < selectionEndIdx;
              const isBookingStart =
                s.booked && s.booking && i > 0 && !slots[i - 1]?.booking
                  ? true
                  : s.booked && s.booking && i === 0;
              const rangeText = s.booking
                ? `${fmtTimeShort(new Date(s.booking.start_time))}–${fmtTimeShort(new Date(s.booking.end_time))}`
                : "";
              const paymentPending =
                s.booking &&
                (s.booking.status === "pending" || s.booking.status === "awaiting_payment");
              return (
                <Tooltip key={s.key}>
                  <TooltipTrigger asChild>
                    <div
                      className={cn(
                        "h-7 sm:h-8 rounded-md border text-[8px] sm:text-[9px] flex items-center justify-center cursor-default transition-all overflow-hidden",
                        s.booked
                          ? paymentPending
                            ? "bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
                            : "bg-destructive/15 border-destructive/40 text-destructive hover:bg-destructive/20"
                          : "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20",
                        inSelection &&
                          (s.booked
                            ? "ring-2 ring-destructive ring-offset-1 ring-offset-background"
                            : "ring-2 ring-foreground ring-offset-1 ring-offset-background bg-emerald-500/25"),
                      )}
                    >
                      {s.booked && isBookingStart ? (
                        <span className="truncate px-0.5 font-semibold tabular-nums">{rangeText}</span>
                      ) : i % 2 === 0 ? (
                        s.label
                      ) : (
                        ""
                      )}
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-xs">
                    <div className="font-semibold">{s.label}</div>
                    {s.booked && s.booking ? (
                      <>
                        <div
                          className={cn(
                            "flex items-center gap-1.5",
                            paymentPending ? "text-amber-600 dark:text-amber-400" : "text-destructive",
                          )}
                        >
                          <XCircle className="h-3 w-3" />
                          {paymentPending ? "Booked · payment pending" : "Booked"}
                        </div>
                        <div className="tabular-nums mt-0.5">{rangeText}</div>
                      </>
                    ) : s.booked ? (
                      <div className="flex items-center gap-1.5 text-destructive">
                        <XCircle className="h-3 w-3" /> Booked
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" /> Available
                      </div>
                    )}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>

          {dayBookings.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Reserved windows
              </div>
              <ul className="space-y-1 text-xs">
                {dayBookings
                  .slice()
                  .sort((a, b) => a.start_time.localeCompare(b.start_time))
                  .map((b) => {
                    const s = new Date(b.start_time);
                    const e = new Date(b.end_time);
                    const fmt = (d: Date) =>
                      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
                    const paymentPending =
                      b.status === "pending" || b.status === "awaiting_payment";
                    const evt = b.is_event ? eventByBooking.get(b.id) : undefined;
                    return (
                      <li
                        key={b.id}
                        className={cn(
                          "flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5",
                          evt
                            ? "bg-violet-500/10 border-violet-500/40"
                            : paymentPending
                              ? "bg-amber-500/10 border-amber-500/40"
                              : "bg-destructive/5 border-destructive/20",
                        )}
                      >
                        <XCircle
                          className={cn(
                            "h-3 w-3 shrink-0",
                            evt
                              ? "text-violet-700 dark:text-violet-300"
                              : paymentPending ? "text-amber-600 dark:text-amber-400" : "text-destructive",
                          )}
                        />
                        <span
                          className={cn(
                            "tabular-nums font-medium",
                            evt
                              ? "text-violet-700 dark:text-violet-300"
                              : paymentPending ? "text-amber-700 dark:text-amber-300" : "text-destructive",
                          )}
                        >
                          {fmt(s)} – {fmt(e)}
                        </span>
                        {evt ? (
                          <span className="text-violet-800 dark:text-violet-200 font-medium">
                            · 🎟 Event: {evt.title}
                            {evt.category ? ` (${evt.category})` : ""}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            {paymentPending ? "· payment pending" : "· reserved"}
                          </span>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          )}
        </div>
      </div>

      <Dialog open={!!openBooking} onOpenChange={(o) => !o && setOpenBooking(null)}>
        <DialogContent className="sm:max-w-md">
          {openBooking && (() => {
            const s = new Date(openBooking.start_time);
            const e = new Date(openBooking.end_time);
            const fmtTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
            const fmtDate = (d: Date) => d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
            const space = spaceNameById.get(openBooking.space_id) ?? openBooking.space_id;
            const title = (openBooking.title ?? "Reserved").trim() || "Reserved";
            const typeName = openBooking.booking_type_id ? typeNames.get(openBooking.booking_type_id) : undefined;
            const blocked = openBooking.booking_type_id ? blocksByType.get(openBooking.booking_type_id) : undefined;
            const blockedNames = blocked
              ? Array.from(blocked).map((id) => spaceNameById.get(id) ?? id)
              : [];
            const membership = openBooking.user_id ? membershipByUser.get(openBooking.user_id) : undefined;
            const privacy = privacyLabel(openBooking.privacy_mode);
            const evt = openBooking.is_event ? eventByBooking.get(openBooking.id) : undefined;
            const headerTitle = evt ? `🎟 ${evt.title}` : title;
            return (
              <>
                <DialogHeader>
                  <DialogTitle>{headerTitle}</DialogTitle>
                  <DialogDescription>
                    {evt
                      ? ["Event", evt.category, space].filter(Boolean).join(" · ")
                      : [space, membership, privacy].filter(Boolean).join(" · ")}
                    {openBooking.status === "pending" || openBooking.status === "awaiting_payment" ? " · payment pending" : ""}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 text-sm">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium">Space:</span>
                    <span>{space}</span>
                  </div>
                  {typeName && (
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">Use type:</span>
                      <span>{typeName}</span>
                    </div>
                  )}
                  {membership && (
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">Membership:</span>
                      <span>{membership}</span>
                    </div>
                  )}
                  {privacy && (
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">Privacy:</span>
                      <span>{privacy}</span>
                    </div>
                  )}
                  {blockedNames.length > 1 && (
                    <div className="flex items-start gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground mt-0.5" />
                      <span className="font-medium">Blocks:</span>
                      <span className="text-muted-foreground">{blockedNames.join(", ")}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium">Date:</span>
                    <span>{fmtDate(s)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium">Time:</span>
                    <span className="tabular-nums">{fmtTime(s)} – {fmtTime(e)}</span>
                  </div>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}

/** Helper exported so parent can disable conflicting start times in its picker. */
export function getBookedStartTimes(
  bookings: { start_time: string; end_time: string }[],
  date: string,
): Set<string> {
  const result = new Set<string>();
  const dayStart = parseLocal(date).getTime();
  const dayEnd = dayStart + 24 * 3600 * 1000;
  for (const b of bookings) {
    const bs = new Date(b.start_time).getTime();
    const be = new Date(b.end_time).getTime();
    if (be <= dayStart || bs >= dayEnd) continue;
    const start = Math.max(bs, dayStart);
    const end = Math.min(be, dayEnd);
    for (let t = start; t < end; t += HALF_HOUR) {
      const d = new Date(t);
      result.add(`${String(d.getHours()).padStart(2, "0")}:${d.getMinutes() === 30 ? "30" : "00"}`);
    }
  }
  return result;
}

interface DayDisplay {
  accent: string;
  labels: { id: string; short: string; full: string; booking: BookingRow }[];
  count: number;
}

const EMPTY_DAY: DayDisplay = { accent: "bg-emerald-500", labels: [], count: 0 };

interface CalendarMemoizedProps {
  selectedDate: Date;
  visibleMonth: Date;
  setVisibleMonth: (d: Date) => void;
  onDateChange: (yyyyMmDd: string) => void;
  dayDisplayMap: Map<string, DayDisplay>;
  setOpenBooking: (b: BookingRow) => void;
}

const CalendarMemoized = memo(function CalendarMemoized({
  selectedDate,
  visibleMonth,
  setVisibleMonth,
  onDateChange,
  dayDisplayMap,
  setOpenBooking,
}: CalendarMemoizedProps) {
  const handleSelect = useCallback(
    (d: Date | undefined) => {
      if (d) onDateChange(ymd(d));
    },
    [onDateChange],
  );

  const DayButton = useCallback(
    ({ day, modifiers, className, ...props }: any) => {
      const key = ymd(day.date);
      const data = dayDisplayMap.get(key) ?? EMPTY_DAY;
      return (
        <DayCell
          dayDate={day.date}
          modifiers={modifiers}
          className={className}
          buttonProps={props}
          data={data}
          onOpenBooking={setOpenBooking}
        />
      );
    },
    [dayDisplayMap, setOpenBooking],
  );

  return (
    <Calendar
      mode="single"
      selected={selectedDate}
      month={visibleMonth}
      onMonthChange={setVisibleMonth}
      onSelect={handleSelect}
      className="p-0 pointer-events-auto w-full max-w-[820px] mx-auto [--cell-size:2.6rem] xs:[--cell-size:3rem] sm:[--cell-size:3.25rem] md:[--cell-size:3.5rem] lg:[--cell-size:3.75rem]"
      classNames={{
        day: "group/day relative h-(--cell-size) w-full select-none p-0 text-center",
        week: "mt-1 flex w-full",
      }}
      components={{ DayButton }}
    />
  );
});

interface DayCellProps {
  dayDate: Date;
  modifiers: any;
  className?: string;
  buttonProps: any;
  data: DayDisplay;
  onOpenBooking: (b: BookingRow) => void;
}

const DayCell = memo(function DayCell({
  dayDate,
  modifiers,
  className,
  buttonProps,
  data,
  onOpenBooking,
}: DayCellProps) {
  const { accent, labels, count } = data;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          {...buttonProps}
          data-selected-single={
            modifiers.selected &&
            !modifiers.range_start &&
            !modifiers.range_end &&
            !modifiers.range_middle
          }
          className={cn(
            "relative flex h-(--cell-size) w-full flex-col items-stretch justify-start gap-0.5 overflow-hidden rounded-md sm:rounded-lg border border-transparent p-0.5 sm:p-1.5 text-left text-xs font-normal transition-all hover:bg-accent/10 hover:text-foreground hover:border-border hover:shadow-sm data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground data-[selected-single=true]:border-primary data-[selected-single=true]:shadow-md",
            className,
          )}
        >
          <div className="flex items-center justify-between leading-none">
            <span className="text-[10px] sm:text-[11px] font-semibold tabular-nums">
              {dayDate.getDate()}
            </span>
            <span className={cn("h-1.5 w-1.5 rounded-full shrink-0 ring-2 ring-current/10", accent)} />
          </div>

          <div className="sm:hidden flex-1 min-h-0 flex items-end gap-[2px]">
            {labels.slice(0, 3).map((l) => (
              <span key={l.id} className={cn("flex-1 h-1 rounded-sm", accent, "opacity-70")} />
            ))}
          </div>

          <div className="hidden sm:block flex-1 min-h-0 space-y-0.5 overflow-hidden">
            {labels.slice(0, 2).map((l) => (
              <span
                key={l.id}
                role="button"
                tabIndex={0}
                title={l?.full ?? ""}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  onOpenBooking(l.booking);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.stopPropagation();
                    e.preventDefault();
                    onOpenBooking(l.booking);
                  }
                }}
                className="block w-full text-left truncate rounded-sm bg-foreground/10 px-1 py-[1px] text-[9px] leading-tight hover:bg-foreground/25 cursor-pointer"
              >
                {l.short}
              </span>
            ))}
            {labels.length > 2 && (
              <div className="text-[9px] leading-tight opacity-70">
                +{labels.length - 2} more
              </div>
            )}
          </div>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs max-w-xs">
        <div className="font-semibold mb-1">
          {dayDate.toLocaleDateString(undefined, {
            weekday: "short",
            month: "short",
            day: "numeric",
          })}
        </div>
        {count === 0 ? (
          <div className="flex items-center gap-1.5 text-emerald-400">
            <CheckCircle2 className="h-3 w-3" /> Fully available
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 opacity-80">
              <Clock className="h-3 w-3" />
              {count} booking{count === 1 ? "" : "s"}
            </div>
            <ul className="space-y-0.5">
              {labels.map((l) => (
                <li key={l.id} className="tabular-nums">
                  {l?.full ?? ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  );
});
