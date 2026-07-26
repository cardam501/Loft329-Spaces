import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DollarSign, TrendingUp, Building2, Receipt } from "lucide-react";

export const Route = createFileRoute("/platform/revenue")({
  component: RevenuePage,
  head: () => ({
    meta: [
      { title: "Revenue & Ownership — Super Admin" },
      { name: "description", content: "Platform-wide revenue and financial ownership reports." },
    ],
  }),
});

interface Invoice {
  id: string;
  business_id: string;
  status: string;
  amount_paid: number | null;
  amount_due: number | null;
  amount_refunded: number | null;
  currency: string | null;
  paid_at: string | null;
  issued_at: string | null;
}

interface Sub {
  id: string;
  business_id: string;
  status: string;
  billing_interval: string | null;
  price_amount: number | null;
}

interface Biz { id: string; name: string; slug: string; status: string; }

const fmt = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

function RevenuePage() {
  const q = useQuery({
    queryKey: ["platform-revenue"],
    queryFn: async () => {
      const [inv, subs, biz] = await Promise.all([
        supabase.from("invoices").select("id,business_id,status,amount_paid,amount_due,amount_refunded,currency,paid_at,issued_at"),
        supabase.from("subscriptions").select("id,business_id,status,billing_interval,price_amount"),
        supabase.from("businesses").select("id,name,slug,status"),
      ]);
      if (inv.error) throw inv.error;
      if (subs.error) throw subs.error;
      if (biz.error) throw biz.error;
      return {
        invoices: (inv.data ?? []) as Invoice[],
        subs: (subs.data ?? []) as Sub[],
        biz: (biz.data ?? []) as Biz[],
      };
    },
  });

  const data = q.data;

  const summary = useMemo(() => {
    if (!data) return null;
    const bizMap = new Map(data.biz.map((b) => [b.id, b]));
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    let mrr = 0;
    for (const s of data.subs) {
      if (s.status !== "active") continue;
      const amt = Number(s.price_amount ?? 0);
      mrr += s.billing_interval === "annual" ? amt / 12 : amt;
    }

    let paidTotal = 0;
    let refundedTotal = 0;
    let outstanding = 0;
    let paidThisMonth = 0;
    const perBiz = new Map<string, { paid: number; outstanding: number; refunded: number; count: number }>();
    for (const i of data.invoices) {
      const paid = Number(i.amount_paid ?? 0);
      const due = Number(i.amount_due ?? 0);
      const refunded = Number(i.amount_refunded ?? 0);
      paidTotal += paid;
      refundedTotal += refunded;
      if (i.status !== "paid" && i.status !== "refunded" && i.status !== "voided") {
        outstanding += Math.max(due - paid, 0);
      }
      if (i.paid_at && new Date(i.paid_at) >= monthStart) paidThisMonth += paid;
      const cur = perBiz.get(i.business_id) ?? { paid: 0, outstanding: 0, refunded: 0, count: 0 };
      cur.paid += paid;
      cur.refunded += refunded;
      if (i.status !== "paid" && i.status !== "refunded" && i.status !== "voided") {
        cur.outstanding += Math.max(due - paid, 0);
      }
      cur.count += 1;
      perBiz.set(i.business_id, cur);
    }

    const rows = Array.from(perBiz.entries())
      .map(([id, v]) => ({ biz: bizMap.get(id), ...v }))
      .filter((r) => r.biz)
      .sort((a, b) => b.paid - a.paid);

    return { mrr, arr: mrr * 12, paidTotal, refundedTotal, outstanding, paidThisMonth, rows };
  }, [data]);

  return (
    <div className="p-4 md:p-8 space-y-6">
      <header>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <DollarSign className="h-5 w-5" /> Revenue & Ownership
        </h1>
        <p className="text-sm text-muted-foreground">Platform-wide financial view across every tenant.</p>
      </header>

      {q.isLoading || !summary ? (
        <div className="text-muted-foreground">Loading…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat icon={<TrendingUp className="h-4 w-4" />} label="MRR" value={fmt(summary.mrr)} />
            <Stat icon={<TrendingUp className="h-4 w-4" />} label="ARR" value={fmt(summary.arr)} />
            <Stat icon={<Receipt className="h-4 w-4" />} label="Paid this month" value={fmt(summary.paidThisMonth)} />
            <Stat icon={<DollarSign className="h-4 w-4" />} label="Outstanding" value={fmt(summary.outstanding)} />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Stat label="Lifetime paid" value={fmt(summary.paidTotal)} />
            <Stat label="Refunded" value={fmt(summary.refundedTotal)} />
            <Stat label="Active tenants" value={String(data!.biz.filter((b) => b.status === "Active").length)} />
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-left">Business</th>
                      <th className="px-4 py-3 text-left">Status</th>
                      <th className="px-4 py-3 text-right">Invoices</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Outstanding</th>
                      <th className="px-4 py-3 text-right">Refunded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.rows.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No invoices yet.</td></tr>
                    ) : (
                      summary.rows.map((r) => (
                        <tr key={r.biz!.id} className="border-t">
                          <td className="px-4 py-3">
                            <div className="font-medium flex items-center gap-2">
                              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                              {r.biz!.name}
                            </div>
                            <div className="text-xs text-muted-foreground">{r.biz!.slug}</div>
                          </td>
                          <td className="px-4 py-3"><Badge variant="outline">{r.biz!.status}</Badge></td>
                          <td className="px-4 py-3 text-right">{r.count}</td>
                          <td className="px-4 py-3 text-right font-medium">{fmt(r.paid)}</td>
                          <td className="px-4 py-3 text-right">
                            {r.outstanding > 0
                              ? <span className="text-destructive font-medium">{fmt(r.outstanding)}</span>
                              : <span className="text-muted-foreground">—</span>}
                          </td>
                          <td className="px-4 py-3 text-right text-muted-foreground">{fmt(r.refunded)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Stat({ icon, label, value }: { icon?: React.ReactNode; label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground flex items-center gap-1.5">
          {icon}{label}
        </div>
        <div className="text-xl font-semibold mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}
