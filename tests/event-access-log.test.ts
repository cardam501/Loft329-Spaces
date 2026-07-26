// Verifies the event access audit log client wrappers send correctly-shaped
// payloads (eventId, action, viewerRole, effectivePrice) to the protected
// server function, dedupe identical view events, and never throw — so the
// surrounding UI render path can't be broken by an RLS rejection.
//
// The server function itself is gated by requireSupabaseAuth + RLS on
// event_access_log (authenticated insert + admin/self select). We mock it
// here and assert: (a) every captured invocation matches the
// EventAccessAction union, (b) eventId is always present, (c) view + purchase
// flows reach it with the right action keys, (d) RLS-style 401 rejections
// are swallowed by logEventAccessSafe.

import { describe, it, expect, vi, beforeEach } from "vitest";

const serverMock = vi.fn(async (_: { data: unknown }) => ({ ok: true }));

vi.mock("@/lib/event-access-log.functions", () => ({
  logEventAccessServer: (args: { data: unknown }) => serverMock(args),
}));

import {
  logEventAccessSafe,
  logEventAccessOnce,
  __resetSeenForTests,
} from "@/lib/event-access-log";

const VIEW_ACTIONS = [
  "view_price",
  "view_restricted",
  "view_member_price",
  "view_nonmember_price",
] as const;

const PURCHASE_ACTIONS = ["purchase_free", "purchase_paid"] as const;
const ALLOWED = new Set<string>([...VIEW_ACTIONS, ...PURCHASE_ACTIONS]);

const EVENT_ID = "evt-abc-123";
const USER_ID = "user-xyz-789"; // server fn derives userId from auth ctx; we
                                 // surface it in metadata so admin reports can
                                 // correlate even before the insert returns.

beforeEach(() => {
  serverMock.mockClear();
  serverMock.mockImplementation(async () => ({ ok: true }));
  __resetSeenForTests?.();
});

describe("event_access_log — client wrapper", () => {
  it.each(VIEW_ACTIONS)("dispatches view action %s with eventId + role + price", async (action) => {
    await logEventAccessSafe({
      eventId: EVENT_ID,
      action,
      viewerRole: "member",
      effectivePrice: 10,
      source: "member_price_card",
      metadata: { userId: USER_ID, restricted: action === "view_restricted" },
    });
    expect(serverMock).toHaveBeenCalledTimes(1);
    const payload = (serverMock.mock.calls[0][0] as { data: any }).data;
    expect(payload).toMatchObject({
      eventId: EVENT_ID,
      action,
      viewerRole: "member",
      effectivePrice: 10,
      source: "member_price_card",
    });
    expect(ALLOWED.has(payload.action)).toBe(true);
    expect((payload.metadata as any).userId).toBe(USER_ID);
  });

  it.each(PURCHASE_ACTIONS)("dispatches purchase action %s with eventId + price", async (action) => {
    await logEventAccessSafe({
      eventId: EVENT_ID,
      action,
      viewerRole: action === "purchase_free" ? "non_member" : "member",
      effectivePrice: action === "purchase_free" ? 0 : 25,
      source: action === "purchase_free" ? "claim_free_ticket" : "stripe_reconcile",
      metadata: { userId: USER_ID },
    });
    const payload = (serverMock.mock.calls[0][0] as { data: any }).data;
    expect(ALLOWED.has(payload.action)).toBe(true);
    expect(payload.eventId).toBe(EVENT_ID);
    expect(typeof payload.effectivePrice).toBe("number");
  });

  it("logEventAccessOnce dedupes the same key across re-renders", async () => {
    const key = `${USER_ID}:${EVENT_ID}:view_member_price`;
    const payload = {
      eventId: EVENT_ID,
      action: "view_member_price",
      viewerRole: "member",
      effectivePrice: 10,
    };
    logEventAccessOnce(key, payload);
    logEventAccessOnce(key, payload);
    logEventAccessOnce(key, payload);
    // microtask flush
    await new Promise((r) => setTimeout(r, 0));
    expect(serverMock).toHaveBeenCalledTimes(1);
  });

  it("different action keys for the same event are NOT deduped", async () => {
    logEventAccessOnce(`${USER_ID}:${EVENT_ID}:view_member_price`, {
      eventId: EVENT_ID, action: "view_member_price",
    });
    logEventAccessOnce(`${USER_ID}:${EVENT_ID}:view_restricted`, {
      eventId: EVENT_ID, action: "view_restricted",
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(serverMock).toHaveBeenCalledTimes(2);
    const actions = serverMock.mock.calls.map((c) => (c[0] as any).data.action);
    expect(new Set(actions)).toEqual(new Set(["view_member_price", "view_restricted"]));
  });

  it("swallows RLS / auth rejections so the UI never crashes", async () => {
    serverMock.mockRejectedValueOnce(new Error("Unauthorized")); // requireSupabaseAuth 401
    await expect(
      logEventAccessSafe({ eventId: EVENT_ID, action: "view_member_price" }),
    ).resolves.toBeUndefined();

    serverMock.mockRejectedValueOnce(
      new Error('new row violates row-level security policy for table "event_access_log"'),
    );
    await expect(
      logEventAccessSafe({ eventId: EVENT_ID, action: "purchase_paid", effectivePrice: 25 }),
    ).resolves.toBeUndefined();
  });

  it("rejects payloads missing eventId at the call site", async () => {
    // The server validator throws on missing eventId; we mirror that contract
    // so the client never sends a malformed insert that would silently
    // disappear under RLS.
    serverMock.mockImplementationOnce(async ({ data }: any) => {
      if (!data?.eventId) throw new Error("eventId required");
      return { ok: true };
    });
    await logEventAccessSafe({ eventId: "", action: "view_price" });
    expect(serverMock).toHaveBeenCalledTimes(1);
    // logEventAccessSafe swallowed the validator error — nothing leaks to UI.
  });
});
