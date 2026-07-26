// End-to-end behavioral test for hierarchical nested-space cascade.
//
// Scenario: a container "Parent Hall" contains two child offices.
// Booking the parent for 10:00–11:00 must cascade and mark BOTH children
// as unavailable for that exact window on the scheduler timeline AND on
// the booking-form availability check.
//
// We exercise the same pure availability engine that both /scheduler
// (src/components/scheduling/UnifiedScheduler.tsx) and the booking form
// rely on, so this serves as the canonical regression test for the
// "child auto-lock when parent is booked" requirement.

import { describe, it, expect } from "vitest";
import {
  computeBlocks,
  describeBlock,
  getDescendants,
  isSlotAvailable,
  type BookingSlot,
  type SpaceNode,
} from "@/lib/availability";

const PARENT_ID = "space-parent-hall";
const CHILD_A_ID = "space-office-a";
const CHILD_B_ID = "space-office-b";

const spaces: SpaceNode[] = [
  { id: PARENT_ID, name: "Parent Hall", parent_space_id: null, is_container: true },
  { id: CHILD_A_ID, name: "Office A", parent_space_id: PARENT_ID, is_container: false },
  { id: CHILD_B_ID, name: "Office B", parent_space_id: PARENT_ID, is_container: false },
];

const SLOT_START = new Date("2026-07-01T10:00:00.000Z");
const SLOT_END = new Date("2026-07-01T11:00:00.000Z");

const parentBooking: BookingSlot = {
  id: "bk-parent-10-11",
  space_id: PARENT_ID,
  start_time: SLOT_START.toISOString(),
  end_time: SLOT_END.toISOString(),
  status: "confirmed",
  title: "All-hands meeting",
  user_id: "user-1",
};

describe("nested space cascade (parent → children)", () => {
  it("registers Office A and Office B as descendants of the container", () => {
    expect(getDescendants(PARENT_ID, spaces).sort()).toEqual(
      [CHILD_A_ID, CHILD_B_ID].sort(),
    );
  });

  it("renders a parent-reason block on each child timeline (scheduler view)", () => {
    for (const childId of [CHILD_A_ID, CHILD_B_ID]) {
      const blocks = computeBlocks(childId, [parentBooking], spaces);
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toMatchObject({
        reason: "parent",
        sourceSpaceId: PARENT_ID,
        sourceSpaceName: "Parent Hall",
        sourceBookingId: parentBooking.id,
      });
      expect(blocks[0].start.toISOString()).toBe(SLOT_START.toISOString());
      expect(blocks[0].end.toISOString()).toBe(SLOT_END.toISOString());
      expect(describeBlock(blocks[0])).toMatch(/Blocked by Parent Hall/i);
    }
  });

  it("marks the exact 10:00–11:00 slot unavailable on both children (booking form check)", () => {
    for (const childId of [CHILD_A_ID, CHILD_B_ID]) {
      const result = isSlotAvailable(
        childId,
        SLOT_START,
        SLOT_END,
        [parentBooking],
        spaces,
      );
      expect(result.available).toBe(false);
      expect(result.conflicts).toHaveLength(1);
      expect(result.conflicts[0].reason).toBe("parent");
    }
  });

  it("also blocks any child slot that merely overlaps the parent window", () => {
    // 10:30–11:30 partially overlaps 10:00–11:00 — must be rejected.
    const overlapStart = new Date("2026-07-01T10:30:00.000Z");
    const overlapEnd = new Date("2026-07-01T11:30:00.000Z");
    const result = isSlotAvailable(
      CHILD_A_ID,
      overlapStart,
      overlapEnd,
      [parentBooking],
      spaces,
    );
    expect(result.available).toBe(false);
    expect(result.conflicts[0].reason).toBe("parent");
  });

  it("leaves non-overlapping child slots available", () => {
    const laterStart = new Date("2026-07-01T11:00:00.000Z");
    const laterEnd = new Date("2026-07-01T12:00:00.000Z");
    const result = isSlotAvailable(
      CHILD_B_ID,
      laterStart,
      laterEnd,
      [parentBooking],
      spaces,
    );
    expect(result.available).toBe(true);
    expect(result.conflicts).toHaveLength(0);
  });

  it("ignores cancelled parent bookings (no phantom cascade)", () => {
    const cancelled: BookingSlot = { ...parentBooking, status: "cancelled" };
    const result = isSlotAvailable(
      CHILD_A_ID,
      SLOT_START,
      SLOT_END,
      [cancelled],
      spaces,
    );
    expect(result.available).toBe(true);
  });

  it("cascades upward too: a child booking blocks the parent container", () => {
    const childBooking: BookingSlot = {
      ...parentBooking,
      id: "bk-child-a",
      space_id: CHILD_A_ID,
      title: "Focus session",
    };
    const parentResult = isSlotAvailable(
      PARENT_ID,
      SLOT_START,
      SLOT_END,
      [childBooking],
      spaces,
    );
    expect(parentResult.available).toBe(false);
    expect(parentResult.conflicts[0].reason).toBe("child");
    expect(parentResult.conflicts[0].sourceSpaceId).toBe(CHILD_A_ID);

    // Sibling stays free — the cascade is parent↔ancestors/descendants, not siblings.
    const siblingResult = isSlotAvailable(
      CHILD_B_ID,
      SLOT_START,
      SLOT_END,
      [childBooking],
      spaces,
    );
    expect(siblingResult.available).toBe(true);
  });
});
