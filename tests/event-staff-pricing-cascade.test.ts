// Phase 5 Part 5 verification — end-to-end behavioral test that mirrors the
// Lovable task: create a paid, member-only event in Studio A, assign Staff1
// as the host, then assert:
//   1. The space calendar blocks the slot (via hierarchical cascade).
//   2. Staff1's availability marks them as busy.
//   3. Non-members see the restricted screen; members see the discounted price.

import { describe, it, expect } from "vitest";
import {
  isSlotAvailable,
  isStaffAvailable,
  computeBlocks,
  computeStaffBusy,
  resolveEventPrice,
  type SpaceNode,
  type BookingSlot,
  type StaffShift,
  type StaffEventAssignment,
  type PricingEvent,
} from "@/lib/availability";

const STUDIO_A = "studio-a";
const STUDIO_B = "studio-b";
const FULL_SUITE = "full-suite";

const spaces: SpaceNode[] = [
  { id: FULL_SUITE, name: "Full Suite", parent_space_id: null, is_container: true },
  { id: STUDIO_A, name: "Studio A", parent_space_id: FULL_SUITE, is_container: false },
  { id: STUDIO_B, name: "Studio B", parent_space_id: FULL_SUITE, is_container: false },
];

const EVENT_ID = "evt-1";
const EVENT_BOOKING_ID = "bk-evt-1"; // cascade-synced row created by sync_event_to_booking
const STAFF1 = "staff-1-uuid";
const STAFF2 = "staff-2-uuid";

const EVENT_START = new Date("2026-08-15T19:00:00.000Z");
const EVENT_END = new Date("2026-08-15T21:00:00.000Z");

// What the DB trigger creates when the event is inserted:
const eventBooking: BookingSlot = {
  id: EVENT_BOOKING_ID,
  space_id: STUDIO_A,
  start_time: EVENT_START.toISOString(),
  end_time: EVENT_END.toISOString(),
  status: "confirmed",
  title: "Event: Members Jam Night",
  user_id: STAFF1,
};

const hostAssignment: StaffEventAssignment = {
  id: "sea-1",
  event_id: EVENT_ID,
  user_id: STAFF1,
  role: "host",
  event_title: "Members Jam Night",
  event_status: "published",
  start_time: EVENT_START.toISOString(),
  end_time: EVENT_END.toISOString(),
  space_id: STUDIO_A,
};

const memberOnlyEvent: PricingEvent = {
  ticket_price: 25,
  member_price: 10,
  nonmember_price: 25,
  participation: "members_only",
};

describe("Phase 5 Part 5 — event/staff/pricing cascade", () => {
  describe("(1) Space calendar blocks the slot", () => {
    it("Studio A is unavailable during the event window", () => {
      const r = isSlotAvailable(STUDIO_A, EVENT_START, EVENT_END, [eventBooking], spaces);
      expect(r.available).toBe(false);
      expect(r.conflicts[0].reason).toBe("direct");
    });

    it("Parent (Full Suite) is also blocked by the child's event booking", () => {
      const r = isSlotAvailable(FULL_SUITE, EVENT_START, EVENT_END, [eventBooking], spaces);
      expect(r.available).toBe(false);
      expect(r.conflicts[0].reason).toBe("child");
      expect(r.conflicts[0].sourceSpaceId).toBe(STUDIO_A);
    });

    it("Sibling (Studio B) stays available — siblings do not cascade", () => {
      const r = isSlotAvailable(STUDIO_B, EVENT_START, EVENT_END, [eventBooking], spaces);
      expect(r.available).toBe(true);
    });

    it("The scheduler timeline labels the Studio A block with the event title", () => {
      const blocks = computeBlocks(STUDIO_A, [eventBooking], spaces);
      expect(blocks[0].title).toMatch(/Members Jam Night/);
    });
  });

  describe("(2) Staff availability calendar marks the host busy", () => {
    it("Staff1 is busy for the event window", () => {
      const r = isStaffAvailable(STAFF1, EVENT_START, EVENT_END, [], [hostAssignment]);
      expect(r.available).toBe(false);
      expect(r.conflicts[0].source).toBe("event");
      expect(r.conflicts[0].label).toMatch(/Hosting/);
    });

    it("Staff1 cannot be assigned a private shift that overlaps the event", () => {
      const overlappingShift: StaffShift = {
        id: "sh-overlap",
        user_id: STAFF1,
        space_id: STUDIO_B,
        start_time: new Date("2026-08-15T20:00:00.000Z").toISOString(),
        end_time: new Date("2026-08-15T22:00:00.000Z").toISOString(),
        status: "scheduled",
      };
      // What an admin attempting to add the shift would compute client-side:
      const r = isStaffAvailable(
        STAFF1,
        new Date(overlappingShift.start_time),
        new Date(overlappingShift.end_time),
        [], // existing shifts
        [hostAssignment],
      );
      expect(r.available).toBe(false);
    });

    it("Staff2 is unaffected — only the assigned host is blocked", () => {
      const r = isStaffAvailable(STAFF2, EVENT_START, EVENT_END, [], [hostAssignment]);
      expect(r.available).toBe(true);
    });

    it("Cancelled events drop off the busy list", () => {
      const cancelled = { ...hostAssignment, event_status: "cancelled" };
      const busy = computeStaffBusy(STAFF1, [], [cancelled]);
      expect(busy).toHaveLength(0);
    });
  });

  describe("(3) Pricing visibility by role", () => {
    it("Non-member sees the restricted/members-only screen", () => {
      const view = resolveEventPrice(memberOnlyEvent, ["non_member"]);
      expect(view.restricted).toBe(true);
      expect(view.effective).toBeNull();
      expect(view.teaser).toEqual({ label: "Members pay", amount: 10 });
    });

    it("Active member sees the discounted ticket option", () => {
      const view = resolveEventPrice(memberOnlyEvent, ["member"]);
      expect(view.restricted).toBe(false);
      expect(view.isMember).toBe(true);
      expect(view.effective).toBe(10);
    });

    it("Entrepreneur / Philanthropic / Pianist also get the member price", () => {
      for (const r of ["entrepreneur", "philanthropic", "pianist", "admin"] as const) {
        const view = resolveEventPrice(memberOnlyEvent, [r]);
        expect(view.restricted).toBe(false);
        expect(view.effective).toBe(10);
      }
    });

    it("On a public event, non-members pay the public price and members get the teaser", () => {
      const publicEvent: PricingEvent = {
        ticket_price: 25, member_price: 10, nonmember_price: 25, participation: "everyone",
      };
      expect(resolveEventPrice(publicEvent, ["non_member"])).toMatchObject({
        restricted: false, effective: 25, isMember: false,
        teaser: { label: "Members pay", amount: 10 },
      });
      expect(resolveEventPrice(publicEvent, ["member"])).toMatchObject({
        restricted: false, effective: 10, isMember: true,
        teaser: { label: "Public price", amount: 25 },
      });
    });

    it("Falls back to ticket_price when member/non-member prices are not set", () => {
      const legacy: PricingEvent = { ticket_price: 15, participation: "everyone" };
      expect(resolveEventPrice(legacy, ["non_member"]).effective).toBe(15);
      expect(resolveEventPrice(legacy, ["member"]).effective).toBe(15);
    });
  });
});
