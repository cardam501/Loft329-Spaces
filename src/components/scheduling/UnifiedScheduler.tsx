import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Layers } from "lucide-react";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { cn } from "@/lib/utils";
import {
  computeBlocks,
  type Block,
  type BookingSlot,
  type SpaceNode,
} from "@/lib/availability";

const HOUR_START = 8;
const HOUR_END = 22; // exclusive
const HOURS = Array.from({ length: HOUR_END - HOUR_START }, (_, i) => HOUR_START + i);
const SLOT_PX = 56;

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function fmtDay(d: Date) {
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function blockTop(b: Block, day: Date): number {
  const dayStart = startOfDay(day);
  const startMs = Math.max(b.start.getTime(), dayStart.getTime() + HOUR_START * 3600_000);
  const minutes = (startMs - (dayStart.getTime() + HOUR_START * 3600_000)) / 60_000;
  return (minutes / 60) * SLOT_PX;
}

function blockHeight(b: Block, day: Date): number {
  const dayStart = startOfDay(day);
  const dayEnd = dayStart.getTime() + HOUR_END * 3600_000;
  const startMs = Math.max(b.start.getTime(), dayStart.getTime() + HOUR_START * 3600_000);
  const endMs = Math.min(b.end.getTime(), dayEnd);
  return Math.max(8, ((endMs - startMs) / 3600_000) * SLOT_PX);
}

function blockInDay(b: Block, day: Date): boolean {
  const dayStart = startOfDay(day).getTime();
  const dayEnd = dayStart + 86400_000;
  return b.start.getTime() < dayEnd && b.end.getTime() > dayStart;
}

export interface UnifiedSchedulerProps {
  spaces: SpaceNode[];
  bookings: BookingSlot[];
  /** ISO date string (yyyy-mm-dd) for the day being viewed. */
  initialDay?: string;
  onSelectSlot?: (spaceId: string, start: Date, end: Date) => void;
}

export function UnifiedScheduler({ spaces, bookings, initialDay, onSelectSlot }: UnifiedSchedulerProps) {
  const [day, setDay] = useState<Date>(() => (initialDay ? new Date(initialDay) : startOfDay(new Date())));

  // Sort: containers first, then their children indented underneath.
  const orderedSpaces = useMemo(() => orderHierarchy(spaces), [spaces]);

  const blocksBySpace = useMemo(() => {
    const map = new Map<string, Block[]>();
    for (const s of orderedSpaces) {
      map.set(s.id, computeBlocks(s.id, bookings, spaces).filter((b) => blockInDay(b, day)));
    }
    return map;
  }, [orderedSpaces, spaces, bookings, day]);

  const shiftDay = (deltaDays: number) => {
    const next = new Date(day);
    next.setDate(next.getDate() + deltaDays);
    setDay(startOfDay(next));
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-base">{fmtDay(day)}</CardTitle>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => shiftDay(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => setDay(startOfDay(new Date()))}>Today</Button>
          <Button size="sm" variant="ghost" onClick={() => shiftDay(1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {/* Desktop timeline */}
        <div className="hidden md:block overflow-x-auto">
          <div className="flex min-w-max">
            {/* Hours gutter */}
            <div className="w-14 shrink-0 border-r bg-muted/30">
              <div className="h-10 border-b" />
              {HOURS.map((h) => (
                <div key={h} style={{ height: SLOT_PX }} className="text-[10px] text-muted-foreground text-right pr-1.5 pt-0.5 border-b">
                  {h}:00
                </div>
              ))}
            </div>
            {/* Space columns */}
            {orderedSpaces.map((s) => {
              const isChild = !!s.parent_space_id;
              const isContainer = !!s.is_container;
              const blocks = blocksBySpace.get(s.id) ?? [];
              return (
                <div key={s.id} className="w-40 shrink-0 border-r">
                  <div className={cn(
                    "h-10 px-2 flex items-center text-xs border-b sticky top-0 bg-background z-10",
                    isContainer && "font-semibold bg-indigo-50/50",
                    isChild && "pl-4 text-muted-foreground"
                  )}>
                    {isChild && <span className="text-muted-foreground/60 mr-1">↳</span>}
                    <span className="truncate">{s.name}</span>
                    {isContainer && <Layers className="h-3 w-3 ml-auto text-indigo-500" />}
                  </div>
                  <div className="relative" style={{ height: HOURS.length * SLOT_PX }}>
                    {/* Hour grid */}
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        className="absolute left-0 right-0 border-b border-border/40 cursor-pointer hover:bg-primary/5"
                        style={{ top: (h - HOUR_START) * SLOT_PX, height: SLOT_PX }}
                        onClick={() => {
                          if (!onSelectSlot) return;
                          const start = new Date(day);
                          start.setHours(h, 0, 0, 0);
                          const end = new Date(start.getTime() + 3600_000);
                          onSelectSlot(s.id, start, end);
                        }}
                      />
                    ))}
                    {/* Blocks */}
                    {blocks.map((b, i) => (
                      <div
                        key={b.sourceBookingId + i}
                        className={cn(
                          "absolute left-1 right-1 rounded-md px-1.5 py-1 text-[10px] leading-tight shadow-sm",
                          b.reason === "direct" && "bg-primary text-primary-foreground",
                          b.reason === "parent" && "bg-amber-500/20 border border-amber-500/60 text-amber-900 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(245,158,11,0.18)_4px,rgba(245,158,11,0.18)_8px)]",
                          b.reason === "child" && "bg-sky-500/15 border border-sky-500/50 text-sky-900 bg-[repeating-linear-gradient(-45deg,transparent,transparent_4px,rgba(14,165,233,0.15)_4px,rgba(14,165,233,0.15)_8px)]",
                        )}
                        style={{ top: blockTop(b, day), height: blockHeight(b, day) }}
                        title={describeBlockTitle(b)}
                      >
                        <div className="font-semibold truncate">
                          {b.reason === "direct" ? (b.title ?? "Reserved") : `Blocked · ${b.sourceSpaceName}`}
                        </div>
                        <div className="opacity-80">
                          {fmtTime(b.start)}–{fmtTime(b.end)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Mobile swipeable cards */}
        <div className="md:hidden p-3">
          <Carousel opts={{ align: "start" }}>
            <CarouselContent>
              {orderedSpaces.map((s) => {
                const blocks = blocksBySpace.get(s.id) ?? [];
                const slots = HOURS.map((h) => {
                  const start = new Date(day);
                  start.setHours(h, 0, 0, 0);
                  const end = new Date(start.getTime() + 3600_000);
                  const conflict = blocks.find((b) => b.start < end && b.end > start);
                  return { h, start, end, conflict };
                });
                return (
                  <CarouselItem key={s.id} className="basis-[85%]">
                    <Card className="border-2">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm flex items-center justify-between">
                          <span>{s.name}</span>
                          {s.is_container && <Badge variant="secondary" className="text-[9px]">Container</Badge>}
                        </CardTitle>
                        {s.parent_space_id && (
                          <p className="text-[10px] text-muted-foreground">
                            inside {spaces.find((x) => x.id === s.parent_space_id)?.name}
                          </p>
                        )}
                      </CardHeader>
                      <CardContent className="space-y-1.5 pt-0">
                        {slots.map(({ h, start, end, conflict }) => (
                          <button
                            key={h}
                            disabled={!!conflict || !onSelectSlot}
                            onClick={() => onSelectSlot?.(s.id, start, end)}
                            className={cn(
                              "w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs border transition-colors",
                              conflict
                                ? conflict.reason === "direct"
                                  ? "bg-primary/10 border-primary/30 text-primary cursor-not-allowed"
                                  : "bg-amber-50 border-amber-200 text-amber-900 cursor-not-allowed"
                                : "bg-background border-border hover:bg-primary/5 active:scale-[0.98]"
                            )}
                          >
                            <span className="font-medium">{h}:00 – {h + 1}:00</span>
                            <span className="text-[10px] truncate ml-2">
                              {conflict ? describeBlockTitle(conflict) : "Available"}
                            </span>
                          </button>
                        ))}
                      </CardContent>
                    </Card>
                  </CarouselItem>
                );
              })}
            </CarouselContent>
            <CarouselPrevious className="hidden" />
            <CarouselNext className="hidden" />
          </Carousel>
          <p className="text-[10px] text-muted-foreground text-center mt-2">Swipe between spaces →</p>
        </div>
      </CardContent>
    </Card>
  );
}

function fmtTime(d: Date) {
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function describeBlockTitle(b: Block): string {
  if (b.reason === "direct") return `${b.title ?? "Reserved"} · ${fmtTime(b.start)}–${fmtTime(b.end)}`;
  if (b.reason === "parent") return `Blocked by ${b.sourceSpaceName} (parent)`;
  return `Blocked by ${b.sourceSpaceName} (child)`;
}

function orderHierarchy(spaces: SpaceNode[]): SpaceNode[] {
  const roots = spaces.filter((s) => !s.parent_space_id);
  const out: SpaceNode[] = [];
  const walk = (node: SpaceNode) => {
    out.push(node);
    for (const c of spaces.filter((x) => x.parent_space_id === node.id)) walk(c);
  };
  roots.forEach(walk);
  // append orphans whose parent isn't in the list
  for (const s of spaces) if (!out.includes(s)) out.push(s);
  return out;
}
