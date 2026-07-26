// Hierarchy-aware availability engine.
// Pure functions: no Supabase, no React. Feed it spaces + bookings.

export interface SpaceNode {
  id: string;
  name: string;
  parent_space_id?: string | null;
  is_container?: boolean | null;
}

export interface BookingSlot {
  id: string;
  space_id: string;
  start_time: string; // ISO
  end_time: string;
  status: string;
  title?: string | null;
  user_id?: string | null;
}

export interface Block {
  start: Date;
  end: Date;
  reason: "direct" | "parent" | "child";
  sourceBookingId: string;
  sourceSpaceId: string;
  sourceSpaceName: string;
  title?: string | null;
}

const ACTIVE_STATUSES = new Set(["confirmed", "awaiting_payment", "awaiting_approval", "pending"]);

export function getAncestors(spaceId: string, spaces: SpaceNode[]): string[] {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const acc: string[] = [];
  let cur = byId.get(spaceId)?.parent_space_id ?? null;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    acc.push(cur);
    cur = byId.get(cur)?.parent_space_id ?? null;
  }
  return acc;
}

export function getDescendants(spaceId: string, spaces: SpaceNode[]): string[] {
  const children = spaces.filter((s) => s.parent_space_id === spaceId);
  return children.flatMap((c) => [c.id, ...getDescendants(c.id, spaces)]);
}

export function getRelatedSpaceIds(spaceId: string, spaces: SpaceNode[]) {
  return {
    self: spaceId,
    ancestors: getAncestors(spaceId, spaces),
    descendants: getDescendants(spaceId, spaces),
  };
}

/** Returns every blocking interval for `spaceId`, including those caused by
 * bookings on ancestor or descendant spaces. */
export function computeBlocks(
  spaceId: string,
  bookings: BookingSlot[],
  spaces: SpaceNode[],
): Block[] {
  const { ancestors, descendants } = getRelatedSpaceIds(spaceId, spaces);
  const ancestorSet = new Set(ancestors);
  const descendantSet = new Set(descendants);
  const spaceById = new Map(spaces.map((s) => [s.id, s]));

  const blocks: Block[] = [];
  for (const b of bookings) {
    if (!ACTIVE_STATUSES.has(b.status)) continue;
    let reason: Block["reason"] | null = null;
    if (b.space_id === spaceId) reason = "direct";
    else if (ancestorSet.has(b.space_id)) reason = "parent";
    else if (descendantSet.has(b.space_id)) reason = "child";
    if (!reason) continue;
    blocks.push({
      start: new Date(b.start_time),
      end: new Date(b.end_time),
      reason,
      sourceBookingId: b.id,
      sourceSpaceId: b.space_id,
      sourceSpaceName: spaceById.get(b.space_id)?.name ?? b.space_id,
      title: b.title ?? null,
    });
  }
  return blocks.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export interface SlotCheck {
  available: boolean;
  conflicts: Block[];
}

export function isSlotAvailable(
  spaceId: string,
  start: Date,
  end: Date,
  bookings: BookingSlot[],
  spaces: SpaceNode[],
): SlotCheck {
  const blocks = computeBlocks(spaceId, bookings, spaces);
  const conflicts = blocks.filter((b) => b.start < end && b.end > start);
  return { available: conflicts.length === 0, conflicts };
}

export function describeBlock(b: Block): string {
  if (b.reason === "direct") return `Booked: ${b.title ?? "Reservation"}`;
  if (b.reason === "parent") return `Blocked by ${b.sourceSpaceName} (parent reservation)`;
  return `Blocked by ${b.sourceSpaceName} (child reservation)`;
}

// ===========================================================================
// Staff availability (Phase 5 Part 5)
// A staff member is "busy" for any window covered by a scheduled shift or an
// event they're assigned to (host or support). The booking form and the
// staff roster both consume this engine so admins can't double-book staff.
// ===========================================================================

export interface StaffShift {
  id: string;
  user_id: string;
  space_id: string | null;
  start_time: string;
  end_time: string;
  status: string; // 'scheduled' | 'cancelled' | ...
  role?: string | null;
  notes?: string | null;
}

export interface StaffEventAssignment {
  id: string;
  event_id: string;
  user_id: string;
  role: string; // 'host' | 'support' | ...
  event_title: string;
  event_status: string; // 'published' | 'cancelled' | ...
  start_time: string;
  end_time: string;
  space_id?: string | null;
}

export interface StaffBusyWindow {
  start: Date;
  end: Date;
  source: "shift" | "event";
  sourceId: string;
  label: string;
  spaceId: string | null;
}

export function computeStaffBusy(
  userId: string,
  shifts: StaffShift[],
  assignments: StaffEventAssignment[],
): StaffBusyWindow[] {
  const out: StaffBusyWindow[] = [];

  for (const s of shifts) {
    if (s.user_id !== userId) continue;
    if (s.status === "cancelled") continue;
    out.push({
      start: new Date(s.start_time),
      end: new Date(s.end_time),
      source: "shift",
      sourceId: s.id,
      label: s.role ? `Shift (${s.role})` : "Shift",
      spaceId: s.space_id ?? null,
    });
  }

  for (const a of assignments) {
    if (a.user_id !== userId) continue;
    if (a.event_status === "cancelled") continue;
    out.push({
      start: new Date(a.start_time),
      end: new Date(a.end_time),
      source: "event",
      sourceId: a.event_id,
      label: `${a.role === "host" ? "Hosting" : "Assigned"}: ${a.event_title}`,
      spaceId: a.space_id ?? null,
    });
  }

  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export interface StaffSlotCheck {
  available: boolean;
  conflicts: StaffBusyWindow[];
}

export function isStaffAvailable(
  userId: string,
  start: Date,
  end: Date,
  shifts: StaffShift[],
  assignments: StaffEventAssignment[],
  opts: { excludeEventId?: string } = {},
): StaffSlotCheck {
  const busy = computeStaffBusy(userId, shifts, assignments);
  const conflicts = busy.filter((b) => {
    if (opts.excludeEventId && b.source === "event" && b.sourceId === opts.excludeEventId) return false;
    return b.start < end && b.end > start;
  });
  return { available: conflicts.length === 0, conflicts };
}

// ===========================================================================
// Member-tier pricing resolver (mirrors public.effective_event_price)
// Pure function so UI can render the right price instantly without a round-trip.
// ===========================================================================

export type MemberLikeRole =
  | "admin" | "member" | "entrepreneur" | "philanthropic" | "pianist";

export interface PricingEvent {
  ticket_price?: number | null;
  member_price?: number | null;
  nonmember_price?: number | null;
  participation?: "everyone" | "members_only" | "non_members_only";
}

export interface EventPriceView {
  /** Price the viewing user would actually pay. `null` means free or unset. */
  effective: number | null;
  /** True when this user has member-tier pricing. */
  isMember: boolean;
  /** True when this user is locked out entirely (members-only event + non-member). */
  restricted: boolean;
  /** The "other" price to show as a teaser ("Members pay $X"). */
  teaser: { label: string; amount: number } | null;
}

export function resolveEventPrice(
  event: PricingEvent,
  viewerRoles: string[] | null | undefined,
): EventPriceView {
  const roles = new Set(viewerRoles ?? []);
  const memberRoles: MemberLikeRole[] = [
    "admin", "member", "entrepreneur", "philanthropic", "pianist",
  ];
  const isMember = memberRoles.some((r) => roles.has(r));

  if (event.participation === "members_only" && !isMember) {
    return {
      effective: null,
      isMember: false,
      restricted: true,
      teaser:
        event.member_price != null
          ? { label: "Members pay", amount: event.member_price }
          : null,
    };
  }

  if (isMember && event.member_price != null) {
    return {
      effective: event.member_price,
      isMember: true,
      restricted: false,
      teaser:
        event.nonmember_price != null && event.nonmember_price !== event.member_price
          ? { label: "Public price", amount: event.nonmember_price }
          : null,
    };
  }

  if (!isMember && event.nonmember_price != null) {
    return {
      effective: event.nonmember_price,
      isMember: false,
      restricted: false,
      teaser:
        event.member_price != null && event.member_price !== event.nonmember_price
          ? { label: "Members pay", amount: event.member_price }
          : null,
    };
  }

  return {
    effective: event.ticket_price ?? null,
    isMember,
    restricted: false,
    teaser: null,
  };
}

