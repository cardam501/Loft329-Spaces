import { createFileRoute, useNavigate, useRouter, Link } from "@tanstack/react-router";
import { useEffect, useState, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { computePrice, hoursBetween, PRIVACY_LABELS } from "@/lib/booking-utils";
import { toast } from "sonner";
import { ShieldAlert, Lock, UserCog, Clock, Ban, Zap } from "lucide-react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { createBookingCheckout } from "@/utils/payments.functions";

import { SpacesAvailabilityOverview } from "@/components/booking/SpacesAvailabilityOverview";
import { MembershipEligibility } from "@/components/booking/MembershipEligibility";
import { BookingsDisabledNotice } from "@/components/booking/BookingsDisabledNotice";
import { footprintsIntersect, getConcreteSpaceFootprint } from "@/lib/space-footprints";
import { useFeature } from "@/lib/use-feature";
import { useTenant } from "@/lib/tenant-context";

type MismatchKind = "Role" | "Membership" | "Privacy" | "Space restriction" | "Account setup" | "Session" | "Permissions";
type BlockCategory = "permission" | "setup" | "session";

const NON_MEMBER_MESSAGE = "You are booking as a Non-Member. Standard rates will apply. Collaborative/shared spaces and member-only features are restricted — upgrade your membership to unlock them.";
const NON_MEMBER_COLLAB_MESSAGE = "Non-Members cannot book collaborative/shared spaces. Choose a private space (Office A) or upgrade your membership.";

interface Mismatch {
  kind: MismatchKind;
  rule: string;
  expected: string;
  actual: string;
}

interface BlockReason {
  category: BlockCategory;
  title: string;
  message: string;
  suggestion?: string;
  rule: string;
  mismatches: Mismatch[];
  primaryAction?: { label: string; kind: "signin" | "retry-setup" | "switch-space" | "membership" | "upgrade-tab" };
}

function buildBlockReason(opts: {
  roles: string[];
  spaceName: string;
  spaceId: string;
  privacy: "shared" | "partial" | "full";
}): BlockReason {
  const { roles, spaceName, spaceId, privacy } = opts;
  const roleLabel = roles[0] ?? "no role";

  if (roles.includes("pianist") && !["office-b", "studio-b"].includes(spaceId)) {
    return {
      category: "permission",
      primaryAction: { label: "Switch space", kind: "switch-space" },
      title: "Pianist access is limited",
      message: `Pianist members can only book Office B or Studio B. ${spaceName} is outside that allow-list.`,
      suggestion: "Switch the space to Office B or Studio B to continue.",
      rule: "Pianist space allow-list (can_book_space)",
      mismatches: [
        {
          kind: "Role",
          rule: "Pianist space allow-list",
          expected: "office-b or studio-b",
          actual: `${spaceId} (${spaceName})`,
        },
      ],
    };
  }
  if (!roles.includes("admin") && !roles.includes("pianist") && spaceId === "office-b") {
    return {
      category: "permission",
      primaryAction: { label: "Switch space", kind: "switch-space" },
      title: "Office B is restricted",
      message: `Office B is reserved for Pianist / Admin access only.`,
      suggestion: "Pick Studio A, Studio B, Office A, Suite B, or Full Suite.",
      rule: "Office B Pianist/Admin allow-list",
      mismatches: [
        {
          kind: "Membership",
          rule: "Office B allow-list",
          expected: "Pianist or Admin",
          actual: `${roleLabel} on ${spaceId} (${spaceName})`,
        },
      ],
    };
  }
  if (roles.includes("philanthropic") && !["studio-a", "studio-b", "office-a", "suite-b", "full-suite"].includes(spaceId)) {
    const ms: Mismatch[] = [
      {
        kind: "Role",
        rule: "Philanthropic space allow-list",
        expected: "Studio A, Studio B, Office A, Suite B, or Full Suite (private booking)",
        actual: `${spaceId} (${spaceName})`,
      },
    ];
    return {
      category: "permission",
      primaryAction: { label: "Switch space", kind: "switch-space" },
      title: "Space outside Philanthropic allow-list",
      message: `Philanthropic members can make private bookings in Studio A, Studio B, Office A, Suite B, or the Full Suite. ${spaceName} is not in the allow-list.`,
      suggestion: "Any private booking space is allowed. Collaborative/shared mode cannot be used for content creation.",
      rule: "Philanthropic private-booking allow-list",
      mismatches: ms,
    };
  }

  if (roles.includes("entrepreneur")) {
    return {
      category: "permission",
      primaryAction: { label: "Switch space", kind: "switch-space" },
      title: "Not part of your plan",
      message: `Your Entrepreneur plan doesn't currently include ${spaceName}.`,
      suggestion: "Pick another space or contact an admin to extend access.",
      rule: "Entrepreneur plan space allow-list",
      mismatches: [
        {
          kind: "Membership",
          rule: "Entrepreneur plan space allow-list",
          expected: "space included in Entrepreneur plan",
          actual: `${spaceId} (${spaceName})`,
        },
      ],
    };
  }
  return {
    category: "permission",
    primaryAction: { label: "Switch space", kind: "switch-space" },
    title: "Booking not permitted",
    message: `Your role doesn't permit booking ${spaceName}.`,
    suggestion: "Pick another space or contact an admin if you believe this is a mistake.",
    rule: "Server-side role check (can_book_space)",
    mismatches: [
      {
        kind: "Role",
        rule: "Server-side role check",
        expected: "role permitted for this space",
        actual: roleLabel,
      },
      {
        kind: "Space restriction",
        rule: "Space access policy",
        expected: "space allowed for your role",
        actual: `${spaceId} (${spaceName})`,
      },
    ],
  };
}

import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";
import { isSlotAvailable, describeBlock, type SpaceNode, type BookingSlot } from "@/lib/availability";

export const Route = createFileRoute("/booking")({
  component: () => (
    <BusinessStatusGuard>
      <ModuleGuard module="bookings" label="Bookings">
        <BookingPage />
      </ModuleGuard>
    </BusinessStatusGuard>
  ),
  errorComponent: BookingErrorFallback,
  validateSearch: (s: Record<string, unknown>) => ({
    date: typeof s.date === "string" ? s.date : undefined,
    space: typeof s.space === "string" ? s.space : undefined,
    bookingType: typeof s.bookingType === "string" ? s.bookingType : undefined,
  }),
});

function BookingErrorFallback({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const message = error?.message || "";
  const isUndefinedData = /Cannot read propert(y|ies) of undefined/i.test(message);
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-16">
      <div className="max-w-md w-full rounded-2xl border border-border/60 bg-card/80 backdrop-blur p-8 text-center space-y-4 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="text-sm text-muted-foreground">
          {isUndefinedData
            ? "We couldn't load part of the booking data. This is usually temporary — please try again."
            : "The booking page hit an unexpected error. You can retry, or head back to the dashboard."}
        </p>
        {message && (
          <p className="text-xs text-muted-foreground/80 bg-muted/40 rounded-lg p-2 break-words">
            {message}
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-2 justify-center pt-2">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-xl bg-foreground text-background px-4 py-2 text-sm font-medium hover:bg-foreground/90 transition"
          >
            Retry
          </button>
          <Link
            to="/dashboard"
            className="inline-flex items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium hover:bg-muted transition"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

interface Space { id: string; name: string; base_hourly_rate: number; allows_collaborative?: boolean; is_bookable?: boolean; }
interface PricingRule {
  membership_type_id: string | null;
  space_id: string | null;
  hourly_rate: number;
  privacy_addon: number;
  overage_rate: number;
  cleaning_fee: number;
  included_hours_apply: boolean;
  is_active: boolean;
}
interface BookingType { id: string; name: string; description: string | null; blocks: string[]; }

function BookingPage() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const nav = useNavigate();
  const search = Route.useSearch();
  const bookingsEnabled = useFeature("bookings");
  const tenantId = tenant.business_id;
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [policy, setPolicy] = useState<{ cleaning: { amount: number; min_attendees: number; min_hours: number }; addons: Record<string, number> } | null>(null);
  const [roles, setRoles] = useState<string[]>([]);

  const [spaceId, setSpaceId] = useState(search.space ?? "studio-a");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => search.date ?? new Date().toISOString().slice(0, 10));
  const [start, setStart] = useState("10:00");
  const [hours, setHours] = useState(2);
  // Bookings are always private reservations. Collaborative/shared is a membership
  // access state (walk-in benefit), not a booking type — see business rules.
  const privacy = "full" as const;
  const setPrivacy = (_v: "shared" | "partial" | "full") => {};
  const [attendees, setAttendees] = useState(1);
  const [busy, setBusy] = useState(false);
  const [blockReason, setBlockReason] = useState<BlockReason | null>(null);
  const [highlightSpace, setHighlightSpace] = useState(false);
  const [dayBookings, setDayBookings] = useState<{ start_time: string; end_time: string; space_id: string; booking_type_id: string | null }[]>([]);
  const [bookingTypes, setBookingTypes] = useState<BookingType[]>([]);
  const [bookingTypeId, setBookingTypeId] = useState<string>(search.bookingType ?? "");
  const [memberHours, setMemberHours] = useState<{ used: number; cap: number | null } | null>(null);
  const [membershipTypeId, setMembershipTypeId] = useState<string | null>(null);
  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);
  const [pendingBookingId, setPendingBookingId] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const isAdmin = roles.includes("admin");
  const isPianist = roles.includes("pianist") && !isAdmin;
  const isNonMember = roles.includes("non_member") && !isAdmin;
  const isPhilanthropic = roles.includes("philanthropic") && !isAdmin;
  const allowedSpaces = useMemo(() => {
    // Hide non-bookable spaces from everyone in the booking UI (still enforced server-side)
    const bookable = spaces.filter((s) => s.is_bookable !== false);
    if (isAdmin) return bookable;
    if (isPianist) return bookable.filter((s) => s.id === "office-b" || s.id === "studio-b");
    if (isPhilanthropic) return bookable.filter((s) => ["studio-a", "studio-b", "office-a"].includes(s.id));
    // Office B is Pianist/Admin only — hide from every other role (members, entrepreneurs, non-members)
    return bookable.filter((s) => s.id !== "office-b");
  }, [spaces, isAdmin, isPianist, isPhilanthropic]);

  // Unified reservation options — what users actually pick.
  // Each option maps to a (spaceId, bookingTypeId) pair. Office B is never user-selectable;
  // it gets blocked automatically by Suite B / Full Suite booking types on the server.
  type ReserveOption = {
    key: string;
    label: string;
    description: string;
    spaceId: string;
    bookingTypeId: string; // "" means single-space booking with no type
    blocks: string[];      // for hint UI
    requiresCollaborative?: boolean;
  };
  const reserveOptions = useMemo<ReserveOption[]>(() => {
    const bookable = spaces.filter((s) => s.is_bookable !== false);
    const spaceIds = new Set(bookable.map((s) => s.id));
    const staticOptions: ReserveOption[] = [
      { key: "studio-a",   label: "Studio A",   description: "Studio A only",                         spaceId: "studio-a", bookingTypeId: "",           blocks: ["studio-a"],                                       requiresCollaborative: true },
      { key: "studio-b",   label: "Studio B",   description: "Studio B only",                         spaceId: "studio-b", bookingTypeId: "",           blocks: ["studio-b"],                                       requiresCollaborative: true },
      { key: "office-a",   label: "Office A",   description: "Office A only",                         spaceId: "office-a", bookingTypeId: "",           blocks: ["office-a"] },
      { key: "office-b",   label: "Office B",   description: "Office B (Pianist / Admin only)",       spaceId: "office-b", bookingTypeId: "",           blocks: ["office-b"] },
      { key: "suite-b",    label: "Suite B",    description: "Studio B + Office A + Office B",        spaceId: "suite-b",    bookingTypeId: "suite-b",    blocks: ["studio-b", "office-a", "office-b"] },
      { key: "full-suite", label: "Full Suite", description: "Studio A + Studio B + Office A + Office B", spaceId: "full-suite", bookingTypeId: "full-suite", blocks: ["studio-a", "studio-b", "office-a", "office-b"] },
    ].filter((o) => spaceIds.has(o.spaceId));
    const staticIds = new Set(staticOptions.map((o) => o.spaceId));
    const customOptions: ReserveOption[] = bookable
      .filter((s) => !staticIds.has(s.id))
      .map((s) => ({
        key: s.id,
        label: s.name,
        description: `${s.name} only`,
        spaceId: s.id,
        bookingTypeId: "",
        blocks: [s.id],
        requiresCollaborative: s.allows_collaborative,
      }));
    const all = [...staticOptions, ...customOptions];
    if (isAdmin) return all;
    if (isPianist) return all.filter((o) => o.key === "studio-b" || o.key === "office-b");
    // Hide Office B from everyone else (still enforced via Suite B / Full Suite blocks)
    const visible = all.filter((o) => o.key !== "office-b");
    if (isPhilanthropic) return visible.filter((o) => ["studio-a", "studio-b", "office-a", "suite-b", "full-suite"].includes(o.key));
    // Non-Member: all reservation options except Office B (Pianist/Admin only)
    if (isNonMember) return visible;
    return visible;
  }, [spaces, isAdmin, isPianist, isPhilanthropic, isNonMember]);

  const reserveKey = useMemo(() => {
    const match = reserveOptions.find(
      (o) => o.spaceId === spaceId && (o.bookingTypeId || "") === (bookingTypeId || ""),
    );
    return match?.key ?? reserveOptions[0]?.key ?? "studio-a";
  }, [reserveOptions, spaceId, bookingTypeId]);

  useEffect(() => {
    if (!user) return;
    supabase.from("app_roles").select("role").eq("user_id", user.id).eq("business_id", tenantId)
      .then(({ data }) => setRoles((data ?? []).map((r) => r.role as string)));

    // Pull member's monthly hour usage + plan cap (for Entrepreneur tracker)
    (async () => {
      const { data: m } = await supabase
        .from("members")
        .select("hours_used_this_month, membership_type_id")
        .eq("user_id", user.id)
        .eq("business_id", tenantId)
        .maybeSingle();
      if (!m) {
        setMemberHours(null);
        setMembershipTypeId(null);
        return;
      }
      let cap: number | null = null;
      if (m.membership_type_id) {
        const { data: mt } = await supabase
          .from("membership_types")
          .select("max_private_hours_per_month, hours_included")
          .eq("id", m.membership_type_id)
          .maybeSingle();
        cap = (mt?.max_private_hours_per_month ?? mt?.hours_included) ?? null;
      }
      setMemberHours({ used: Number(m.hours_used_this_month ?? 0), cap });
      setMembershipTypeId(m.membership_type_id ?? null);
    })();
  }, [user, tenantId]);

  // Load all pricing rules (MemberWisePricing is the primary pricing source).
  useEffect(() => {
    supabase
      .from("pricing_rules")
      .select("membership_type_id,space_id,hourly_rate,privacy_addon,overage_rate,cleaning_fee,included_hours_apply,is_active")
      .eq("business_id", tenantId)
      .eq("is_active", true)
      .then(({ data }) => setPricingRules((data ?? []) as PricingRule[]));
  }, [tenantId]);

  useEffect(() => {
    supabase.from("spaces").select("id,name,base_hourly_rate,allows_collaborative,is_bookable").eq("business_id", tenantId).eq("is_active", true).order("display_order").then(({ data }) => setSpaces(data ?? []));
    supabase.from("booking_policies").select("key,value").eq("business_id", tenantId).in("key", ["cleaning_fee", "privacy_addons"]).then(({ data }) => {
      const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as Record<string, unknown>]));
      const cleaning = (m.cleaning_fee as { amount: number; min_attendees: number; min_hours: number } | undefined)
        ?? { amount: 0, min_attendees: 0, min_hours: 0 };
      const addons = (m.privacy_addons as Record<string, number> | undefined) ?? {};
      setPolicy({ cleaning, addons });
    });
    // Fetch booking types and their blocked spaces
    (async () => {
      const [{ data: types }, { data: blocks }] = await Promise.all([
        supabase.from("booking_types" as never).select("id,name,description"),
        supabase.from("booking_type_blocks" as never).select("booking_type_id,space_id"),
      ]);
      const byType = new Map<string, string[]>();
      ((blocks ?? []) as { booking_type_id: string; space_id: string }[]).forEach((b) => {
        const arr = byType.get(b.booking_type_id) ?? [];
        arr.push(b.space_id);
        byType.set(b.booking_type_id, arr);
      });
      const merged: BookingType[] = ((types ?? []) as { id: string; name: string; description: string | null }[])
        .map((t) => ({ ...t, blocks: byType.get(t.id) ?? [] }));
      setBookingTypes(merged);
    })();
  }, [user, tenantId]);

  const selectedBookingType = useMemo(
    () => bookingTypes.find((t) => t.id === bookingTypeId) ?? null,
    [bookingTypes, bookingTypeId],
  );
  const spaceNameById = useMemo(
    () => Object.fromEntries(spaces.map((s) => [s.id, s.name])) as Record<string, string>,
    [spaces],
  );

  // Set of space IDs that the current reservation actually occupies/blocks
  const affectedSpaceIds = useMemo(() => {
    const opt = reserveOptions.find((o) => o.spaceId === spaceId && (o.bookingTypeId || "") === (bookingTypeId || ""));
    return new Set<string>(opt?.blocks ?? [spaceId]);
  }, [reserveOptions, spaceId, bookingTypeId]);

  // Map booking_type_id -> spaces it blocks (so we know which existing bookings extend into our affected spaces)
  const blocksByTypeId = useMemo(() => {
    const m = new Map<string, string[]>();
    bookingTypes.forEach((t) => m.set(t.id, t.blocks));
    return m;
  }, [bookingTypes]);
  const blocksByTypeSetMap = useMemo(
    () => new Map(Array.from(blocksByTypeId.entries()).map(([key, ids]) => [key, new Set(ids)])),
    [blocksByTypeId],
  );

  // Fetch confirmed bookings for the day across ALL spaces, then filter to those that conflict with our affected spaces
  useEffect(() => {
    if (!date) return;
    const [y, mo, d] = date.split("-").map(Number);
    const dayStart = new Date(y, mo - 1, d, 0, 0, 0).toISOString();
    const dayEnd = new Date(y, mo - 1, d + 1, 0, 0, 0).toISOString();
    let cancelled = false;
    const reload = () => {
      supabase
        .from("bookings")
        .select("start_time,end_time,space_id,booking_type_id")
        .eq("business_id", tenantId)
        .in("status", ["confirmed", "pending", "awaiting_payment"])
        .lt("start_time", dayEnd)
        .gt("end_time", dayStart)
        .then(({ data }) => {
          if (cancelled) return;
          const rows = (data ?? []) as { start_time: string; end_time: string; space_id: string; booking_type_id: string | null }[];
          const selectedFootprint = getConcreteSpaceFootprint({
            spaceId,
            bookingTypeId,
            blocksByType: blocksByTypeSetMap,
          });
          const filtered = rows.filter((r) => {
            const bookingFootprint = getConcreteSpaceFootprint({
              spaceId: r.space_id,
              bookingTypeId: r.booking_type_id,
              blocksByType: blocksByTypeSetMap,
            });
            return footprintsIntersect(bookingFootprint, selectedFootprint);
          });
          setDayBookings(filtered);
        });
    };
    reload();
    const channel = supabase
      .channel("booking-form-availability")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `business_id=eq.${tenantId}` }, reload)
      .subscribe();
    return () => { cancelled = true; supabase.removeChannel(channel); };
  }, [date, spaceId, bookingTypeId, blocksByTypeSetMap, tenantId]);

  // Snap selected reservation to one allowed by the current role
  useEffect(() => {
    if (reserveOptions.length === 0) return;
    const matches = reserveOptions.find(
      (o) => o.spaceId === spaceId && (o.bookingTypeId || "") === (bookingTypeId || ""),
    );
    if (!matches) {
      const first = reserveOptions[0];
      setSpaceId(first.spaceId);
      setBookingTypeId(first.bookingTypeId);
    }
  }, [reserveOptions, spaceId, bookingTypeId]);

  // Suite B and Full Suite booking types automatically book multiple spaces and
  // therefore must always be treated as full-privacy reservations.
  const isAutoFullPrivacy = bookingTypeId === "suite-b" || bookingTypeId === "full-suite";
  useEffect(() => {
    if (isAutoFullPrivacy && privacy !== "full") {
      setPrivacy("full");
    }
  }, [isAutoFullPrivacy, privacy]);

  // Today (local) in YYYY-MM-DD — used to block past date selection.
  const todayStr = useMemo(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  }, []);
  const isPastDate = date < todayStr;

  // For each half-hour start slot, compute whether it is inside an existing
  // booking ("booked"), whether the slot is already in the past ("past"),
  // and the maximum duration in hours you could book starting at that slot
  // before hitting the next booking ("maxHours").
  const startSlotInfo = useMemo(() => {
    const map = new Map<string, { booked: boolean; maxHours: number; past: boolean }>();
    const [y, mo, d] = date.split("-").map(Number);
    const intervals = dayBookings.map((b) => ({
      s: new Date(b.start_time).getTime(),
      e: new Date(b.end_time).getTime(),
    }));
    const nowMs = Date.now();
    for (let i = 0; i < 48; i++) {
      const h = Math.floor(i / 2);
      const m = i % 2 === 0 ? 0 : 30;
      const startMs = new Date(y, mo - 1, d, h, m, 0).getTime();
      const inside = intervals.some((iv) => iv.s <= startMs && startMs < iv.e);
      const nextStart = intervals
        .filter((iv) => iv.s > startMs)
        .reduce((min, iv) => Math.min(min, iv.s), Infinity);
      const maxHours = inside ? 0 : nextStart === Infinity ? 24 : (nextStart - startMs) / 3_600_000;
      const past = startMs <= nowMs;
      const hh = String(h).padStart(2, "0");
      const mm = m === 30 ? "30" : "00";
      map.set(`${hh}:${mm}`, { booked: inside, maxHours, past });
    }
    return map;
  }, [dayBookings, date]);

  // A start time is only "fully unavailable" when the slot itself is inside
  // an existing booking. Earlier slots that just can't fit the current
  // duration remain selectable so the user can shorten the duration instead.
  const disabledStarts = useMemo(() => {
    const set = new Set<string>();
    for (const [k, v] of startSlotInfo) if (v.booked || v.past) set.add(k);
    return set;
  }, [startSlotInfo]);

  const startReason = useMemo(() => {
    const info = startSlotInfo.get(start);
    if (!info) return null;
    if (info.past) return "past" as const;
    if (info.booked) return "booked" as const;
    if (hours > info.maxHours + 1e-9) return "duration" as const;
    return null;
  }, [startSlotInfo, start, hours]);
  const durationConflicts = startReason !== null;

  const space = useMemo(() => spaces.find((s) => s.id === spaceId), [spaces, spaceId]);

  // Build a plain-language "why is this slot allowed?" summary based on same-day bookings
  // for the currently selected space. Surfaced on the reserve/checkout step.
  const selectionCheck = useMemo(() => {
    if (!date || !start) return null;
    const [y, mo, d] = date.split("-").map(Number);
    const [sh, sm] = start.split(":").map(Number);
    const startMs = new Date(y, mo - 1, d, sh, sm, 0).getTime();
    const endMs = startMs + hours * 3_600_000;

    const intervals = dayBookings.map((b) => ({
      s: new Date(b.start_time).getTime(),
      e: new Date(b.end_time).getTime(),
      space_id: b.space_id,
    }));
    const conflicts = intervals.filter((iv) => startMs < iv.e && iv.s < endMs);

    // Adjacent / nearest reservations on the same day, before & after the selection
    const before = intervals
      .filter((iv) => iv.e <= startMs)
      .sort((a, b) => b.e - a.e)[0];
    const after = intervals
      .filter((iv) => iv.s >= endMs)
      .sort((a, b) => a.s - b.s)[0];

    const fmt = (ms: number) =>
      new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });

    const gapBeforeMin = before ? Math.round((startMs - before.e) / 60000) : null;
    const gapAfterMin = after ? Math.round((after.s - endMs) / 60000) : null;

    return {
      ok: conflicts.length === 0,
      startMs,
      endMs,
      windowLabel: `${fmt(startMs)} – ${fmt(endMs)}`,
      conflicts: conflicts.map((c) => ({ label: `${fmt(c.s)} – ${fmt(c.e)}`, space: spaceNameById[c.space_id] ?? c.space_id })),
      before: before ? { label: `${fmt(before.s)} – ${fmt(before.e)}`, gapMin: gapBeforeMin! } : null,
      after: after ? { label: `${fmt(after.s)} – ${fmt(after.e)}`, gapMin: gapAfterMin! } : null,
      sameDayCount: intervals.length,
      affectedSpaces: Array.from(affectedSpaceIds).map((id) => spaceNameById[id] ?? id),
    };
  }, [date, start, hours, dayBookings, affectedSpaceIds, spaceNameById]);

  // MemberWisePricing is the primary source of truth: look up the rule for
  // (membership_type_id, space_id) first, then fall back to space.base_hourly_rate.
  const activeRule = useMemo<PricingRule | null>(() => {
    if (!space) return null;
    if (!membershipTypeId) return null;
    // Prefer a rule keyed by the booking type (suite-b / full-suite) when one is selected,
    // since those bundles are priced independently of the underlying physical space.
    if (bookingTypeId) {
      const byType = pricingRules.find(
        (r) => r.space_id === bookingTypeId && r.membership_type_id === membershipTypeId && r.is_active !== false,
      );
      if (byType) return byType;
    }
    const match = pricingRules.find(
      (r) => r.space_id === space.id && r.membership_type_id === membershipTypeId && r.is_active !== false,
    );
    return match ?? null;
  }, [pricingRules, membershipTypeId, space, bookingTypeId]);

  const breakdown = useMemo(() => {
    if (!space || !policy) return null;
    // Admins never pay — show a zeroed estimate so the UI matches the
    // actual amount that will be charged at submit (owed = 0).
    if (isAdmin) {
      return { hourly: 0, privacy: 0, cleaning: 0, hours, total: 0 };
    }
    const baseHourly = activeRule ? Number(activeRule.hourly_rate) : space.base_hourly_rate;
    const ruleAddon = activeRule ? Number(activeRule.privacy_addon) : (policy.addons[privacy] ?? 0);
    const cleaningAmt = activeRule && activeRule.cleaning_fee > 0
      ? Number(activeRule.cleaning_fee)
      : policy.cleaning.amount;
    return computePrice({
      baseHourlyRate: baseHourly,
      privacyAddon: ruleAddon,
      hours, attendees,
      cleaningFeeAmount: cleaningAmt,
      cleaningMinAttendees: policy.cleaning.min_attendees,
      cleaningMinHours: policy.cleaning.min_hours,
    });
  }, [space, policy, activeRule, privacy, hours, attendees, isAdmin]);

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col">
        <main className="flex-1 container-editorial py-20 text-center">
          <h1 className="mb-4">Sign in to book</h1><Link to="/auth"><Button>Sign in</Button></Link>
        </main></div>
    );
  }

  if (!bookingsEnabled) {
    return <BookingsDisabledNotice variant="page" />;
  }

  const hasOverlap = (selectionCheck && !selectionCheck.ok) || durationConflicts;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!space || !breakdown || !policy) return;
    setBlockReason(null);

    // Hard block: past dates / times can never be submitted.
    {
      const [y, mo, d] = date.split("-").map(Number);
      const [sh, sm] = start.split(":").map(Number);
      const startMs = new Date(y, mo - 1, d, sh, sm, 0, 0).getTime();
      const endMs = startMs + hours * 3_600_000;
      const nowMs = Date.now();
      if (date < todayStr || startMs <= nowMs || endMs <= nowMs) {
        toast.error("You cannot book a date or time in the past. Please choose a future time slot.");
        return;
      }
    }

    // Hard block: overlapping bookings (Approved / Reserved / Payment Pending).
    if (hasOverlap) {
      toast.error("The selected time slot overlaps with an existing booking. Please choose another time.");
      requestAnimationFrame(() => {
        document.getElementById("overlap-block-alert")?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return;
    }


    const showBlock = (r: BlockReason) => {
      // Find the first allowed space that isn't the blocked one
      const suggested = allowedSpaces.find((s) => s.id !== spaceId) ?? allowedSpaces[0];
      const enriched: BlockReason = suggested && suggested.id !== spaceId
        ? {
            ...r,
            suggestion: `We've highlighted ${suggested.name} as your next available option — review and confirm to continue.`,
          }
        : r;
      setBlockReason(enriched);
      if (suggested && suggested.id !== spaceId) {
        setSpaceId(suggested.id);
      }
      // Pulse the space field briefly
      setHighlightSpace(true);
      window.setTimeout(() => setHighlightSpace(false), 2200);
      toast.error(enriched.title, { description: enriched.message });
      requestAnimationFrame(() => {
        document.getElementById("booking-block-alert")?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    };

    // Client guard — Office B is Pianist/Admin only
    if (!isAdmin && !isPianist && spaceId === "office-b") {
      showBlock(buildBlockReason({ roles, spaceName: space.name, spaceId, privacy }));
      return;
    }
    // Client guard
    if (isPianist && spaceId !== "office-b" && spaceId !== "studio-b") {
      showBlock(buildBlockReason({ roles, spaceName: space.name, spaceId, privacy }));
      return;
    }
    // Philanthropic: Studio A, Studio B, Office A (Office B blocked unless via Suite B / Full Suite booking type)
    if (isPhilanthropic && !["studio-a", "studio-b", "office-a"].includes(spaceId)) {
      showBlock(buildBlockReason({ roles, spaceName: space.name, spaceId, privacy }));
      return;
    }
    // Server-side authoritative role check
    const { data: allowed, error: rpcErr } = await supabase.rpc("can_book_space", {
      _user_id: user.id,
      _space_id: spaceId,
    });
    if (rpcErr) { toast.error("Couldn't verify access", { description: rpcErr.message }); return; }
    if (!allowed) {
      showBlock(buildBlockReason({ roles, spaceName: space.name, spaceId, privacy }));
      return;
    }

    // Pre-flight hour check (skipped for admins). Blocks the booking if the
    // member doesn't have enough included hours, and surfaces upgrade /
    // overage options before any insert hits the database.
    if (!isAdmin) {
      const { data: hoursCheck, error: hoursErr } = await supabase.rpc(
        "check_booking_hours",
        { _user_id: user.id, _hours: hours },
      );
      if (hoursErr) {
        toast.error("Couldn't verify your remaining hours", { description: hoursErr.message });
        return;
      }
      const check = (hoursCheck ?? {}) as {
        allowed?: boolean;
        remaining?: number;
        included?: number;
        overage_hours?: number;
        overage_amount?: number;
        overage_rate?: number;
        membership_name?: string;
      };
      if (check.allowed === false && (check.included ?? 0) > 0) {
        const overageH = Number(check.overage_hours ?? 0);
        const overageAmt = Number(check.overage_amount ?? 0);
        const remaining = Number(check.remaining ?? 0);
        const rate = Number(check.overage_rate ?? 0);
        const proceed = window.confirm(
          `You only have ${remaining}h remaining on your ${check.membership_name} plan, but this booking is ${hours}h.\n\n` +
          `• Click OK to approve a $${overageAmt.toFixed(2)} overage charge (${overageH}h × $${rate}/h) and continue.\n` +
          `• Click Cancel to upgrade your membership or buy more hours.`,
        );
        if (!proceed) {
          nav({ to: "/dashboard", search: { tab: "upgrade" } });
          return;
        }
      }
    }

    setBusy(true);
    try {
    const [year, month, day] = date.split("-").map(Number);
    const [startHour, startMinute] = start.split(":").map(Number);
    const startDate = new Date(year, month - 1, day, startHour, startMinute, 0, 0);
    const endDate = new Date(startDate.getTime() + hours * 3_600_000);

    // Cascading availability backstop — block writes where a parent (e.g. Full
    // Suite) or any nested child space has an overlapping reservation. The
    // master scheduler shows the conflict visually; this enforces it at the
    // database write boundary so out-of-band navigation cannot bypass it.
    try {
      const { data: spaceTree } = await supabase
        .from("spaces")
        .select("id,name,parent_space_id,is_container")
        .eq("business_id", tenantId);
      const { data: activeBookings } = await supabase
        .from("bookings")
        .select("id,space_id,start_time,end_time,status,title,user_id")
        .eq("business_id", tenantId)
        .in("status", ["confirmed", "awaiting_payment", "pending"])
        .gte("end_time", new Date(startDate.getTime() - 86400_000).toISOString())
        .lte("start_time", new Date(endDate.getTime() + 86400_000).toISOString());
      const check = isSlotAvailable(
        spaceId,
        startDate,
        endDate,
        (activeBookings ?? []) as BookingSlot[],
        (spaceTree ?? []) as SpaceNode[],
      );
      if (!check.available) {
        setBusy(false);
        const detail = check.conflicts.map(describeBlock).slice(0, 3).join(" · ");
        toast.error("Space conflict — reservation blocked", { description: detail });
        showBlock({
          category: "permission",
          title: "Space conflict — reservation blocked",
          message: `That window overlaps an existing reservation on a parent or nested space. ${detail}`,
          suggestion: "Pick a different time or a space that isn't part of the conflicting booking.",
          rule: "Cascading availability engine (isSlotAvailable)",
          mismatches: check.conflicts.slice(0, 5).map((c) => ({
            kind: "Space restriction" as MismatchKind,
            rule: c.reason === "direct" ? "Direct booking" : c.reason === "parent" ? "Parent reservation" : "Child reservation",
            expected: "free slot for selected space",
            actual: `${c.sourceSpaceName} ${c.start.toLocaleString()} – ${c.end.toLocaleTimeString()}`,
          })),
        });
        return;
      }
    } catch (availErr) {
      console.warn("[booking] cascading availability check failed", availErr);
      // Fall through — DB triggers and unique constraints remain the last line of defense.
    }


    // Booking lifecycle:
    //  - admin                              → confirmed, payment bypassed
    //  - >= 48h ahead, payment owed         → awaiting_payment (soft hold, blocks slot, pay-now)
    //  - >= 48h ahead, no payment owed      → confirmed
    //  - <  48h ahead                       → pending (admin approval; after approval flips to awaiting_payment)
    const hoursAhead = (startDate.getTime() - Date.now()) / 3_600_000;
    const withinAllowed = hoursAhead >= 48;
    const resolvedHourly = activeRule ? Number(activeRule.hourly_rate) : space.base_hourly_rate;
    const resolvedAddon = activeRule ? Number(activeRule.privacy_addon) : (policy.addons[privacy] ?? 0);
    const owed = isAdmin ? 0 : breakdown.total;
    let nextStatus: "confirmed" | "pending" | "awaiting_payment";
    let nextPaymentStatus: "completed" | "pending";
    if (isAdmin) {
      nextStatus = "confirmed";
      nextPaymentStatus = "completed";
    } else if (!withinAllowed) {
      nextStatus = "pending";
      nextPaymentStatus = "pending";
    } else if (owed > 0) {
      nextStatus = "awaiting_payment";
      nextPaymentStatus = "pending";
    } else {
      nextStatus = "confirmed";
      nextPaymentStatus = "completed";
    }


    const payload = {
      space_id: spaceId,
      user_id: user.id,
      title,
      start_time: startDate.toISOString(),
      end_time: endDate.toISOString(),
      privacy_mode: privacy,
      attendees,
      hourly_rate: isAdmin ? 0 : resolvedHourly,
      privacy_addon: isAdmin ? 0 : resolvedAddon,
      cleaning_fee: isAdmin ? 0 : breakdown.cleaning,
      total_amount: owed,
      booking_type_id: bookingTypeId || null,
      within_allowed_window: isAdmin ? true : withinAllowed,
      payment_status: nextPaymentStatus,
      status: nextStatus,
      admin_override: isAdmin,
      business_id: tenantId,
    };
    let { data: inserted, error } = await supabase
      .from("bookings")
      .insert([payload] as never)
      .select("id")
      .single();
    // Self-heal: if the user's profile/member rows are missing, repair and retry once.
    if (error) {
      const code = (error as { code?: string }).code || "";
      const msg = error.message || "";
      if (code === "23503" || /bookings_user_id_fkey|foreign key/i.test(msg)) {
        const { error: repairErr } = await supabase.rpc("ensure_user_setup");
        if (!repairErr) {
          const retry = await supabase
            .from("bookings")
            .insert([payload] as never)
            .select("id")
            .single();
          error = retry.error;
          inserted = retry.data;
        }
      }
    }
    setBusy(false);
    if (error) {
      const msg = error.message || "";
      const code = (error as { code?: string }).code || "";
      const status = (error as { status?: number }).status;

      if (status === 401 || code === "PGRST301" || /jwt|jws|expired|not authenticated|invalid token|auth session/i.test(msg)) {
        showBlock({
          category: "session",
          title: "Your session has expired",
          message: "We couldn't verify you're still signed in. Sign in again to confirm this booking — your form details are preserved.",
          suggestion: "Sign in to resume — we'll bring you back here.",
          rule: "Authenticated session check",
          mismatches: [
            { kind: "Session", rule: "Active Supabase session required", expected: "valid signed-in session", actual: "expired or missing" },
          ],
          primaryAction: { label: "Sign in again", kind: "signin" },
        });
        return;
      }

      if (code === "23503" || /bookings_user_id_fkey|foreign key|profiles|members|app_roles/i.test(msg)) {
        showBlock({
          category: "permission",
          title: "Insufficient permissions for this booking",
          message: "You don't have the required permissions to proceed with this booking. Please upgrade your package or contact the administrator for access.",
          suggestion: "Upgrade your membership package or reach out to an admin to unlock booking access.",
          rule: "Membership package must include booking permission",
          mismatches: [
            { kind: "Permissions", rule: "Booking access required", expected: "active membership with booking permission", actual: "insufficient package permissions" },
          ],
          primaryAction: { label: "View memberships", kind: "membership" },
        });
        return;
      }

      if (/role|permit|permission|not allowed|denied|cap|capacity|conflict|overlap|blocked|privacy|advance|window/i.test(msg)) {
        const base = buildBlockReason({ roles, spaceName: space.name, spaceId, privacy });
        showBlock({
          ...base,
          message: `${base.message} Server said: "${msg}"`,
        });
        return;
      }

      toast.error("Couldn't confirm booking", { description: msg });
      return;
    }

    // Booking created as pending — open Stripe Checkout to collect payment
    if (!inserted?.id) {
      toast.error("Booking created but missing id");
      return;
    }
    if (isAdmin) {
      toast.success("Booking confirmed (admin — no payment required)");
      nav({ to: "/dashboard" });
      return;
    }
    if (!withinAllowed) {
      // Inside 48h window — pending admin approval. Payment (if any) is collected
      // after the admin approves the request.
      toast.success("Booking submitted for admin approval", {
        description:
          "You'll be notified once an admin approves it. If a payment or overage charge applies, you'll receive a request to complete payment then.",
      });
      nav({ to: "/dashboard" });
      return;
    }
    // Outside 48h window — auto-saved to calendar. Collect payment if any is owed.
    if ((payload.total_amount ?? 0) <= 0) {
      toast.success("Booking confirmed", { description: "Saved directly to the calendar." });
      nav({ to: "/dashboard" });
      return;
    }
    setPendingBookingId(inserted.id);
    setCheckoutOpen(true);
    } catch (err) {
      console.error("[booking] submit failed", err);
      toast.error("Couldn't confirm booking", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden" style={{ background: "var(--gradient-hero)" }}>
      <main className="container-editorial px-4 sm:px-6 py-8 md:py-16 animate-fade-in max-w-full">
        <div className="mb-6">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <span aria-hidden>←</span> Back to Dashboard
          </Link>
        </div>
        <form onSubmit={submit}>
        <div className="grid lg:grid-cols-[minmax(0,1fr)_400px] gap-8 lg:gap-12 min-w-0">
          {/* LEFT — Form fields */}
          <div className="space-y-8 min-w-0">
            <header className="space-y-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-background/80 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground backdrop-blur">
                <span className="h-1.5 w-1.5 rounded-full bg-foreground" />
                Private booking
              </span>
              <h1 className="text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-foreground break-words">
                Reserve a space
              </h1>
              <p className="text-sm text-muted-foreground max-w-md break-words">
                Pick a space and time. All bookings are private reservations — collaborative/shared access is a separate member benefit.
              </p>
            </header>

            {/* Role hints */}
            <div className="space-y-2">
              {isPianist && (
                <RoleHint tone="rose" title="Pianist access">
                  You can book Office B and Studio B only. Studio B pricing/use rules apply.
                </RoleHint>
              )}
              {roles.includes("philanthropic") && !isAdmin && (
                <RoleHint tone="sky" title="Philanthropic access">
                  Private bookings allowed. Collaborative space cannot be used for content creation.
                </RoleHint>
              )}
              {isNonMember && (
                <RoleHint tone="amber" title="Non-Member booking">
                  You are booking as a Non-Member. Standard rates will apply. Collaborative/shared spaces and member-only features are restricted —{" "}
                  <Link to="/dashboard" search={{ tab: "upgrade" }} className="underline font-semibold hover:text-amber-900">
                    upgrade your membership
                  </Link>{" "}
                  to unlock them.
                </RoleHint>
              )}
            </div>

            {blockReason && (() => {
              const cat = blockReason.category;
              const tone =
                cat === "session"
                  ? { border: "border-amber-500/40", bg: "bg-amber-500/[0.06]", inner: "border-amber-500/30 bg-amber-500/5", text: "text-amber-900 dark:text-amber-200" }
                  : cat === "setup"
                  ? { border: "border-sky-500/40", bg: "bg-sky-500/[0.06]", inner: "border-sky-500/30 bg-sky-500/5", text: "text-sky-900 dark:text-sky-200" }
                  : { border: "border-destructive/40", bg: "bg-destructive/[0.04]", inner: "border-destructive/30 bg-destructive/5", text: "text-destructive" };
              const Icon = cat === "session" ? Clock : cat === "setup" ? UserCog : cat === "permission" ? Ban : ShieldAlert;
              const handlePrimary = () => {
                const a = blockReason.primaryAction;
                if (!a) return;
                if (a.kind === "signin") {
                  void supabase.auth.signOut().finally(() => nav({ to: "/auth", search: { mode: "signin" } }));
                } else if (a.kind === "retry-setup") {
                  void (async () => {
                    setBusy(true);
                    const { error: rErr } = await supabase.rpc("ensure_user_setup");
                    setBusy(false);
                    if (rErr) {
                      toast.error("Repair failed", { description: rErr.message });
                    } else {
                      toast.success("Account repaired — try booking again");
                      setBlockReason(null);
                    }
                  })();
                } else if (a.kind === "switch-space" && allowedSpaces[0]) {
                  setSpaceId(allowedSpaces[0].id);
                  setBlockReason(null);
                } else if (a.kind === "membership") {
                  nav({ to: "/membership" });
                } else if (a.kind === "upgrade-tab") {
                  nav({ to: "/dashboard", search: { tab: "upgrade" } });
                }
              };
              return (
                <Alert
                  id="booking-block-alert"
                  className={`${tone.border} ${tone.bg} ${tone.text} shadow-sm animate-fade-in`}
                >
                  <Icon className="h-4 w-4" />
                  <AlertTitle>{blockReason.title}</AlertTitle>
                  <AlertDescription className="space-y-3">
                    <p>{blockReason.message}</p>
                    <div className={`rounded-lg border ${tone.inner} p-3 text-xs`}>
                      <div className="mb-2 font-medium uppercase tracking-wide opacity-80">
                        {cat === "session" ? "Auth check" : cat === "setup" ? "Setup check" : "Rule blocked"}: {blockReason.rule}
                      </div>
                      <ul className="space-y-1.5">
                        {blockReason.mismatches.map((m, i) => (
                          <li key={i} className="grid grid-cols-[auto_1fr] gap-x-2">
                            <span className="font-semibold">{m.kind}:</span>
                            <span>
                              {m.rule}
                              <br />
                              <span className="opacity-80">
                                Expected <code className="font-mono">{m.expected}</code> · got{" "}
                                <code className="font-mono">{m.actual}</code>
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {blockReason.suggestion && (
                      <p className="text-xs opacity-80">{blockReason.suggestion}</p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => setBlockReason(null)}>
                        Dismiss
                      </Button>
                      {blockReason.primaryAction && (
                        <Button type="button" size="sm" onClick={handlePrimary} disabled={busy}>
                          {blockReason.primaryAction.label}
                        </Button>
                      )}
                      {cat === "permission" && allowedSpaces[0] && allowedSpaces[0].id !== spaceId && blockReason.primaryAction?.kind !== "switch-space" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => { setSpaceId(allowedSpaces[0].id); setBlockReason(null); }}
                        >
                          Switch to {allowedSpaces[0].name}
                        </Button>
                      )}
                      {cat === "permission" && (
                        <Link to="/membership">
                          <Button type="button" size="sm" variant="ghost">View memberships</Button>
                        </Link>
                      )}
                    </div>
                  </AlertDescription>
                </Alert>
              );
            })()}

            {/* Form card */}
            <div className="rounded-2xl border border-border/60 bg-card/80 backdrop-blur shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.08)] p-4 sm:p-6 md:p-8 space-y-6 min-w-0 max-w-full">
              <Field label="Title">
                <Input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Photoshoot, podcast, class…"
                  className="h-11 rounded-lg transition-all focus-visible:ring-2 focus-visible:ring-foreground/10"
                />
              </Field>

              <Field
                label={
                  <span className="flex items-center gap-1.5">
                    Reservation
                    {!isAdmin && (isPianist || roles.includes("non_member") || roles.includes("philanthropic")) && (
                      <Lock className="h-3 w-3 text-muted-foreground" />
                    )}
                  </span>
                }
                hint={(() => {
                  const opt = reserveOptions.find((o) => o.key === reserveKey);
                  if (!opt) return undefined;
                  if (opt.blocks.length > 1) {
                    return `Reserves ${opt.blocks.map((id) => spaceNameById[id] ?? id).join(" + ")} for your time window.`;
                  }
                  return undefined;
                })()}
              >
                <Select
                  value={reserveKey}
                  onValueChange={(v) => {
                    const opt = reserveOptions.find((o) => o.key === v);
                    if (!opt) return;
                    setSpaceId(opt.spaceId);
                    setBookingTypeId(opt.bookingTypeId);
                    setBlockReason(null);
                  }}
                >
                  <SelectTrigger
                    className={`h-11 rounded-lg transition-all ${highlightSpace ? "ring-2 ring-destructive ring-offset-2 animate-pulse" : ""}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {reserveOptions.map((o) => (
                      <SelectItem key={o.key} value={o.key}>
                        <span className="flex flex-col text-left">
                          <span className="font-medium">{o.label}</span>
                          <span className="text-[11px] text-muted-foreground">{o.description}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>


              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Date">
                  <Input
                    type="date"
                    value={date}
                    min={todayStr}
                    onChange={(e) => setDate(e.target.value)}
                    className="h-11 rounded-lg"
                  />
                  {isPastDate && (
                    <p className="mt-1.5 text-xs text-destructive">
                      You cannot book a date in the past. Please pick today or a future date.
                    </p>
                  )}
                </Field>
                <Field label="Start">
                  <Select value={start} onValueChange={setStart}>
                    <SelectTrigger className="h-11 rounded-lg"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 48 }).map((_, i) => {
                        const hh = Math.floor(i / 2);
                        const mm = i % 2 === 0 ? "00" : "30";
                        const v = `${String(hh).padStart(2, "0")}:${mm}`;
                        const period = hh >= 12 ? "PM" : "AM";
                        const h12 = hh % 12 === 0 ? 12 : hh % 12;
                        const label = `${h12}:${mm} ${period}`;
                        const info = startSlotInfo.get(v);
                        const isPast = !!info?.past;
                        const isBooked = !!info?.booked;
                        const isDisabled = isBooked || isPast;
                        const wontFit = !isDisabled && !!info && hours > info.maxHours + 1e-9;
                        const fmtMax = (h: number) =>
                          h <= 0 ? "0h" : h < 1 ? `${Math.round(h * 60)}m` : `${h % 1 === 0 ? h : h.toFixed(1)}h`;
                        return (
                          <SelectItem key={i} value={v} disabled={isDisabled}>
                            <span className="flex w-full items-center justify-between gap-4">
                              <span className={isDisabled ? "line-through" : ""}>{label}</span>
                              {isPast ? (
                                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Past</span>
                              ) : isBooked ? (
                                <span className="text-[10px] uppercase tracking-wide text-destructive">Booked</span>
                              ) : wontFit ? (
                                <span className="text-[10px] uppercase tracking-wide text-amber-600 dark:text-amber-400">
                                  Max {fmtMax(info!.maxHours)}
                                </span>
                              ) : null}
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Duration">
                  <Select value={String(hours)} onValueChange={(v) => setHours(Number(v))}>
                    <SelectTrigger className="h-11 rounded-lg"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 16 }, (_, i) => 0.5 + i * 0.5).map((h) => (
                        <SelectItem key={h} value={String(h)}>
                          {h === 0.5 ? "30 minutes" : h === 1 ? "1 hour" : `${h} hours`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {durationConflicts && (
                    <p className="mt-1.5 text-xs text-destructive">
                      {startReason === "past"
                        ? "This start time is already in the past. Please pick a later time."
                        : startReason === "booked"
                          ? "This start time is inside one of your existing bookings. Please choose another time."
                          : "This duration exceeds the free window before the next reservation. Please shorten it or pick another start time."}
                    </p>
                  )}
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Attendees">
                  <Input
                    type="number"
                    min={1}
                    value={attendees}
                    onChange={(e) => setAttendees(Number(e.target.value))}
                    className="h-11 rounded-lg"
                  />
                </Field>
              </div>

              {selectedBookingType && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                  <span className="font-semibold">{selectedBookingType.name}</span> reserves{" "}
                  {selectedBookingType.blocks.map((id) => spaceNameById[id] ?? id).join(" + ")}
                  {" "}for your time window.
                </div>
              )}
            </div>

            {/* Per-space availability overview — only user-facing spaces */}
            <SpacesAvailabilityOverview
              spaces={spaces.filter((s) => s.is_bookable !== false)}
              date={date}
              selectedSpaceId={spaceId}
              onSelectSpace={(id) => {
                const opt = reserveOptions.find((o) => o.bookingTypeId === "" && o.spaceId === id);
                if (opt) {
                  setSpaceId(opt.spaceId);
                  setBookingTypeId(opt.bookingTypeId);
                } else {
                  setSpaceId(id);
                }
                setBlockReason(null);
              }}
              allowedSpaceIds={new Set(reserveOptions.map((o) => o.spaceId))}
              impactedSpaceIds={affectedSpaceIds}
              impactLabel={selectedBookingType?.name ?? (space?.name ?? undefined)}
              selectionStart={start}
              selectionHours={hours}
              businessId={tenantId}
            />

            {/* Detailed availability calendar lives on the Dashboard now —
                Reserve page only handles time selection + slot validation. */}

          </div>

          {/* RIGHT — Estimate */}
          <aside className="lg:sticky lg:top-24 h-fit space-y-4">
            {/* Booked vs available — confirmation summary */}
            {selectionCheck && (
              <Card
                className={`rounded-2xl border bg-card/90 backdrop-blur overflow-hidden ${
                  selectionCheck.ok
                    ? "border-emerald-500/30"
                    : "border-destructive/40"
                }`}
              >
                <CardHeader className="pb-3 border-b border-border/60 bg-muted/30">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      Slot check
                    </CardTitle>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ${
                        selectionCheck.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          selectionCheck.ok ? "bg-emerald-500" : "bg-destructive"
                        }`}
                      />
                      {selectionCheck.ok ? "Available" : "Conflict"}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="p-5 space-y-3 text-sm">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                      Your window
                    </span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {selectionCheck.windowLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                      Spaces checked
                    </span>
                    <span className="text-xs font-medium text-foreground text-right">
                      {selectionCheck.affectedSpaces.join(" + ")}
                    </span>
                  </div>

                  {selectionCheck.ok ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 space-y-1.5">
                      <div className="font-semibold">
                        ✓ This time is free in {space?.name ?? "the selected space"}.
                      </div>
                      <ul className="space-y-1 text-[11px] text-emerald-800/90 dark:text-emerald-200/90">
                        <li>
                          · No overlap with any of the {selectionCheck.sameDayCount} confirmed booking
                          {selectionCheck.sameDayCount === 1 ? "" : "s"} on this day.
                        </li>
                        {selectionCheck.before && (
                          <li>
                            · Previous booking ends at{" "}
                            <span className="tabular-nums font-medium">
                              {selectionCheck.before.label.split(" – ")[1]}
                            </span>{" "}
                            ({selectionCheck.before.gapMin} min before you start).
                          </li>
                        )}
                        {selectionCheck.after && (
                          <li>
                            · Next booking starts at{" "}
                            <span className="tabular-nums font-medium">
                              {selectionCheck.after.label.split(" – ")[0]}
                            </span>{" "}
                            ({selectionCheck.after.gapMin} min after you end).
                          </li>
                        )}
                        {!selectionCheck.before && !selectionCheck.after && selectionCheck.sameDayCount === 0 && (
                          <li>· You're the first booking of the day.</li>
                        )}
                      </ul>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive space-y-1.5">
                      <div className="font-semibold">
                        ✕ Overlaps an existing reservation.
                      </div>
                      <ul className="space-y-1 text-[11px]">
                        {selectionCheck.conflicts.map((c, i) => (
                          <li key={i} className="tabular-nums">· {c.space}: {c.label}</li>
                        ))}
                      </ul>
                      <div className="text-[11px] text-destructive/90 pt-1">
                        Pick a different start time or shorten your duration.
                      </div>
                    </div>
                  )}

                  {spaceId === "studio-b" && privacy === "full" && (
                    <p className="text-[11px] text-muted-foreground">
                      Note: Studio B in full privacy will also block Office A & Office B during this window.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Hour-cap tracker (Entrepreneur, member, pianist plans) */}
            {memberHours && memberHours.cap != null && memberHours.cap > 0 && (() => {
              const used = memberHours.used;
              const cap = memberHours.cap!;
              const remaining = Math.max(0, cap - used);
              const afterRemaining = Math.max(0, remaining - hours);
              const pct = Math.min(100, (used / cap) * 100);
              const overflow = hours > remaining;
              return (
                <Card className="rounded-2xl border-border/60 bg-card/90 backdrop-blur overflow-hidden">
                  <CardHeader className="pb-3 border-b border-border/60 bg-muted/30">
                    <CardTitle className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground flex items-center gap-2">
                      <Clock className="h-4 w-4" /> Monthly hours
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-5 space-y-3 text-sm">
                    <div className="flex items-baseline justify-between">
                      <span className="tabular-nums font-semibold text-foreground">
                        {used}h used
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        of {cap}h · {remaining}h remaining
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={`h-full ${pct >= 90 ? "bg-destructive" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className={`rounded-lg border px-3 py-2 text-xs ${overflow ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border/60 bg-muted/30 text-foreground"}`}>
                      This booking will use <span className="font-semibold tabular-nums">{hours}h</span>
                      {overflow ? (
                        <> — exceeds your remaining <span className="font-semibold tabular-nums">{remaining}h</span> (overage may apply).</>
                      ) : (
                        <> · After: <span className="font-semibold tabular-nums">{afterRemaining}h</span> remaining.</>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })()}

            {/* Membership eligibility & access rules for current selection */}
            <MembershipEligibility
              roles={roles}
              spaceName={space?.name ?? "—"}
              spaceAllowsCollaborative={!!space?.allows_collaborative}
              privacy={privacy}
            />

            <Card className="rounded-2xl border-border/60 bg-card/90 backdrop-blur shadow-[0_1px_2px_rgba(0,0,0,0.04),0_20px_40px_-20px_rgba(0,0,0,0.15)] overflow-hidden">
              <CardHeader className="pb-3 border-b border-border/60 bg-muted/30">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Estimate
                  </CardTitle>
                  {space && (
                    <span className="text-xs text-muted-foreground">{space.name}</span>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-6 space-y-3 text-sm">
                {breakdown ? (
                  <>
                    <Row label={`Hourly rate · ${hours}h`} value={breakdown.hourly} />
                    {breakdown.privacy > 0 && <Row label="Private booking" value={breakdown.privacy} />}
                    <Row label="Cleaning fee" value={breakdown.cleaning} />
                    <div className="border-t border-border/60 mt-4 pt-4 flex items-baseline justify-between">
                      <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                        Total
                      </span>
                      <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
                        ${breakdown.total.toFixed(2)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-3 text-[11px] text-muted-foreground">
                      <div className="rounded-md bg-muted/40 px-2.5 py-2">
                        <div className="font-medium text-foreground tabular-nums">{attendees}</div>
                        <div>attendee{attendees === 1 ? "" : "s"}</div>
                      </div>
                      <div className="rounded-md bg-muted/40 px-2.5 py-2">
                        <div className="font-medium text-foreground tabular-nums">{hours}h</div>
                        <div>duration</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-border/60">
                      <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                        Payment status
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                        Pending
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground">Loading…</p>
                )}
              </CardContent>
            </Card>
            <p className="mt-4 text-[11px] text-muted-foreground text-center">
              Final pricing confirmed at booking. No charges until you confirm.
            </p>
          </aside>
        </div>

        {/* Confirm — placed at the very bottom, after slot check, hours, access rules, estimate & payment status */}
        <div className="mt-8 max-w-3xl mx-auto space-y-3">
          {hasOverlap && (
            <div
              id="overlap-block-alert"
              role="alert"
              className="rounded-xl border-2 border-destructive bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive flex items-start gap-2"
            >
              <span aria-hidden>⚠</span>
              <span>
                {startReason === "past"
                  ? "The selected start time is already in the past. Please pick a later time."
                  : startReason === "duration"
                    ? "The selected duration extends past the next reservation. Please shorten it or pick another start time."
                    : "The selected time slot overlaps with an existing booking in your business. Please choose another time."}
              </span>
            </div>
          )}
          <Button
            type="submit"
            size="lg"
            disabled={busy || hasOverlap}
            className="w-full h-12 rounded-xl text-base font-semibold bg-foreground text-background hover:bg-foreground/90 transition-all hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:shadow-none"
          >
            {busy ? "Booking…" : "Confirm booking"}
          </Button>
          {isNonMember ? (
            <div className="flex flex-col items-center gap-2">
              <p className="text-xs text-amber-700 dark:text-amber-300 text-center max-w-md">
                {NON_MEMBER_MESSAGE}
              </p>
              <Link to="/dashboard" search={{ tab: "upgrade" }}>
                <Button type="button" variant="outline" size="sm" className="rounded-lg">
                  <Zap className="h-4 w-4 mr-1.5" /> Upgrade membership (optional)
                </Button>
              </Link>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground text-center">
            Studio B in full privacy mode automatically blocks Office A and Office B during that window.
          </p>
        </div>

        </form>
      </main>
      <Dialog
        open={checkoutOpen}
        onOpenChange={(open) => {
          setCheckoutOpen(open);
          if (!open) {
            setPendingBookingId(null);
            nav({ to: "/dashboard" });
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Complete payment</DialogTitle>
            <DialogDescription>
              Your booking is held as pending until payment is confirmed.
            </DialogDescription>
          </DialogHeader>
          {pendingBookingId && (
            <BookingCheckout
              bookingId={pendingBookingId}
              userId={user?.id ?? ""}
              email={user?.email}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BookingCheckout({
  bookingId,
  userId,
  email,
}: {
  bookingId: string;
  userId: string;
  email?: string;
}) {
  const nav = useNavigate();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const fetchClientSecret = async () => {
    const { data, error } = await supabase
      .from("bookings")
      .select("total_amount, title")
      .eq("id", bookingId)
      .maybeSingle();
    if (error || !data) throw new Error(error?.message || "Booking not found");
    const amountInCents = Math.round(Number(data.total_amount) * 100);
    const result = await createBookingCheckout({
      data: {
        bookingId,
        amountInCents,
        description: (data.title as string) || "Space booking",
        customerEmail: email,
        userId,
        returnUrl: `${window.location.origin}/dashboard?booking_payment=success&session_id={CHECKOUT_SESSION_ID}`,
        environment: getStripeEnvironment(),
      },
    });
    setSessionId(result.sessionId);
    sessionStorage.setItem("bookingCheckoutSessionId", result.sessionId);
    return result.clientSecret;
  };
  return (
    <div id="booking-checkout">
      <EmbeddedCheckoutProvider
        stripe={getStripe()}
        options={{
          fetchClientSecret,
          onComplete: () => {
            const targetSessionId = sessionStorage.getItem("bookingCheckoutSessionId") ?? sessionId ?? "";
            // Use TanStack client-side navigation instead of window.location.href
            // so we don't trigger a full page reload that re-initializes the
            // auth provider and (under a project-ref mismatch race) signs the
            // user out before the dashboard mounts.
            nav({
              to: "/dashboard",
              search: { tab: "payments", booking_payment: "success", session_id: targetSessionId } as never,
            });
          },
        }}
      >
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    </div>
  );
}


function Field({
  label,
  hint,
  children,
}: {
  label: React.ReactNode;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function RoleHint({
  tone,
  title,
  children,
}: {
  tone: "rose" | "sky" | "amber";
  title: string;
  children: React.ReactNode;
}) {
  const styles = {
    rose: "border-rose-200/70 bg-rose-50/60 text-rose-800",
    sky: "border-sky-200/70 bg-sky-50/60 text-sky-800",
    amber: "border-amber-200/70 bg-amber-50/60 text-amber-800",
  }[tone];
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm ${styles}`}>
      <strong className="font-semibold">{title}:</strong> {children}
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="tabular-nums text-foreground transition-all">${value.toFixed(2)}</span>
    </div>
  );
}
