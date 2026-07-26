import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Booking = {
  id: string;
  user_id: string;
  title: string;
  start_time: string;
  end_time: string;
  space_id: string;
  status: string;
  payment_status: string;
  total_amount: number;
  overage_charge: number | null;
};

const USER_ID = "user-1";
const BOOKING_ID = "11111111-1111-1111-1111-111111111111";
const futureStart = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
const futureEnd = new Date(Date.now() + 7 * 24 * 3600 * 1000 + 30 * 60 * 1000).toISOString();

const db: { bookings: Booking[] } = {
  bookings: [
    {
      id: BOOKING_ID,
      user_id: USER_ID,
      title: '"tttt"',
      start_time: futureStart,
      end_time: futureEnd,
      space_id: "studio-a",
      status: "awaiting_payment",
      payment_status: "pending",
      total_amount: 37.5,
      overage_charge: 0,
    },
  ],
};

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: USER_ID, email: "test@example.com" },
    loading: false,
    isAdmin: false,
    role: "non_member",
    roles: ["non_member"],
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: () => vi.fn(async () => ({ synced: true, bookingId: BOOKING_ID })),
}));

vi.mock("@/utils/payments.functions", () => ({
  createBookingCheckout: vi.fn(async () => ({
    clientSecret: "cs_test_secret",
    sessionId: "cs_test_123",
  })),
  verifyBookingPayment: {},
}));

vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(async () => null),
  getStripeEnvironment: vi.fn(() => "sandbox"),
}));

vi.mock("@stripe/react-stripe-js", () => ({
  EmbeddedCheckoutProvider: ({ children }: { children: React.ReactNode }) => children,
  EmbeddedCheckout: () => null,
}));

vi.mock("@/integrations/supabase/client", () => {
  const fromBookings = () => {
    const filters: Record<string, unknown> = {};
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return builder;
      },
      in: (_col: string, _vals: unknown[]) => builder,
      order: async () => ({
        data: db.bookings.filter((booking) => {
          if (filters.user_id && booking.user_id !== filters.user_id) return false;
          if (filters.payment_status && booking.payment_status !== filters.payment_status) return false;
          return true;
        }),
        error: null,
      }),
      maybeSingle: async () => ({ data: null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
    };
    return builder;
  };

  const defaultTable = {
    select: () => {
      const builder = {
        eq: () => builder,
        is: () => builder,
        order: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return builder;
    },
    update: () => ({ eq: async () => ({ data: null, error: null }) }),
  };

  return {
    supabase: {
      from: (table: string) => (table === "bookings" ? fromBookings() : defaultTable),
      channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
      removeChannel: async () => undefined,
    },
  };
});

import { PaymentsTab } from "@/components/payments/PaymentsTab";

describe("Pending booking payment sync", () => {
  beforeEach(() => {
    db.bookings[0].status = "awaiting_payment";
    db.bookings[0].payment_status = "pending";
  });

  it("removes the pending payment banner after the booking-paid event syncs", async () => {
    render(<PaymentsTab userId={USER_ID} refreshKey={0} />);

    await waitFor(() => {
      expect(screen.getByText(/Payment required \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/\$37\.50/)).toBeInTheDocument();
    });

    db.bookings[0].status = "confirmed";
    db.bookings[0].payment_status = "completed";

    await act(async () => {
      window.dispatchEvent(new CustomEvent("booking-paid", { detail: { bookingId: BOOKING_ID } }));
    });

    await waitFor(() => {
      expect(screen.queryByText(/Payment required \(1\)/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/\$37\.50/)).not.toBeInTheDocument();
    });
  });
});