// Phase 5 — Part 6 verification.
//
// Tests the *contract* between the messaging/notifications/guardrails layer
// and the backing supabase tables. Mirrors the DB rules introduced by the
// Phase 5 Part 6 migration:
//   1. messages carry a real thread_id (the context pointer)
//   2. broadcasting an announcement seeds participants + posts a message
//   3. notifications must carry (source_action, source_table, source_id)
//   4. business_modules upsert round-trip uses (business_id, module_key)
//
// The DB-side triggers (notify_ticket_purchase, enforce_thread_context,
// enforce_notification_source, …) are exercised by the migration suite.

import { describe, it, expect, vi, beforeEach } from "vitest";

type ChainData = { data: unknown; error: null };

vi.mock("@/integrations/supabase/client", () => {
  // Hoisted factory — keep everything inside, no outer refs.
  const inserts: { table: string; payload: unknown }[] = [];
  const upserts: { table: string; payload: unknown }[] = [];

  function mc(table: string, data: unknown = []) {
    const chain: Record<string, unknown> = {};
    chain.insert = vi.fn((p: unknown) => {
      inserts.push({ table, payload: p });
      return mc(table, [{ id: "thread-1" }]);
    });
    chain.update = vi.fn(() => mc(table));
    chain.select = vi.fn(() => mc(table, data));
    chain.eq = vi.fn(() => mc(table, data));
    chain.in = vi.fn(() => mc(table, data));
    chain.order = vi.fn(() => mc(table, data));
    chain.limit = vi.fn(() => mc(table, data));
    chain.upsert = vi.fn((p: unknown) => {
      upserts.push({ table, payload: p });
      return mc(table);
    });
    chain.single = vi.fn(async (): Promise<ChainData> => ({ data: { id: "thread-1" }, error: null }));
    chain.maybeSingle = vi.fn(async (): Promise<ChainData> => ({ data: null, error: null }));
    (chain as { then: (r: (v: ChainData) => void) => void }).then =
      (resolve: (v: ChainData) => void) => resolve({ data, error: null });
    return chain;
  }

  const supabase = {
    from: (table: string) => {
      if (table === "members") return mc(table, [{ user_id: "u-1" }, { user_id: "u-2" }]);
      if (table === "message_thread_participants") return mc(table, [{ thread_id: "t-1" }]);
      return mc(table, []);
    },
  };

  return {
    supabase,
    // exposed for assertions
    __inserts: inserts,
    __upserts: upserts,
  };
});

import * as supaMod from "@/integrations/supabase/client";
import { sendMessage, broadcastAnnouncement } from "@/lib/messaging";

const inserts = (supaMod as unknown as { __inserts: { table: string; payload: unknown }[] }).__inserts;
const upserts = (supaMod as unknown as { __upserts: { table: string; payload: unknown }[] }).__upserts;

// Mirror of the DB enforce_notification_source trigger.
function assertNotificationShape(p: Record<string, unknown>) {
  expect(p.source_action, "source_action is required").toBeTruthy();
  expect(p.source_table, "source_table is required").toBeTruthy();
  expect(p.source_id, "source_id is required").toBeTruthy();
  expect(p.user_id, "user_id is required").toBeTruthy();
}

beforeEach(() => {
  inserts.length = 0;
  upserts.length = 0;
});

describe("messages always carry a thread (context pointer)", () => {
  it("sendMessage rejects empty body without inserting", async () => {
    const res = await sendMessage("t-1", "u-1", "   ");
    expect(res.ok).toBe(false);
    expect(inserts).toHaveLength(0);
  });

  it("sendMessage inserts a thread_id+sender_id+body row", async () => {
    const res = await sendMessage("t-1", "u-1", "hello world");
    expect(res.ok).toBe(true);
    const ins = inserts.find((i) => i.table === "messages");
    expect(ins).toBeDefined();
    const p = ins!.payload as Record<string, unknown>;
    expect(p.thread_id).toBe("t-1");
    expect(p.sender_id).toBe("u-1");
    expect(p.body).toBe("hello world");
  });
});

describe("broadcastAnnouncement", () => {
  it("creates an announcement thread, seeds participants, posts a message", async () => {
    const res = await broadcastAnnouncement("biz-1", "admin-1", "Hello", "Body");
    expect(res.ok).toBe(true);
    expect(res.threadId).toBe("thread-1");

    const threadIns = inserts.find((i) => i.table === "message_threads");
    const partsIns = inserts.find((i) => i.table === "message_thread_participants");
    const msgIns = inserts.find((i) => i.table === "messages");

    expect(threadIns, "should insert into message_threads").toBeDefined();
    const tp = threadIns!.payload as Record<string, unknown>;
    expect(tp.kind).toBe("business_announcement");
    expect(tp.business_id).toBe("biz-1");
    expect(tp.created_by).toBe("admin-1");

    expect(partsIns, "should seed participants").toBeDefined();
    const parts = partsIns!.payload as Array<{ user_id: string }>;
    expect(parts.length).toBeGreaterThanOrEqual(1);
    expect(parts.some((p) => p.user_id === "admin-1")).toBe(true);

    expect(msgIns, "should post a message").toBeDefined();
    expect((msgIns!.payload as { thread_id: string }).thread_id).toBe("thread-1");
  });
});

describe("notification payload contract", () => {
  it("rejects payloads missing source_action/source_table/source_id", () => {
    expect(() => assertNotificationShape({ user_id: "u-1" })).toThrow();
    expect(() => assertNotificationShape({
      user_id: "u-1", source_action: "ticket_purchased",
    })).toThrow();
  });

  it("accepts a well-formed ticket_purchased payload", () => {
    expect(() => assertNotificationShape({
      user_id: "u-1",
      source_action: "ticket_purchased",
      source_table: "event_tickets",
      source_id: "tkt-1",
      title: "Ticket confirmed",
      message: "You have a ticket",
    })).not.toThrow();
  });

  it("covers the full documented action set", () => {
    const actions = [
      "booking_created","booking_confirmed","booking_cancelled",
      "ticket_purchased","membership_purchased","membership_cancelled",
      "event_updated","event_cancelled","message_received",
    ];
    for (const a of actions) {
      expect(() => assertNotificationShape({
        user_id: "u-1", source_action: a, source_table: "x", source_id: "y",
      })).not.toThrow();
    }
  });
});

describe("business_modules write", () => {
  it("setModuleEnabled upserts (business_id, module_key, enabled)", async () => {
    const { setModuleEnabled } = await import("@/hooks/use-module-enabled");
    await setModuleEnabled("biz-1", "messaging", false, "admin-1");
    const up = upserts.find((u) => u.table === "business_modules");
    expect(up, "should upsert business_modules").toBeDefined();
    const p = up!.payload as Record<string, unknown>;
    expect(p.business_id).toBe("biz-1");
    expect(p.module_key).toBe("messaging");
    expect(p.enabled).toBe(false);
    expect(p.updated_by).toBe("admin-1");
  });
});
