import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CheckCircle2, Clock, Circle, Loader2 } from "lucide-react";

type BookingRow = {
  id: string;
  status: string;
  payment_status: string;
  created_at: string;
  updated_at: string;
};

type BillingRow = {
  id: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type StepState = "done" | "current" | "todo";

function fmtTs(iso?: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function BookingPaymentTimeline({ bookingId }: { bookingId: string }) {
  const [booking, setBooking] = useState<BookingRow | null>(null);
  const [billing, setBilling] = useState<BillingRow | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [b, bill] = await Promise.all([
        supabase
          .from("bookings")
          .select("id,status,payment_status,created_at,updated_at")
          .eq("id", bookingId)
          .maybeSingle(),
        supabase
          .from("billing")
          .select("id,status,created_at,updated_at")
          .eq("booking_id", bookingId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      if (cancelled) return;
      setBooking((b.data as BookingRow | null) ?? null);
      setBilling((bill.data as BillingRow | null) ?? null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading timeline…
      </div>
    );
  }
  if (!booking) return null;

  const paid =
    booking.payment_status === "completed" || booking.payment_status === "paid";
  const approved = paid || booking.status === "awaiting_payment" || booking.status === "confirmed";
  const finalized = paid && booking.status === "confirmed";

  const pendingTs = booking.created_at;
  const approvedTs = approved && booking.status !== "pending" ? booking.updated_at : null;
  const paidTs = paid
    ? (billing && (billing.status === "completed" || billing.status === "paid")
        ? billing.updated_at ?? billing.created_at
        : booking.updated_at)
    : null;
  const finalizedTs = finalized ? booking.updated_at : null;

  const steps: { key: string; label: string; ts: string | null; state: StepState }[] = [
    {
      key: "pending",
      label: "Pending approval",
      ts: pendingTs,
      state: approved ? "done" : "current",
    },
    {
      key: "awaiting_payment",
      label: "Awaiting payment",
      ts: approvedTs,
      state: paid ? "done" : approved ? "current" : "todo",
    },
    {
      key: "paid",
      label: "Paid",
      ts: paidTs,
      state: paid ? (finalized ? "done" : "current") : "todo",
    },
    {
      key: "finalized",
      label: "Confirmed",
      ts: finalizedTs,
      state: finalized ? "done" : "todo",
    },
  ];

  return (
    <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground mb-3">
        Payment timeline
      </div>
      <ol className="space-y-3">
        {steps.map((s, i) => {
          const Icon =
            s.state === "done" ? CheckCircle2 : s.state === "current" ? Clock : Circle;
          const color =
            s.state === "done"
              ? "text-emerald-600"
              : s.state === "current"
                ? "text-amber-600"
                : "text-muted-foreground/60";
          return (
            <li key={s.key} className="flex items-start gap-3">
              <div className="flex flex-col items-center">
                <Icon className={`h-4 w-4 ${color}`} />
                {i < steps.length - 1 && (
                  <div
                    className={`w-px flex-1 mt-1 min-h-[14px] ${s.state === "done" ? "bg-emerald-500/40" : "bg-border"}`}
                  />
                )}
              </div>
              <div className="flex-1 -mt-0.5">
                <div
                  className={`text-sm font-medium ${s.state === "todo" ? "text-muted-foreground" : "text-foreground"}`}
                >
                  {s.label}
                </div>
                <div className="text-xs text-muted-foreground">
                  {s.ts ? fmtTs(s.ts) : s.state === "current" ? "In progress" : "Pending"}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
