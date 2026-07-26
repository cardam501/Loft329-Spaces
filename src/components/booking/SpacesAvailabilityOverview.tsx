import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CheckCircle2, XCircle, ArrowRight, Lock, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { getDisplaySpaceFootprint } from "@/lib/space-footprints";
import { useFeature } from "@/lib/use-feature";
import { BookingsDisabledNotice } from "@/components/booking/BookingsDisabledNotice";
import { useTenant } from "@/lib/tenant-context";

interface Space {
  id: string;
  name: string;
  base_hourly_rate: number;
  allows_collaborative?: boolean;
}
interface BookingRow {
  space_id: string;
  start_time: string;
  end_time: string;
  booking_type_id?: string | null;
}

interface Props {
  spaces: Space[];
  date: string; // YYYY-MM-DD
  selectedSpaceId: string;
  onSelectSpace: (id: string) => void;
  openHour?: number;
  closeHour?: number;
  /** Spaces the current role is allowed to book (for lock indicator) */
  allowedSpaceIds?: Set<string>;
  /** Spaces that will be occupied by the currently selected booking type (e.g. Full Suite blocks all) */
  impactedSpaceIds?: Set<string>;
  /** Label to show in the banner / badges describing the impact source */
  impactLabel?: string;
  /** Selection start (HH:mm) — used to overlay impacted slot range on impacted spaces */
  selectionStart?: string;
  /** Selection duration in hours — used with selectionStart */
  selectionHours?: number;
  /** Active business id used to keep availability scoped to one workspace */
  businessId?: string;
}

const HALF_HOUR = 30 * 60 * 1000;

function formatHourMinute12(h: number, m: number) {
  const ampm = h >= 12 ? "PM" : "AM";
  const hour12 = ((h + 11) % 12) + 1;
  return m === 0 ? `${hour12} ${ampm}` : `${hour12}:${String(m).padStart(2, "0")} ${ampm}`;
}

function parseLocal(yyyyMmDd: string) {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  return new Date(y, m - 1, d);
}


export function SpacesAvailabilityOverview({
  spaces,
  date,
  selectedSpaceId,
  onSelectSpace,
  openHour = 0,
  closeHour = 24,
  allowedSpaceIds,
  impactedSpaceIds,
  impactLabel,
  selectionStart,
  selectionHours = 0,
  businessId,
}: Props) {
  const { tenant } = useTenant();
  const activeBusinessId = businessId ?? tenant.business_id;
  const bookingsEnabled = useFeature("bookings");
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [blocksByType, setBlocksByType] = useState<Map<string, Set<string>>>(new Map());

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
  }, []);

  // Compute selection slot index range for impact overlay
  const selectionRange = useMemo(() => {
    if (!selectionStart || !selectionHours) return null;
    const [h, m] = selectionStart.split(":").map(Number);
    const startIdx = (h - openHour) * 2 + (m === 30 ? 1 : 0);
    const endIdx = startIdx + Math.round(selectionHours * 2);
    return { startIdx, endIdx };
  }, [selectionStart, selectionHours, openHour]);

  useEffect(() => {
    if (!date || spaces.length === 0) return;
    const day = parseLocal(date);
    const dayStart = new Date(day).toISOString();
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const dayEnd = next.toISOString();
    let cancelled = false;
    const reload = () => {
      supabase
        .from("bookings")
        .select("space_id,start_time,end_time,booking_type_id")
        .eq("business_id", activeBusinessId)
        .in("status", ["confirmed", "pending", "awaiting_payment"])
        .lt("start_time", dayEnd)
        .gt("end_time", dayStart)
        .then(({ data }) => {
          if (!cancelled) setBookings((data ?? []) as BookingRow[]);
        });
    };
    reload();
    const channel = supabase
      .channel("spaces-availability")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `business_id=eq.${activeBusinessId}` }, reload)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [spaces, date, activeBusinessId]);

  const totalSlots = (closeHour - openHour) * 2;
  const dayMs = useMemo(() => parseLocal(date).getTime(), [date]);

  // Expand bookings into footprints: each booking occupies its own space and
  // every space its booking_type blocks (e.g. Suite B / Full Suite).
  const expandedBookings = useMemo(() => {
    const out: BookingRow[] = [];
    for (const b of bookings) {
      const footprint = getDisplaySpaceFootprint({
        spaceId: b.space_id,
        bookingTypeId: b.booking_type_id,
        blocksByType,
      });
      for (const sid of footprint) {
        out.push(sid === b.space_id ? b : { ...b, space_id: sid });
      }
    }
    return out;
  }, [bookings, blocksByType]);

  const perSpace = useMemo(() => {
    return spaces.map((space) => {
      const list = expandedBookings.filter((b) => b.space_id === space.id);
      const slots: { hh: string; booked: boolean }[] = [];
      const dayBase = new Date(dayMs);
      dayBase.setHours(openHour, 0, 0, 0);
      for (let i = 0; i < totalSlots; i++) {
        const sMs = dayBase.getTime() + i * HALF_HOUR;
        const eMs = sMs + HALF_HOUR;
        const conflict = list.some(
          (b) => sMs < new Date(b.end_time).getTime() && new Date(b.start_time).getTime() < eMs,
        );
        const h = Math.floor(openHour + i / 2);
        const m = i % 2 === 0 ? 0 : 30;
        const hh = formatHourMinute12(h, m);
        slots.push({ hh, booked: conflict });

      }
      const bookedCount = slots.filter((s) => s.booked).length;
      return {
        space,
        slots,
        bookedHours: bookedCount / 2,
        freeHours: (totalSlots - bookedCount) / 2,
        bookings: list,
      };
    });
  }, [spaces, expandedBookings, dayMs, openHour, totalSlots]);

  const impactedNames = useMemo(() => {
    if (!impactedSpaceIds || impactedSpaceIds.size === 0) return [];
    return spaces.filter((s) => impactedSpaceIds.has(s.id)).map((s) => s.name);
  }, [spaces, impactedSpaceIds]);
  const showImpact = impactedNames.length > 1;

  if (!bookingsEnabled) return <BookingsDisabledNotice />;
  if (spaces.length === 0) return null;

  return (
    <TooltipProvider delayDuration={120}>
      <div className="rounded-2xl border border-border/60 bg-card/80 backdrop-blur p-4 md:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            All spaces · {parseLocal(date).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
          </h3>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-emerald-500/50 border border-emerald-500/40" /> Free
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-destructive/40 border border-destructive/50" /> Booked
            </span>
            {showImpact && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-amber-500/50 border border-amber-500/60" /> Will be occupied
              </span>
            )}
          </div>
        </div>

        {showImpact && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">{impactLabel ?? "Selected booking"}</span> will occupy{" "}
              <span className="font-semibold">{impactedNames.join(", ")}</span>
              {selectionStart && selectionHours ? " for the selected time window." : "."}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          {perSpace.map(({ space, slots, bookedHours, freeHours, bookings: spaceBookings }) => {
            const isSelected = space.id === selectedSpaceId;
            const isLocked = allowedSpaceIds && !allowedSpaceIds.has(space.id);
            const fullyBooked = freeHours === 0;
            const isImpacted = !!impactedSpaceIds?.has(space.id);
            return (
              <button
                key={space.id}
                type="button"
                onClick={() => !isLocked && onSelectSpace(space.id)}
                disabled={isLocked}
                className={cn(
                  "w-full text-left rounded-xl border p-3 transition-all group",
                  isSelected
                    ? "border-foreground/60 bg-foreground/[0.03] shadow-sm"
                    : "border-border/60 hover:border-foreground/30 hover:bg-muted/30",
                  isImpacted && !isSelected && "border-amber-500/50 bg-amber-500/[0.04]",
                  isLocked && "opacity-50 cursor-not-allowed hover:border-border/60 hover:bg-transparent",
                )}
              >
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-sm text-foreground truncate">{space.name}</span>
                    {isLocked && <Lock className="h-3 w-3 text-muted-foreground shrink-0" />}
                    {isImpacted && (
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide rounded-full px-1.5 py-0.5 bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/40">
                        <AlertTriangle className="h-3 w-3" /> Will be occupied
                      </span>
                    )}
                    {space.allows_collaborative ? (
                      <span className="text-[10px] uppercase tracking-wide rounded-full px-1.5 py-0.5 bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                        Collaborative
                      </span>
                    ) : (
                      <span className="text-[10px] uppercase tracking-wide rounded-full px-1.5 py-0.5 bg-muted text-muted-foreground border border-border">
                        Private
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums shrink-0">
                    {fullyBooked ? (
                      <span className="inline-flex items-center gap-1 text-destructive font-semibold">
                        <XCircle className="h-3 w-3" /> Fully booked
                      </span>
                    ) : (
                      <>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{freeHours}h free</span>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-destructive font-medium">{bookedHours}h booked</span>
                      </>
                    )}
                    {!isSelected && !isLocked && (
                      <ArrowRight className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition" />
                    )}
                    {isSelected && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-foreground" />
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-28 gap-[2px]" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
                  {slots.map((s, i) => {
                    const inImpact =
                      isImpacted &&
                      selectionRange &&
                      i >= selectionRange.startIdx &&
                      i < selectionRange.endIdx;
                    const impactedAll = isImpacted && !selectionRange;
                    return (
                      <Tooltip key={i}>
                        <TooltipTrigger asChild>
                          <div
                            className={cn(
                              "h-3 rounded-sm",
                              s.booked
                                ? "bg-destructive/40 border border-destructive/50"
                                : inImpact
                                  ? "bg-amber-500/60 border border-amber-500/70"
                                  : impactedAll
                                    ? "bg-amber-500/20 border border-amber-500/40"
                                    : "bg-emerald-500/25 border border-emerald-500/30",
                            )}
                          />
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          <div className="font-semibold">{s.hh}</div>
                          <div
                            className={
                              s.booked
                                ? "text-destructive"
                                : inImpact || impactedAll
                                  ? "text-amber-500"
                                  : "text-emerald-500"
                            }
                          >
                            {s.booked
                              ? "Booked"
                              : inImpact || impactedAll
                                ? `Will be occupied${impactLabel ? ` by ${impactLabel}` : ""}`
                                : "Available"}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
                {spaceBookings.length > 0 && (
                  <div className="mt-2 text-[10px] text-muted-foreground">
                    {spaceBookings.length} reservation{spaceBookings.length === 1 ? "" : "s"} today
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </TooltipProvider>
  );
}
