import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { CreditCard, Receipt, Calendar, DollarSign, Activity, AlertTriangle } from "lucide-react";

type SubStatus = "active" | "past_due" | "renewing" | "canceled" | "suspended" | "trialing";

interface Subscription {
  id: string;
  status: SubStatus;
  billing_interval: "monthly" | "annual";
  price_amount: number;
  currency: string;
  current_period_start: string;
  current_period_end: string;
  next_renewal_at: string;
  canceled_at: string | null;
  paused_at: string | null;
}

interface Invoice {
  id: string;
  invoice_number: string;
  status: string;
  amount_due: number;
  amount_paid: number;
  currency: string;
  period_start: string | null;
  period_end: string | null;
  issued_at: string;
  paid_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
}

interface BillingEvent {
  id: string;
  event_type: string;
  amount: number | null;
  currency: string | null;
  notes: string | null;
  created_at: string;
}

const fmt = (n: number, c = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(n || 0);

const fmtDate = (s: string | null) =>
  s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

const statusColor: Record<string, string> = {
  active: "bg-emerald-100 text-emerald-700 border-emerald-200",
  renewing: "bg-blue-100 text-blue-700 border-blue-200",
  past_due: "bg-amber-100 text-amber-700 border-amber-200",
  suspended: "bg-red-100 text-red-700 border-red-200",
  canceled: "bg-slate-100 text-slate-700 border-slate-200",
  trialing: "bg-violet-100 text-violet-700 border-violet-200",
  paid: "bg-emerald-100 text-emerald-700 border-emerald-200",
  open: "bg-blue-100 text-blue-700 border-blue-200",
  failed: "bg-red-100 text-red-700 border-red-200",
  refunded: "bg-slate-100 text-slate-700 border-slate-200",
  void: "bg-slate-100 text-slate-500 border-slate-200",
};

export function BillingTab() {
  const { tenant } = useTenant();
  const businessId = tenant.business_id;

  const [loading, setLoading] = useState(true);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [events, setEvents] = useState<BillingEvent[]>([]);

  useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [s, i, e] = await Promise.all([
        supabase
          .from("subscriptions")
          .select(
            "id,status,billing_interval,price_amount,currency,current_period_start,current_period_end,next_renewal_at,canceled_at,paused_at",
          )
          .eq("business_id", businessId)
          .maybeSingle(),
        supabase
          .from("invoices")
          .select(
            "id,invoice_number,status,amount_due,amount_paid,currency,period_start,period_end,issued_at,paid_at,failed_at,failure_reason",
          )
          .eq("business_id", businessId)
          .order("issued_at", { ascending: false })
          .limit(50),
        supabase
          .from("billing_events")
          .select("id,event_type,amount,currency,notes,created_at")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(30),
      ]);
      if (cancelled) return;
      setSub((s.data as Subscription) ?? null);
      setInvoices((i.data as Invoice[]) ?? []);
      setEvents((e.data as BillingEvent[]) ?? []);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  if (loading) {
    return <div className="py-20 text-center text-sm text-muted-foreground">Loading billing…</div>;
  }

  const hasFailed = invoices.some((i) => i.status === "failed");
  const totalPaid = invoices
    .filter((i) => i.status === "paid")
    .reduce((sum, i) => sum + Number(i.amount_paid || 0), 0);

  return (
    <div className="space-y-6">
      {hasFailed && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="h-5 w-5 text-amber-600 mt-0.5" />
          <div className="text-sm">
            <div className="font-medium text-amber-900">Payment issue</div>
            <div className="text-amber-800">
              One or more invoices failed. Contact your platform administrator to update the payment method.
            </div>
          </div>
        </div>
      )}

      {/* Subscription overview */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <StatCard
          label="Plan Status"
          value={sub ? sub.status.replace("_", " ") : "None"}
          Icon={Activity}
          badgeClass={sub ? statusColor[sub.status] ?? "" : ""}
        />
        <StatCard
          label="Recurring Charge"
          value={sub ? `${fmt(sub.price_amount, sub.currency)} / ${sub.billing_interval === "annual" ? "yr" : "mo"}` : "—"}
          Icon={DollarSign}
        />
        <StatCard
          label="Next Renewal"
          value={sub ? fmtDate(sub.next_renewal_at) : "—"}
          Icon={Calendar}
        />
        <StatCard
          label="Total Paid"
          value={fmt(totalPaid, sub?.currency ?? "USD")}
          Icon={Receipt}
        />
      </div>

      {sub && (
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-base font-semibold">Current Subscription</h3>
                <p className="text-xs text-muted-foreground">
                  Managed by your platform administrator.
                </p>
              </div>
              <Badge variant="outline" className={statusColor[sub.status]}>
                {sub.status.replace("_", " ")}
              </Badge>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <Field label="Interval" value={sub.billing_interval === "annual" ? "Annual" : "Monthly"} />
              <Field label="Amount" value={fmt(sub.price_amount, sub.currency)} />
              <Field label="Period Start" value={fmtDate(sub.current_period_start)} />
              <Field label="Period End" value={fmtDate(sub.current_period_end)} />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Invoices */}
      <Card>
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Receipt className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-base font-semibold">Invoice History</h3>
          </div>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No invoices yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Issued</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-b last:border-0">
                      <td className="py-2.5 pr-3 font-mono text-xs">{inv.invoice_number}</td>
                      <td className="py-2.5 pr-3">{fmtDate(inv.issued_at)}</td>
                      <td className="py-2.5 pr-3 text-xs text-muted-foreground">
                        {fmtDate(inv.period_start)} → {fmtDate(inv.period_end)}
                      </td>
                      <td className="py-2.5 pr-3 font-medium">
                        {fmt(inv.amount_paid || inv.amount_due, inv.currency)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant="outline" className={statusColor[inv.status] ?? ""}>
                          {inv.status}
                        </Badge>
                        {inv.failure_reason && (
                          <div className="text-xs text-red-600 mt-1">{inv.failure_reason}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Timeline */}
      <Card>
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Activity className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-base font-semibold">Billing Activity</h3>
          </div>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No billing activity yet.</p>
          ) : (
            <div className="space-y-3">
              {events.map((ev) => (
                <div key={ev.id} className="flex items-start gap-3 text-sm">
                  <div className="h-2 w-2 rounded-full bg-blue-500 mt-2 shrink-0" />
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{ev.event_type.replace(/_/g, " ")}</span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(ev.created_at).toLocaleString()}
                      </span>
                    </div>
                    {ev.notes && <div className="text-xs text-muted-foreground mt-0.5">{ev.notes}</div>}
                    {ev.amount != null && Number(ev.amount) !== 0 && (
                      <div className="text-xs mt-0.5">{fmt(Number(ev.amount), ev.currency ?? "USD")}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  label,
  value,
  Icon,
  badgeClass,
}: {
  label: string;
  value: string;
  Icon: typeof CreditCard;
  badgeClass?: string;
}) {
  return (
    <div className="border border-border/60 rounded-xl p-4 bg-white">
      <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <div className={`text-lg font-semibold capitalize ${badgeClass ? "" : ""}`}>{value}</div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}
