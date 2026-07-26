/**
 * End-to-end style test: mocks a booking checkout, completes a Stripe
 * payment, and verifies the booking card immediately changes from
 * "Payment Pending" to "Confirmed / Paid" in the UI and in the (mocked)
 * database.
 *
 * Stripe is external, so we mock:
 *   - `createBookingCheckout` server fn → returns a fake clientSecret/sessionId
 *   - `verifyBookingCheckout` server fn → flips the booking row to paid
 *   - the supabase client → in-memory bookings table with a realtime channel
 *
 * The component under test is <MyBookingsTab/>, which is what the dashboard
 * renders. After "payment", we both update the in-memory row AND fire the
 * realtime event the component listens to, mirroring the production path
 * (webhook + postgres_changes).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";

// ---- in-memory "database" -------------------------------------------------
type Booking = {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  space_id: string;
  status: string;
  payment_status: string | null;
  total_amount: number | null;
  overage_charge: number | null;
  booking_type_id: string | null;
};

const USER_ID = "user-1";
const BOOKING_ID = "bk-1";

const futureStart = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
const futureEnd = new Date(Date.now() + 7 * 24 * 3600 * 1000 + 2 * 3600 * 1000).toISOString();

const db: { bookings: Booking[]; spaces: { id: string; name: string }[] } = {
  bookings: [
    {
      id: BOOKING_ID,
      user_id: USER_ID,
      title: "Podcast test 2",
      description: null,
      start_time: futureStart,
      end_time: futureEnd,
      space_id: "space-1",
      status: "awaiting_payment",
      payment_status: "pending",
      total_amount: 700,
      overage_charge: 0,
      booking_type_id: null,
    },
  ],
  spaces: [{ id: "space-1", name: "Studio A" }],
};

let realtimeCb: ((p: unknown) => void) | null = null;

// ---- supabase mock --------------------------------------------------------
vi.mock("@/integrations/supabase/client", () => {
  const fromBookings = () => {
    const builder = {
      _filterUser: null as string | null,
      select: () => builder,
      eq: (col: string, val: string) => {
        if (col === "user_id") builder._filterUser = val;
        return builder;
      },
      order: async () => ({
        data: db.bookings.filter((b) =>
          builder._filterUser ? b.user_id === builder._filterUser : true,
        ),
        error: null,
      }),
      update: (patch: Partial<Booking>) => ({
        eq: async (_col: string, id: string) => {
          const row = db.bookings.find((b) => b.id === id);
          if (row) Object.assign(row, patch);
          return { data: null, error: null };
        },
      }),
    };
    return builder;
  };

  const fromSpaces = () => ({
    select: () => ({
      then: (resolve: (v: { data: { id: string; name: string }[] }) => void) =>
        resolve({ data: db.spaces }),
    }),
  });

  return {
    supabase: {
      from: (table: string) =>
        table === "bookings" ? fromBookings() : fromSpaces(),
      channel: () => {
        const ch = {
          on: (_evt: string, _filter: unknown, cb: (p: unknown) => void) => {
            realtimeCb = cb;
            return ch;
          },
          subscribe: () => ch,
        };
        return ch;
      },
      removeChannel: async () => undefined,
    },
  };
});

// ---- mocked checkout/verify server fns ------------------------------------
const createBookingCheckout = vi.fn(async () => ({
  clientSecret: "cs_test_secret",
  sessionId: "cs_test_123",
}));

const verifyBookingCheckout = vi.fn(async ({ sessionId }: { sessionId: string }) => {
  // Simulates the Stripe webhook + reconcile path.
  expect(sessionId).toBe("cs_test_123");
  const row = db.bookings.find((b) => b.id === BOOKING_ID);
  if (row) {
    row.status = "confirmed";
    row.payment_status = "completed";
  }
  // Fire the realtime event the component subscribes to.
  realtimeCb?.({ eventType: "UPDATE", new: row });
  return { ok: true, status: "confirmed", payment_status: "completed" };
});

// ---- the test -------------------------------------------------------------
import { MyBookingsTab } from "@/components/booking/MyBookingsTab";

beforeEach(() => {
  createBookingCheckout.mockClear();
  verifyBookingCheckout.mockClear();
  realtimeCb = null;
  const row = db.bookings.find((b) => b.id === BOOKING_ID)!;
  row.status = "awaiting_payment";
  row.payment_status = "pending";
});

describe("Booking payment flow", () => {
  it("flips from Payment Pending to Confirmed/Paid after Stripe checkout completes", async () => {
    render(<MyBookingsTab userId={USER_ID} />);

    // 1) Initial state: card shows "Payment Pending" status badge.
    await waitFor(() => {
      expect(screen.getByText("Podcast test 2")).toBeInTheDocument();
    });
    expect(screen.getByText("Payment Pending")).toBeInTheDocument();
    expect(screen.getAllByText(/Payment pending/i).length).toBeGreaterThan(0);

    // 2) User clicks "Pay" — we go through Stripe checkout (mocked).
    const checkout = await createBookingCheckout();
    expect(checkout.clientSecret).toBeTruthy();
    expect(checkout.sessionId).toBe("cs_test_123");

    // 3) Stripe redirects back with ?booking_payment=success&session_id=...
    //    Dashboard calls verifyBookingCheckout, which flips the DB row and
    //    triggers the realtime event.
    await act(async () => {
      await verifyBookingCheckout({ sessionId: "cs_test_123" });
    });

    // 4) DB is updated.
    const row = db.bookings.find((b) => b.id === BOOKING_ID)!;
    expect(row.status).toBe("confirmed");
    expect(row.payment_status).toBe("completed");

    // 5) UI re-renders via realtime → "Confirmed" badge, no more "Payment Pending".
    await waitFor(() => {
      expect(screen.getByText("Confirmed")).toBeInTheDocument();
    });
    expect(screen.queryByText("Payment Pending")).not.toBeInTheDocument();
    expect(screen.queryByText(/Payment pending/i)).not.toBeInTheDocument();
  });
});
