import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import {
  Calendar,
  DollarSign,
  TrendingUp,
  ShieldCheck,
  CreditCard,
  Eye,
  Users,
  Receipt,
  CheckCircle2,
  XCircle,
  Clock,
  Wallet,
  Info,

} from "lucide-react";
import { toast } from "sonner";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { createBookingCheckout, verifyBookingPayment } from "@/utils/payments.functions";
import { useServerFn } from "@tanstack/react-start";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";

type SubTab = "overview" | "subscription" | "events" | "history";

type MembershipType = {
  id: string;
  name: string;
  monthly_fee: number;
  hours_included: number;
  overage_rate: number;
  agreement_months: number | null;
};

type Member = {
  id: string;
  status: string;
  membership_type_id: string | null;
  agreement_start_date: string | null;
  agreement_end_date: string | null;
  hours_used_this_month: number;
  auto_renewal: boolean | null;
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
};

type BillingRow = {
  id: string;
  description: string;
  amount: number;
  type: string;
  status: string;
  created_at: string;
  booking_id: string | null;
  event_id: string | null;
};

type EventRow = {
  id: string;
  title: string;
  start_time: string;
  capacity: number;
  ticket_price: number | null;
  tickets_sold: number | null;
  paid_tickets: number | null;
  free_tickets: number | null;
  total_revenue: number | null;
  payment_status: string | null;
};

type StripeSub = {
  status: string;
  current_period_end: number | null;
  cancel_at_period_end: boolean | null;
  payment_method_brand: string | null;
  payment_method_last4: string | null;
};

const fmtUSD = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function PaymentsTab({ userId, refreshKey = 0 }: { userId: string; refreshKey?: number }) {
  const [tab, setTab] = useState<SubTab>("overview");
  const [loading, setLoading] = useState(true);

  const [member, setMember] = useState<Member | null>(null);
  const [plan, setPlan] = useState<MembershipType | null>(null);
  const [billing, setBilling] = useState<BillingRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [sub, setSub] = useState<StripeSub | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);

      const [memberRes, billingRes, eventsRes] = await Promise.all([
        supabase.from("members").select("*").eq("user_id", userId).maybeSingle(),
        supabase
          .from("billing")
          .select("id,description,amount,type,status,created_at,booking_id,event_id")
          .eq("user_id", userId)
          .order("created_at", { ascending: false }),
        supabase
          .from("events")
          .select("id,title,start_time,capacity,ticket_price,tickets_sold,paid_tickets,free_tickets,total_revenue,payment_status")
          .eq("created_by", userId)
          .order("start_time", { ascending: false }),
      ]);

      if (cancelled) return;

      const m = (memberRes.data as Member | null) ?? null;
      setMember(m);
      setBilling((billingRes.data as BillingRow[]) ?? []);
      setEvents((eventsRes.data as EventRow[]) ?? []);

      if (m?.membership_type_id) {
        const { data: planData } = await supabase
          .from("membership_types")
          .select("id,name,monthly_fee,hours_included,overage_rate,agreement_months")
          .eq("id", m.membership_type_id)
          .maybeSingle();
        if (!cancelled) setPlan((planData as MembershipType | null) ?? null);
      } else {
        setPlan(null);
      }

      if (m?.stripe_customer_id) {
        const { data: subData } = await supabase
          .from("stripe_subscriptions")
          .select("status,current_period_end,cancel_at_period_end,payment_method_brand,payment_method_last4")
          .eq("customer_id", m.stripe_customer_id)
          .is("deleted_at", null)
          .maybeSingle();
        if (!cancelled) setSub((subData as StripeSub | null) ?? null);
      } else {
        setSub(null);
      }

      if (!cancelled) setLoading(false);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  const monthlyFee = plan?.monthly_fee ?? 0;
  const hasActivePlan = !!plan && member?.status === "active";

  const oneTimeTotal = useMemo(
    () =>
      billing
        .filter(
          (b) =>
            b.type !== "subscription" &&
            (b.status === "completed" || b.type === "refund")
        )
        .reduce((sum, b) => sum + Number(b.amount || 0), 0),
    [billing]
  );
  const oneTimeOrders = useMemo(
    () =>
      billing.filter(
        (b) =>
          b.status === "completed" &&
          b.type !== "subscription" &&
          b.type !== "refund" &&
          Number(b.amount || 0) > 0
      ).length,
    [billing]
  );
  // Booking credits = absolute value of all refund-type billing rows.
  // These are non-cash credits issued when a paid booking is cancelled.
  const creditBalance = useMemo(
    () =>
      billing
        .filter((b) => b.type === "refund")
        .reduce((sum, b) => sum + Math.abs(Number(b.amount || 0)), 0),
    [billing]
  );
  const creditCount = useMemo(
    () => billing.filter((b) => b.type === "refund").length,
    [billing]
  );


  const eventRevenue = useMemo(
    () => events.reduce((sum, e) => sum + Number(e.total_revenue || 0), 0),
    [events]
  );

  return (
    <div className="p-3 sm:p-6 md:p-8">
      <div className="mb-5">
        <h2 className="text-xl sm:text-2xl font-bold text-foreground">Payments &amp; Billing</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Manage your membership, track payments, and view event performance
        </p>
      </div>

      {/* Sub tabs */}
      <div className="flex items-center gap-4 sm:gap-6 border-b border-border/60 mb-6 overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0">
        {([
          { id: "overview", label: "Overview", Icon: Eye },
          { id: "subscription", label: "Subscription", Icon: ShieldCheck },
          { id: "events", label: "My Events", Icon: Users },
          { id: "history", label: "Order History", Icon: Receipt },
        ] as { id: SubTab; label: string; Icon: typeof Eye }[]).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-2 pb-2.5 -mb-px text-sm border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? "border-[#ea580c] text-[#ea580c] font-medium"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <t.Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>
      ) : tab === "overview" ? (
        <>
          <PendingBookingPayments userId={userId} refreshKey={refreshKey} />
          <OverviewSection
            monthlyFee={monthlyFee}
            hasActivePlan={hasActivePlan}
            planName={plan?.name ?? null}
            oneTimeTotal={oneTimeTotal}
            oneTimeOrders={oneTimeOrders}
            eventRevenue={eventRevenue}
            eventsCount={events.length}
            creditBalance={creditBalance}
            creditCount={creditCount}
            sub={sub}
            member={member}
          />
        </>
      ) : tab === "subscription" ? (
        <SubscriptionSection member={member} plan={plan} sub={sub} onChanged={() => window.location.reload()} />
      ) : tab === "events" ? (
        <EventsSection events={events} />
      ) : (
        <>
          <PendingBookingPayments userId={userId} refreshKey={refreshKey} />
          <HistorySection rows={billing} />
        </>
      )}
    </div>
  );
}

/* -------------------- Overview -------------------- */

function StatCard({
  title,
  value,
  subtitle,
  Icon,
  iconBg,
  iconColor,
}: {
  title: string;
  value: React.ReactNode;
  subtitle: string;
  Icon: typeof Calendar;
  iconBg: string;
  iconColor: string;
}) {
  return (
    <div className="border border-border/60 rounded-xl p-4 sm:p-5 bg-white">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs sm:text-sm text-muted-foreground">{title}</div>
          <div className="text-xl sm:text-2xl font-bold mt-2 break-words">{value}</div>
          <div className="text-xs text-muted-foreground mt-1">{subtitle}</div>
        </div>
        <div className={`h-9 w-9 sm:h-10 sm:w-10 rounded-lg ${iconBg} flex items-center justify-center shrink-0`}>
          <Icon className={`h-5 w-5 ${iconColor}`} />
        </div>
      </div>
    </div>
  );
}

function OverviewSection({
  monthlyFee,
  hasActivePlan,
  planName,
  oneTimeTotal,
  oneTimeOrders,
  eventRevenue,
  eventsCount,
  creditBalance,
  creditCount,
  sub,
  member,
}: {
  monthlyFee: number;
  hasActivePlan: boolean;
  planName: string | null;
  oneTimeTotal: number;
  oneTimeOrders: number;
  eventRevenue: number;
  eventsCount: number;
  creditBalance: number;
  creditCount: number;
  sub: StripeSub | null;
  member: Member | null;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Monthly Fee"
          value={hasActivePlan ? fmtUSD(monthlyFee) : "—"}
          subtitle={hasActivePlan ? planName ?? "" : "No active plan"}
          Icon={Calendar}
          iconBg="bg-[#e6f0ff]"
          iconColor="text-[#2563eb]"
        />
        <StatCard
          title="One-Time Payments"
          value={fmtUSD(oneTimeTotal)}
          subtitle={`${oneTimeOrders} orders · net of credits`}
          Icon={DollarSign}
          iconBg="bg-[#e6f7ee]"
          iconColor="text-[#16a34a]"
        />
        <StatCard
          title="Booking Credit"
          value={fmtUSD(creditBalance)}
          subtitle={
            creditCount > 0
              ? `${creditCount} credit${creditCount === 1 ? "" : "s"} · use on future bookings`
              : "No credits issued"
          }
          Icon={Wallet}
          iconBg="bg-[#ede9fe]"
          iconColor="text-[#7c3aed]"
        />
        <StatCard
          title="Event Revenue"
          value={fmtUSD(eventRevenue)}
          subtitle={`From ${eventsCount} events`}
          Icon={TrendingUp}
          iconBg="bg-[#fff1e6]"
          iconColor="text-[#ea580c]"
        />
      </div>

      {creditBalance > 0 && (
        <div className="rounded-xl border border-[#ddd6fe] bg-[#f5f3ff] p-4 flex items-start gap-3">
          <div className="h-8 w-8 rounded-full bg-white flex items-center justify-center shrink-0">
            <Info className="h-4 w-4 text-[#7c3aed]" />
          </div>
          <div className="text-sm">
            <div className="font-medium text-[#5b21b6]">
              You have {fmtUSD(creditBalance)} in booking credit
            </div>
            <div className="text-xs text-[#6d28d9] mt-0.5 leading-relaxed">
              This credit was issued when a paid booking was cancelled.
              <b> No refund was sent to your card.</b> Your credit will be applied automatically toward the cost of your next booking.
              Any membership hours from cancelled bookings have already been restored to your monthly allowance.
            </div>
          </div>
        </div>
      )}


      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-border/60 rounded-xl p-5 bg-white min-h-[200px]">
          <div className="flex items-center gap-2 mb-6">
            <ShieldCheck className="h-4 w-4 text-[#0d9488]" />
            <span className="text-sm font-semibold">Membership Status</span>
          </div>
          {hasActivePlan ? (
            <div className="text-center">
              <div className="inline-flex h-12 w-12 rounded-full bg-[#e6f7ee] items-center justify-center mb-3">
                <CheckCircle2 className="h-6 w-6 text-[#16a34a]" />
              </div>
              <div className="text-sm font-medium">{planName}</div>
              <div className="text-xs text-muted-foreground mt-1">
                {member?.status === "active" ? "Active" : member?.status}
                {member?.agreement_end_date ? ` · ends ${fmtDate(member.agreement_end_date)}` : ""}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center text-center pt-2">
              <div className="h-12 w-12 rounded-full bg-muted/40 flex items-center justify-center mb-3">
                <ShieldCheck className="h-6 w-6 text-muted-foreground" />
              </div>
              <div className="text-sm text-muted-foreground">No active subscription</div>
              <div className="text-xs text-muted-foreground mt-1">Visit the Upgrade tab to get started</div>
            </div>
          )}
        </div>

        <div className="border border-border/60 rounded-xl p-5 bg-white min-h-[200px]">
          <div className="flex items-center gap-2 mb-6">
            <CreditCard className="h-4 w-4 text-[#2563eb]" />
            <span className="text-sm font-semibold">Payment Method</span>
          </div>
          {sub?.payment_method_last4 ? (
            <div className="text-center">
              <div className="inline-flex h-12 w-12 rounded-full bg-[#e6f0ff] items-center justify-center mb-3">
                <CreditCard className="h-6 w-6 text-[#2563eb]" />
              </div>
              <div className="text-sm font-medium capitalize">
                {sub.payment_method_brand ?? "Card"} •••• {sub.payment_method_last4}
              </div>
              <div className="text-xs text-muted-foreground mt-1">Default payment method</div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center text-center pt-2">
              <div className="h-12 w-12 rounded-full bg-muted/40 flex items-center justify-center mb-3">
                <CreditCard className="h-6 w-6 text-muted-foreground" />
              </div>
              <div className="text-sm text-muted-foreground">No payment method on file</div>
              <div className="text-xs text-muted-foreground mt-1">Added automatically when you subscribe</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------- Subscription -------------------- */

function SubscriptionSection({
  member,
  plan,
  sub,
  onChanged,
}: {
  member: Member | null;
  plan: MembershipType | null;
  sub: StripeSub | null;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function toggleAutoRenew() {
    if (!member) return;
    setBusy(true);
    const { error } = await supabase
      .from("members")
      .update({ auto_renewal: !member.auto_renewal })
      .eq("id", member.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Auto-renewal updated");
    onChanged();
  }

  if (!plan) {
    return (
      <div className="border border-border/60 rounded-xl p-10 bg-white text-center">
        <ShieldCheck className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
        <div className="text-sm font-medium">No active subscription</div>
        <div className="text-xs text-muted-foreground mt-1">Visit the Upgrade tab to get started</div>
      </div>
    );
  }

  const hoursIncluded = plan.hours_included;
  const hoursUsed = Number(member?.hours_used_this_month || 0);
  const hoursPct = hoursIncluded > 0 ? Math.min(100, (hoursUsed / hoursIncluded) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="border border-border/60 rounded-xl p-6 bg-white">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wide">Current Plan</div>
            <div className="text-xl font-bold mt-1">{plan.name}</div>
            <div className="text-sm text-muted-foreground mt-1">
              {fmtUSD(plan.monthly_fee)} / month · {plan.hours_included} hrs included
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-medium ${
              member?.status === "active"
                ? "bg-[#e6f7ee] text-[#16a34a]"
                : "bg-[#fff1e6] text-[#ea580c]"
            }`}
          >
            {member?.status ?? "—"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
          <div>
            <div className="text-xs text-muted-foreground">Agreement Start</div>
            <div className="text-sm font-medium mt-1">
              {member?.agreement_start_date ? fmtDate(member.agreement_start_date) : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Agreement End</div>
            <div className="text-sm font-medium mt-1">
              {member?.agreement_end_date ? fmtDate(member.agreement_end_date) : "—"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Next Billing</div>
            <div className="text-sm font-medium mt-1">
              {sub?.current_period_end
                ? fmtDate(new Date(sub.current_period_end * 1000).toISOString())
                : "—"}
            </div>
          </div>
        </div>

        <div className="mt-6">
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
            <span>Hours used this month</span>
            <span>
              {hoursUsed.toFixed(1)} / {hoursIncluded} hrs
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div
              className="h-full bg-[#0d9488] transition-all"
              style={{ width: `${hoursPct}%` }}
            />
          </div>
          <div className="text-xs text-muted-foreground mt-1.5">
            Overage: {fmtUSD(plan.overage_rate)} / hr beyond included
          </div>
        </div>

        <div className="flex items-center justify-between mt-6 pt-5 border-t border-border/60">
          <div>
            <div className="text-sm font-medium">Auto-renewal</div>
            <div className="text-xs text-muted-foreground">
              {member?.auto_renewal
                ? "Your plan will renew automatically"
                : "Plan will end at the next renewal"}
            </div>
          </div>
          <button
            onClick={toggleAutoRenew}
            disabled={busy}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              member?.auto_renewal ? "bg-[#0d9488]" : "bg-muted"
            } ${busy ? "opacity-50" : ""}`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                member?.auto_renewal ? "translate-x-5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------- My Events -------------------- */

function EventsSection({ events }: { events: EventRow[] }) {
  if (events.length === 0) {
    return (
      <div className="border border-border/60 rounded-xl p-10 bg-white text-center">
        <Users className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
        <div className="text-sm font-medium">No events yet</div>
        <div className="text-xs text-muted-foreground mt-1">Events you create will appear here</div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop / tablet table */}
      <div className="hidden md:block border border-border/60 rounded-xl bg-white overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Event</th>
              <th className="text-left px-4 py-3 font-medium">Date</th>
              <th className="text-left px-4 py-3 font-medium">Tickets</th>
              <th className="text-left px-4 py-3 font-medium">Price</th>
              <th className="text-right px-4 py-3 font-medium">Revenue</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="border-t border-border/60">
                <td className="px-4 py-3 font-medium">{e.title}</td>
                <td className="px-4 py-3 text-muted-foreground">{fmtDate(e.start_time)}</td>
                <td className="px-4 py-3">
                  {e.tickets_sold ?? 0} / {e.capacity}
                  {(e.free_tickets ?? 0) > 0 && (
                    <span className="text-xs text-muted-foreground ml-1">({e.free_tickets} free)</span>
                  )}
                </td>
                <td className="px-4 py-3">{e.ticket_price ? fmtUSD(Number(e.ticket_price)) : "Free"}</td>
                <td className="px-4 py-3 text-right font-medium">
                  {fmtUSD(Number(e.total_revenue || 0))}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={e.payment_status ?? "pending"} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card stack */}
      <div className="md:hidden space-y-2">
        {events.map((e) => (
          <div key={e.id} className="border border-border/60 rounded-xl bg-white p-3.5">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="min-w-0">
                <div className="font-semibold text-sm truncate">{e.title}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{fmtDate(e.start_time)}</div>
              </div>
              <StatusBadge status={e.payment_status ?? "pending"} />
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <div className="text-muted-foreground">Tickets</div>
                <div className="font-medium mt-0.5">
                  {e.tickets_sold ?? 0}/{e.capacity}
                  {(e.free_tickets ?? 0) > 0 && (
                    <span className="text-muted-foreground"> · {e.free_tickets} free</span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Price</div>
                <div className="font-medium mt-0.5">
                  {e.ticket_price ? fmtUSD(Number(e.ticket_price)) : "Free"}
                </div>
              </div>
              <div className="text-right">
                <div className="text-muted-foreground">Revenue</div>
                <div className="font-semibold mt-0.5">{fmtUSD(Number(e.total_revenue || 0))}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* -------------------- Order History -------------------- */

function HistorySection({ rows }: { rows: BillingRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="border border-border/60 rounded-xl p-10 bg-white text-center">
        <Receipt className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
        <div className="text-sm font-medium">No orders yet</div>
        <div className="text-xs text-muted-foreground mt-1">Your payment history will appear here</div>
      </div>
    );
  }

  const hasCredit = rows.some((r) => r.type === "refund");
  return (
    <div className="space-y-3">
      {hasCredit && (
        <div className="rounded-lg border border-[#ddd6fe] bg-[#f5f3ff] p-3 flex items-start gap-2 text-xs text-[#5b21b6]">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            <b>Booking credit</b> rows represent in-account credit from a cancelled paid booking — <b>no money was returned to your card</b>. Credit is automatically applied to your next booking.
          </span>
        </div>
      )}
      <div className="hidden md:block border border-border/60 rounded-xl bg-white overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Date</th>
              <th className="text-left px-4 py-3 font-medium">Description</th>
              <th className="text-left px-4 py-3 font-medium">Type</th>
              <th className="text-right px-4 py-3 font-medium">Amount</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isCredit = r.type === "refund";
              const amt = Number(r.amount);
              return (
                <tr key={r.id} className={`border-t border-border/60 ${isCredit ? "bg-[#faf5ff]/40" : ""}`}>
                  <td className="px-4 py-3 text-muted-foreground align-top">{fmtDate(r.created_at)}</td>
                  <td className="px-4 py-3 font-medium align-top">
                    <div>{isCredit ? r.description.replace(/^Refund for /i, "Booking credit from ") : r.description}</div>
                    {isCredit && (
                      <div className="text-xs text-[#7c3aed] mt-0.5 font-normal">
                        Credit issued to your account — no card refund. Applies to a future booking.
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top">
                    {isCredit ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#ede9fe] text-[#6d28d9]">
                        <Wallet className="h-3 w-3" />
                        Booking credit
                      </span>
                    ) : (
                      <span className="capitalize text-muted-foreground">{r.type}</span>
                    )}
                  </td>
                  <td className={`px-4 py-3 text-right font-medium align-top ${isCredit ? "text-[#7c3aed]" : ""}`}>
                    {isCredit ? `+${fmtUSD(Math.abs(amt))} credit` : fmtUSD(amt)}
                  </td>
                  <td className="px-4 py-3 align-top">
                    {isCredit ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#ede9fe] text-[#6d28d9]">
                        <CheckCircle2 className="h-3 w-3" />
                        Credit available
                      </span>
                    ) : (
                      <StatusBadge status={r.status} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile card stack */}
      <div className="md:hidden space-y-2">
        {rows.map((r) => {
          const isCredit = r.type === "refund";
          const amt = Number(r.amount);
          return (
            <div
              key={r.id}
              className={`border border-border/60 rounded-xl p-3.5 ${isCredit ? "bg-[#faf5ff]/40" : "bg-white"}`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm leading-snug">
                    {isCredit ? r.description.replace(/^Refund for /i, "Booking credit from ") : r.description}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">{fmtDate(r.created_at)}</div>
                </div>
                <div className={`text-sm font-semibold shrink-0 ${isCredit ? "text-[#7c3aed]" : ""}`}>
                  {isCredit ? `+${fmtUSD(Math.abs(amt))}` : fmtUSD(amt)}
                </div>
              </div>
              {isCredit && (
                <div className="text-xs text-[#7c3aed] mb-2">
                  Credit issued to your account — applies to a future booking.
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                {isCredit ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#ede9fe] text-[#6d28d9]">
                    <Wallet className="h-3 w-3" />
                    Booking credit
                  </span>
                ) : (
                  <span className="capitalize text-xs text-muted-foreground">{r.type}</span>
                )}
                {isCredit ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#ede9fe] text-[#6d28d9]">
                    <CheckCircle2 className="h-3 w-3" />
                    Credit available
                  </span>
                ) : (
                  <StatusBadge status={r.status} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string; Icon: typeof CheckCircle2 }> = {
    completed: { bg: "bg-[#e6f7ee]", color: "text-[#16a34a]", Icon: CheckCircle2 },
    paid: { bg: "bg-[#e6f7ee]", color: "text-[#16a34a]", Icon: CheckCircle2 },
    pending: { bg: "bg-[#fff1e6]", color: "text-[#ea580c]", Icon: Clock },
    failed: { bg: "bg-[#fee2e2]", color: "text-[#dc2626]", Icon: XCircle },
    refunded: { bg: "bg-[#f1f5f9]", color: "text-[#475569]", Icon: Receipt },
  };
  const m = map[status] ?? map.pending;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${m.bg} ${m.color}`}
    >
      <m.Icon className="h-3 w-3" />
      {status}
    </span>
  );
}

/* -------------------- Pending booking payments -------------------- */

type PendingBooking = {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  space_id: string;
  total_amount: number;
  overage_charge: number | null;
  status: string;
  payment_status: string;
};

declare global {
  interface WindowEventMap {
    "booking-paid": CustomEvent<{ bookingId?: string }>;
  }
}

function PendingBookingPayments({ userId, refreshKey = 0 }: { userId: string; refreshKey?: number }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<PendingBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<PendingBooking | null>(null);

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("bookings")
      .select("id,title,start_time,end_time,space_id,total_amount,overage_charge,status,payment_status")
      .eq("user_id", userId)
      .in("status", ["confirmed", "pending", "awaiting_payment"])
      .eq("payment_status", "pending")
      .order("start_time", { ascending: true });
    const filtered = ((data as PendingBooking[]) ?? []).filter(
      (b) => Number(b.total_amount || 0) + Number(b.overage_charge || 0) > 0,
    );
    setRows(filtered);
    setLoading(false);
    return filtered;
  }, [userId]);

  // Poll for a short window — the Stripe webhook that flips payment_status
  // to "completed" may land a few seconds after the user closes the dialog
  // or returns from checkout. Without this the row keeps saying "Pay now"
  // even though the charge succeeded.
  const pollUntilCleared = useCallback(async (expectedToClear?: string) => {
    for (let i = 0; i < 12; i++) {
      const next = await reload();
      if (expectedToClear && !next.some((b) => b.id === expectedToClear)) return;
      if (!expectedToClear) return;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }, [reload]);

  useEffect(() => { void reload(); }, [reload, refreshKey]);

  useEffect(() => {
    const onBookingPaid = (event: WindowEventMap["booking-paid"]) => {
      const bookingId = event.detail?.bookingId;
      if (bookingId && active?.id === bookingId) {
        setActive(null);
      }
      void pollUntilCleared(bookingId);
    };

    window.addEventListener("booking-paid", onBookingPaid);
    return () => {
      window.removeEventListener("booking-paid", onBookingPaid);
    };
  }, [active?.id, pollUntilCleared]);

  // Realtime: when any of this user's bookings flips off pending payment
  // (via webhook, verify, or reconcile), refresh immediately so the
  // "Payment required" banner disappears without waiting for polling.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`pending-bookings-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "bookings",
          filter: `user_id=eq.${userId}`,
        },
        (payload: { new?: { id?: string; payment_status?: string; status?: string } }) => {
          const next = payload.new;
          if (!next) return;
          // Trigger a reload whenever a tracked row changes; close the
          // dialog if it was open for a now-paid booking.
          if (
            next.payment_status === "completed" ||
            next.payment_status === "paid" ||
            next.status === "confirmed"
          ) {
            if (active?.id === next.id) setActive(null);
            void reload();
          } else {
            void reload();
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, reload, active?.id]);


  // Auto-open the checkout dialog when redirected here with ?pay_booking=<id>
  // (e.g. from the "Complete Payment" banner or the approval notification).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (rows.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("pay_booking");
    if (!wanted) return;
    const match = rows.find((b) => b.id === wanted);
    if (!match) return;
    setActive(match);
    params.delete("pay_booking");
    const qs = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [rows]);

  // Detect return from Stripe checkout (?booking_payment=success) and
  // poll until the just-paid booking disappears from the pending list.
  // NOTE: We do NOT strip session_id from the URL here — the parent
  // dashboard route owns that cleanup AFTER it verifies the session with
  // Stripe. Stripping it here would race the parent and skip verification.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("booking_payment") !== "success") return;
    void pollUntilCleared();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  if (loading || rows.length === 0) return null;

  return (
    <div className="mb-5 border border-amber-300/60 rounded-xl bg-amber-50/60 overflow-hidden">
      <div className="px-5 py-3 border-b border-amber-300/40 flex items-center gap-2">
        <Clock className="h-4 w-4 text-amber-700" />
        <span className="text-sm font-semibold text-amber-900">
          Payment required ({rows.length})
        </span>
      </div>
      <div className="divide-y divide-amber-300/30">
        {rows.map((b) => {
          const owed = Number(b.total_amount || 0) + Number(b.overage_charge || 0);
          const payable = b.status === "confirmed" || b.status === "awaiting_payment";
          const statusLabel =
            b.status === "pending"
              ? "awaiting admin approval"
              : b.status === "awaiting_payment"
                ? "approved · payment required"
                : "approved";
          return (
            <div key={b.id} className="px-5 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground truncate">{b.title}</div>
                <div className="text-xs text-muted-foreground">
                  {fmtDate(b.start_time)} · {b.space_id} · {statusLabel}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold">{fmtUSD(owed)}</span>
                <button
                  onClick={() => setActive(b)}
                  disabled={!payable}
                  className="text-xs px-3 py-1.5 rounded-md bg-[#ea580c] text-white font-medium hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
                  title={!payable ? "Available after admin approves" : "Pay now"}
                >
                  {!payable ? "Awaiting approval" : "Pay now"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <Dialog
        open={!!active}
        onOpenChange={(open) => {
          if (!open) {
            const closingId = active?.id;
            setActive(null);
            void pollUntilCleared(closingId);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Complete payment</DialogTitle>
            <DialogDescription>
              Pay the balance for your approved booking.
            </DialogDescription>
          </DialogHeader>
          {active && (
            <BookingPaymentCheckout
              bookingId={active.id}
              userId={user?.id ?? userId}
              email={user?.email ?? undefined}
              title={active.title}
              amount={Number(active.total_amount || 0) + Number(active.overage_charge || 0)}
              onPaid={async () => {
                const closingId = active.id;
                setActive(null);
                toast.success("Payment received — finalizing your booking…");
                if (typeof window !== "undefined") {
                  window.dispatchEvent(
                    new CustomEvent("booking-paid", { detail: { bookingId: closingId } }),
                  );
                }
                void pollUntilCleared(closingId);
              }}

            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}


function BookingPaymentCheckout({
  bookingId,
  userId,
  email,
  title,
  amount,
  onPaid,
}: {
  bookingId: string;
  userId: string;
  email?: string;
  title: string;
  amount: number;
  onPaid?: () => void;
}) {
  const verifyFn = useServerFn(verifyBookingPayment);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fetchClientSecret = async () => {
    try {
      const result = await createBookingCheckout({
        data: {
          bookingId,
          amountInCents: Math.round(amount * 100),
          description: title || "Space booking",
          customerEmail: email,
          userId,
          returnUrl: `${window.location.origin}/dashboard?tab=payments&booking_payment=success&session_id={CHECKOUT_SESSION_ID}`,
          environment: getStripeEnvironment(),
        },
      });
      setSessionId(result.sessionId);
      sessionStorage.setItem("bookingCheckoutSessionId", result.sessionId);
      return result.clientSecret;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[BookingPaymentCheckout] fetchClientSecret failed", err);
      setError(message);
      // Re-throw so Stripe's provider stops trying to mount the iframe.
      throw err;
    }
  };
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
        <p className="font-medium text-foreground">Unable to start checkout</p>
        <p className="text-sm text-muted-foreground break-words">{error}</p>
        <button
          onClick={() => { setError(null); setAttempt((n) => n + 1); }}
          className="text-xs px-3 py-1.5 rounded-md border border-input bg-background hover:bg-accent"
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <div id="booking-payment-checkout" key={attempt}>
      <EmbeddedCheckoutProvider
        stripe={getStripe()}
        options={{
          fetchClientSecret,
          onComplete: () => {
            const targetSessionId =
              sessionStorage.getItem("bookingCheckoutSessionId") ?? sessionId ?? "";
            // Fire verification directly so the booking flips to confirmed
            // even though we're not doing a full redirect/reload.
            if (targetSessionId) {
              void verifyFn({
                data: { sessionId: targetSessionId, environment: getStripeEnvironment() },
              }).catch((err) => {
                console.error("verifyBookingPayment (embedded onComplete) failed", err);
              });
            }
            // Close the dialog and refresh the pending-payment list.
            onPaid?.();
          },
        }}
      >
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    </div>
  );
}
