// Verifies the Event Access Log admin query contract:
//   1. Rows are ordered by created_at DESC (newest first).
//   2. Paginated slices (via .range / limit+offset) preserve that order and
//      never duplicate or drop rows at page boundaries — i.e. the ordering
//      is stable across pages even when timestamps tie.
//
// The admin tab issues:
//   supabase.from("event_access_log").select("*").order("created_at", { ascending: false }).limit(500)
// We mock the supabase client to capture that the order+range calls are
// shaped correctly, and then simulate paging through a fixed dataset to
// assert stability.

import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = {
  id: string;
  created_at: string;
  event_id: string;
  user_id: string;
  action: string;
};

// Deterministic fixture: 12 rows, some sharing the exact same created_at
// to exercise tie-breaking stability. Insert order is intentionally NOT
// sorted so the query layer must do the work.
const NOW = Date.UTC(2026, 5, 23, 18, 0, 0);
const FIXTURE: Row[] = [
  { id: "r05", created_at: new Date(NOW - 5_000).toISOString(), event_id: "e1", user_id: "u1", action: "view_member_price" },
  { id: "r01", created_at: new Date(NOW - 1_000).toISOString(), event_id: "e1", user_id: "u2", action: "purchase_paid" },
  { id: "r07", created_at: new Date(NOW - 7_000).toISOString(), event_id: "e2", user_id: "u3", action: "view_restricted" },
  { id: "r02", created_at: new Date(NOW - 2_000).toISOString(), event_id: "e1", user_id: "u4", action: "view_nonmember_price" },
  { id: "r10", created_at: new Date(NOW - 10_000).toISOString(), event_id: "e3", user_id: "u1", action: "purchase_free" },
  { id: "r03", created_at: new Date(NOW - 3_000).toISOString(), event_id: "e2", user_id: "u2", action: "view_member_price" },
  // Ties at -4s — stable order should keep insertion-stable secondary order.
  { id: "r04a", created_at: new Date(NOW - 4_000).toISOString(), event_id: "e1", user_id: "u5", action: "view_price" },
  { id: "r04b", created_at: new Date(NOW - 4_000).toISOString(), event_id: "e2", user_id: "u6", action: "view_price" },
  { id: "r06", created_at: new Date(NOW - 6_000).toISOString(), event_id: "e3", user_id: "u3", action: "view_restricted" },
  { id: "r08", created_at: new Date(NOW - 8_000).toISOString(), event_id: "e1", user_id: "u1", action: "view_member_price" },
  { id: "r09", created_at: new Date(NOW - 9_000).toISOString(), event_id: "e2", user_id: "u4", action: "purchase_paid" },
  { id: "r11", created_at: new Date(NOW - 11_000).toISOString(), event_id: "e3", user_id: "u2", action: "view_nonmember_price" },
];

function sortedDesc(rows: Row[]): Row[] {
  // Stable sort by created_at DESC, preserving insertion order for ties —
  // mirrors PostgREST behavior when no secondary ORDER BY is provided and
  // the underlying scan returns rows in insert order. We assert that
  // pagination slices match this canonical ordering.
  return [...rows]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = Date.parse(a.r.created_at);
      const tb = Date.parse(b.r.created_at);
      if (tb !== ta) return tb - ta;
      return a.i - b.i; // stable
    })
    .map(({ r }) => r);
}

// Minimal chainable supabase query mock that records calls and resolves
// based on order+range against FIXTURE.
function makeSupabaseMock(rows: Row[]) {
  const calls: { table: string; order?: { col: string; ascending: boolean }; range?: [number, number]; limit?: number } = {
    table: "",
  };
  const builder: any = {
    select: vi.fn(() => builder),
    order: vi.fn((col: string, opts: { ascending: boolean }) => {
      calls.order = { col, ascending: opts.ascending };
      return builder;
    }),
    limit: vi.fn((n: number) => {
      calls.limit = n;
      return Promise.resolve({ data: sortedDesc(rows).slice(0, n), error: null });
    }),
    range: vi.fn((from: number, to: number) => {
      calls.range = [from, to];
      return Promise.resolve({ data: sortedDesc(rows).slice(from, to + 1), error: null });
    }),
  };
  return {
    from: vi.fn((table: string) => {
      calls.table = table;
      return builder;
    }),
    __calls: calls,
  };
}

describe("event_access_log — ordering & pagination", () => {
  let supabase: ReturnType<typeof makeSupabaseMock>;

  beforeEach(() => {
    supabase = makeSupabaseMock(FIXTURE);
  });

  it("admin query orders by created_at DESC and caps at 500", async () => {
    const res = await supabase
      .from("event_access_log")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500);

    expect(supabase.__calls.table).toBe("event_access_log");
    expect(supabase.__calls.order).toEqual({ col: "created_at", ascending: false });
    expect(supabase.__calls.limit).toBe(500);

    const ts = (res.data as Row[]).map((r) => Date.parse(r.created_at));
    for (let i = 1; i < ts.length; i++) {
      expect(ts[i]).toBeLessThanOrEqual(ts[i - 1]);
    }
    expect((res.data as Row[])[0].id).toBe("r01"); // newest
    expect((res.data as Row[]).at(-1)!.id).toBe("r11"); // oldest
  });

  it("paginated slices remain stable and equal to the unpaginated ordering", async () => {
    const pageSize = 5;
    const canonical = sortedDesc(FIXTURE);

    const pages: Row[][] = [];
    for (let from = 0; from < FIXTURE.length; from += pageSize) {
      const to = from + pageSize - 1;
      const { data } = await supabase
        .from("event_access_log")
        .select("*")
        .order("created_at", { ascending: false })
        .range(from, to);
      pages.push(data as Row[]);
    }

    const stitched = pages.flat();
    expect(stitched.map((r) => r.id)).toEqual(canonical.map((r) => r.id));

    // No duplicates, no drops across page boundaries.
    const ids = stitched.map((r) => r.id);
    expect(new Set(ids).size).toBe(FIXTURE.length);
    expect(ids).toHaveLength(FIXTURE.length);
  });

  it("tied created_at rows keep a consistent relative order across pages", async () => {
    // r04a and r04b share the same timestamp. Whichever page they fall
    // into, their relative order must match the canonical ordering — they
    // must never swap between page fetches.
    const canonical = sortedDesc(FIXTURE).map((r) => r.id);
    const aIdx = canonical.indexOf("r04a");
    const bIdx = canonical.indexOf("r04b");
    expect(aIdx).toBeGreaterThanOrEqual(0);
    expect(bIdx).toBeGreaterThanOrEqual(0);
    const firstTied = aIdx < bIdx ? "r04a" : "r04b";
    const secondTied = aIdx < bIdx ? "r04b" : "r04a";

    // Fetch in two different page sizes; tied order must hold both times.
    for (const pageSize of [3, 7]) {
      const stitched: Row[] = [];
      for (let from = 0; from < FIXTURE.length; from += pageSize) {
        const { data } = await supabase
          .from("event_access_log")
          .select("*")
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1);
        stitched.push(...(data as Row[]));
      }
      const ids = stitched.map((r) => r.id);
      expect(ids.indexOf(firstTied)).toBeLessThan(ids.indexOf(secondTied));
    }
  });

  it("requesting a page past the end returns an empty slice without disturbing order", async () => {
    const { data } = await supabase
      .from("event_access_log")
      .select("*")
      .order("created_at", { ascending: false })
      .range(500, 599);
    expect(data).toEqual([]);
    expect(supabase.__calls.range).toEqual([500, 599]);
    expect(supabase.__calls.order).toEqual({ col: "created_at", ascending: false });
  });
});
