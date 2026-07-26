import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DollarSign,
  Receipt,
  AlertTriangle,
  Users,
  RefreshCw,
  Ban,
  Pause,
  Play,
  Undo2,
  ChevronRight,
  Activity,
} from "lucide-react";
import { toast } from "sonner";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/platform/billing")({
  component: BillingDashboard,
});

type SubStatus = "active" | "past_due" | "renewing" | "canceled" | "suspended" | "trialing";
type InvoiceStatus =
  | "draft"
  | "open"
  | "paid"
  | "failed"
  | "refunded"
  | "partially_refunded"
  | "void"
  | "uncollectible";

interface SubRow {
  id: string;
  business_id: string;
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

interface InvoiceRow {
  id: string;
  business_id: string;
  subscription_id: string | null;
  invoice_number: string;
  status: InvoiceStatus;
  amount_due: number;
  amount_paid: number;
  amount_refunded: number;
  currency: string;
  issued_at: string;
  due_at: string | null;
  paid_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  retry_count: number;
}

interface BizLite {
  id: string;
  name: string;
  slug: string;
}

interface EventRow {
  id: string;
  business_id: string;
  event_type: string;
  amount: number | null;
  currency: string | null;
  notes: string | null;
  created_at: string;
}

function money(v: number | null | undefined, currency = "USD") {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(v));
}

const STATUS_STYLES: Record<SubStatus, string> = {
  active: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  past_due: "bg-rose-500/15 text-rose-600 border-rose-500/30",
  renewing: "bg-sky-500/15 text-sky-600 border-sky-500/30",
  canceled: "bg-muted text-muted-foreground border-border",
  suspended: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  trialing: "bg-violet-500/15 text-violet-600 border-violet-500/30",
};

const INVOICE_STYLES: Record<InvoiceStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  open: "bg-sky-500/15 text-sky-600",
  paid: "bg-emerald-500/15 text-emerald-600",
  failed: "bg-rose-500/15 text-rose-600",
  refunded: "bg-amber-500/15 text-amber-600",
  partially_refunded: "bg-amber-500/15 text-amber-600",
  void: "bg-muted text-muted-foreground",
  uncollectible: "bg-rose-500/15 text-rose-600",
};

function BillingDashboard() {
  const qc = useQueryClient();

  const subsQ = useQuery({
    queryKey: ["platform-subscriptions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscriptions")
        .select("*")
        .order("next_renewal_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as SubRow[];
    },
  });

  const invoicesQ = useQuery({
    queryKey: ["platform-invoices"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select("*")
        .order("issued_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as InvoiceRow[];
    },
  });

  const bizQ = useQuery({
    queryKey: ["platform-billing-businesses"],
    queryFn: async () => {
      const { data, error } = await supabase.from("businesses").select("id, name, slug");
      if (error) throw error;
      return (data ?? []) as BizLite[];
    },
  });

  const eventsQ = useQuery({
    queryKey: ["platform-billing-events"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_events")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as EventRow[];
    },
  });

  const bizById = useMemo(
    () => new Map((bizQ.data ?? []).map((b) => [b.id, b])),
    [bizQ.data],
  );

  const subs = subsQ.data ?? [];
  const invoices = invoicesQ.data ?? [];
  const events = eventsQ.data ?? [];

  const stats = useMemo(() => {
    const mrr = subs
      .filter((s) => s.status === "active" || s.status === "renewing" || s.status === "trialing")
      .reduce(
        (sum, s) =>
          sum + (s.billing_interval === "annual" ? Number(s.price_amount) / 12 : Number(s.price_amount)),
        0,
      );
    const activeCount = subs.filter((s) => s.status === "active").length;
    const pastDueCount = subs.filter((s) => s.status === "past_due").length;
    const canceledCount = subs.filter((s) => s.status === "canceled").length;
    const totalCollected = invoices
      .filter((i) => i.status === "paid")
      .reduce((sum, i) => sum + Number(i.amount_paid), 0);
    const totalRefunded = invoices.reduce((sum, i) => sum + Number(i.amount_refunded), 0);
    const failedCount = invoices.filter((i) => i.status === "failed").length;
    return { mrr, activeCount, pastDueCount, canceledCount, totalCollected, totalRefunded, failedCount };
  }, [subs, invoices]);

  const failedInvoices = invoices.filter((i) => i.status === "failed");

  const [manualOpen, setManualOpen] = useState(false);
  const [manualSub, setManualSub] = useState<SubRow | null>(null);
  const [manualMode, setManualMode] = useState<
    "cancel" | "pause" | "resume" | "renew" | "refund" | null
  >(null);

  const openAction = (sub: SubRow, mode: NonNullable<typeof manualMode>) => {
    setManualSub(sub);
    setManualMode(mode);
    setManualOpen(true);
  };

  const refetchAll = () => {
    qc.invalidateQueries({ queryKey: ["platform-subscriptions"] });
    qc.invalidateQueries({ queryKey: ["platform-invoices"] });
    qc.invalidateQueries({ queryKey: ["platform-billing-events"] });
  };

  const retryInvoice = async (inv: InvoiceRow) => {
    try {
      const { error } = await supabase
        .from("invoices")
        .update({
          retry_count: inv.retry_count + 1,
          last_retry_at: new Date().toISOString(),
          status: "open",
          failed_at: null,
        } as never)
        .eq("id", inv.id);
      if (error) throw error;
      await supabase.from("billing_events").insert({
        business_id: inv.business_id,
        invoice_id: inv.id,
        event_type: "payment_retry",
        amount: inv.amount_due,
        currency: inv.currency,
        notes: `Retry #${inv.retry_count + 1} queued`,
      } as never);
      toast.success("Retry queued and invoice re-opened");
      refetchAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Retry failed");
    }
  };

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Receipt className="w-6 h-6 text-primary" /> Billing & Invoices
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Platform-wide revenue, subscriptions, and payment lifecycle management.
        </p>
      </div>

      {/* Failed payment banner */}
      {failedInvoices.length > 0 && (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-500 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <div className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                {failedInvoices.length} failed{" "}
                {failedInvoices.length === 1 ? "payment needs" : "payments need"} attention
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Review the Invoices tab below to retry, refund, or contact affected tenants.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={DollarSign} label="MRR" value={money(stats.mrr)} color="#10b981" />
        <StatCard icon={Users} label="Active subs" value={stats.activeCount} color="#6366f1" />
        <StatCard icon={AlertTriangle} label="Past due" value={stats.pastDueCount} color="#f43f5e" />
        <StatCard icon={Receipt} label="Collected" value={money(stats.totalCollected)} color="#0ea5e9" />
      </div>

      <Tabs defaultValue="subscriptions">
        <TabsList>
          <TabsTrigger value="subscriptions">Subscriptions</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="events">Activity Log</TabsTrigger>
        </TabsList>

        {/* Subscriptions */}
        <TabsContent value="subscriptions" className="mt-4">
          <Card className="border-border/60">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-3">Business</th>
                      <th className="text-left px-4 py-3">Status</th>
                      <th className="text-left px-4 py-3">Interval</th>
                      <th className="text-right px-4 py-3">Price</th>
                      <th className="text-left px-4 py-3">Next renewal</th>
                      <th className="text-right px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                          No subscriptions yet.
                        </td>
                      </tr>
                    )}
                    {subs.map((s) => {
                      const biz = bizById.get(s.business_id);
                      return (
                        <tr key={s.id} className="border-t hover:bg-muted/30">
                          <td className="px-4 py-3">
                            {biz ? (
                              <Link
                                to="/platform/businesses/$slug"
                                params={{ slug: biz.slug }}
                                className="font-medium hover:underline flex items-center gap-1"
                              >
                                {biz.name}
                                <ChevronRight className="w-3 h-3" />
                              </Link>
                            ) : (
                              <span className="text-muted-foreground">Unknown</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className={cn("text-[11px]", STATUS_STYLES[s.status])}>
                              {s.status.replace("_", " ")}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 capitalize">{s.billing_interval}</td>
                          <td className="px-4 py-3 text-right font-medium">
                            {money(s.price_amount, s.currency)}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {new Date(s.next_renewal_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1 justify-end flex-wrap">
                              {s.status !== "canceled" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs"
                                  onClick={() => openAction(s, "renew")}
                                >
                                  <RefreshCw className="w-3 h-3 mr-1" /> Renew
                                </Button>
                              )}
                              {s.status === "active" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs"
                                  onClick={() => openAction(s, "pause")}
                                >
                                  <Pause className="w-3 h-3 mr-1" /> Pause
                                </Button>
                              )}
                              {(s.status === "suspended" || s.status === "canceled") && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs text-emerald-600"
                                  onClick={() => openAction(s, "resume")}
                                >
                                  <Play className="w-3 h-3 mr-1" /> Resume
                                </Button>
                              )}
                              {s.status !== "canceled" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs text-rose-600"
                                  onClick={() => openAction(s, "cancel")}
                                >
                                  <Ban className="w-3 h-3 mr-1" /> Cancel
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Invoices */}
        <TabsContent value="invoices" className="mt-4">
          <Card className="border-border/60">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-3">Invoice</th>
                      <th className="text-left px-4 py-3">Business</th>
                      <th className="text-left px-4 py-3">Status</th>
                      <th className="text-right px-4 py-3">Amount</th>
                      <th className="text-left px-4 py-3">Issued</th>
                      <th className="text-right px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                          No invoices recorded yet.
                        </td>
                      </tr>
                    )}
                    {invoices.map((inv) => {
                      const biz = bizById.get(inv.business_id);
                      return (
                        <tr key={inv.id} className="border-t hover:bg-muted/30">
                          <td className="px-4 py-3 font-mono text-xs">{inv.invoice_number}</td>
                          <td className="px-4 py-3">{biz?.name ?? "—"}</td>
                          <td className="px-4 py-3">
                            <Badge className={cn("text-[10px]", INVOICE_STYLES[inv.status])} variant="outline">
                              {inv.status.replace("_", " ")}
                            </Badge>
                            {inv.retry_count > 0 && (
                              <span className="text-[10px] text-muted-foreground ml-1">
                                · {inv.retry_count} retries
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-medium">
                            {money(inv.amount_due, inv.currency)}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {new Date(inv.issued_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1 justify-end">
                              {inv.status === "failed" && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs"
                                  onClick={() => retryInvoice(inv)}
                                >
                                  <RefreshCw className="w-3 h-3 mr-1" /> Retry
                                </Button>
                              )}
                              {inv.status === "paid" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs text-amber-600"
                                  onClick={() => {
                                    const sub = subs.find((s) => s.id === inv.subscription_id);
                                    if (sub) openAction(sub, "refund");
                                    else toast.error("No subscription linked");
                                  }}
                                >
                                  <Undo2 className="w-3 h-3 mr-1" /> Refund
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Events */}
        <TabsContent value="events" className="mt-4">
          <Card className="border-border/60">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-3">When</th>
                      <th className="text-left px-4 py-3">Business</th>
                      <th className="text-left px-4 py-3">Event</th>
                      <th className="text-right px-4 py-3">Amount</th>
                      <th className="text-left px-4 py-3">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                          No billing activity yet.
                        </td>
                      </tr>
                    )}
                    {events.map((ev) => {
                      const biz = bizById.get(ev.business_id);
                      return (
                        <tr key={ev.id} className="border-t hover:bg-muted/30">
                          <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                            {new Date(ev.created_at).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">{biz?.name ?? "—"}</td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" className="text-[10px] capitalize">
                              <Activity className="w-3 h-3 mr-1" />
                              {ev.event_type.replace(/_/g, " ")}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {ev.amount != null ? money(ev.amount, ev.currency ?? "USD") : "—"}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {ev.notes ?? ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ManualActionDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        sub={manualSub}
        mode={manualMode}
        onDone={refetchAll}
      />
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  color: string;
}) {
  return (
    <Card className="border-border/60">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-2">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: `${color}18`, color }}
          >
            <Icon className="w-4 h-4" />
          </div>
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">
            {label}
          </span>
        </div>
        <div className="text-xl font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}

function ManualActionDialog({
  open,
  onOpenChange,
  sub,
  mode,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sub: SubRow | null;
  mode: "cancel" | "pause" | "resume" | "renew" | "refund" | null;
  onDone: () => void;
}) {
  const [notes, setNotes] = useState("");
  const [amount, setAmount] = useState("");
  const [interval, setIntervalVal] = useState<"monthly" | "annual">("monthly");
  const [busy, setBusy] = useState(false);

  if (!sub || !mode) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent />
      </Dialog>
    );
  }

  const title = {
    cancel: "Cancel subscription",
    pause: "Pause account",
    resume: "Resume subscription",
    renew: "Renew subscription",
    refund: "Issue refund",
  }[mode];

  const run = async () => {
    setBusy(true);
    try {
      if (mode === "cancel") {
        const { error } = await supabase
          .from("subscriptions")
          .update({
            status: "canceled",
            canceled_at: new Date().toISOString(),
            cancel_at: new Date().toISOString(),
          } as never)
          .eq("id", sub.id);
        if (error) throw error;
        await supabase.from("billing_events").insert({
          business_id: sub.business_id,
          subscription_id: sub.id,
          event_type: "subscription_canceled",
          notes: notes || "Canceled by platform admin",
        } as never);
      } else if (mode === "pause") {
        const { error } = await supabase
          .from("subscriptions")
          .update({
            status: "suspended",
            paused_at: new Date().toISOString(),
          } as never)
          .eq("id", sub.id);
        if (error) throw error;
        await supabase.from("billing_events").insert({
          business_id: sub.business_id,
          subscription_id: sub.id,
          event_type: "subscription_paused",
          notes: notes || "Paused by platform admin",
        } as never);
      } else if (mode === "resume") {
        const { error } = await supabase
          .from("subscriptions")
          .update({
            status: "active",
            paused_at: null,
            canceled_at: null,
            cancel_at: null,
          } as never)
          .eq("id", sub.id);
        if (error) throw error;
        await supabase.from("billing_events").insert({
          business_id: sub.business_id,
          subscription_id: sub.id,
          event_type: "subscription_reinstated",
          notes: notes || "Resumed by platform admin",
        } as never);
      } else if (mode === "renew") {
        const now = new Date();
        const next = new Date(now);
        if (interval === "annual") next.setFullYear(next.getFullYear() + 1);
        else next.setMonth(next.getMonth() + 1);
        const { error } = await supabase
          .from("subscriptions")
          .update({
            status: "active",
            billing_interval: interval,
            current_period_start: now.toISOString(),
            current_period_end: next.toISOString(),
            next_renewal_at: next.toISOString(),
          } as never)
          .eq("id", sub.id);
        if (error) throw error;
        await supabase.from("billing_events").insert({
          business_id: sub.business_id,
          subscription_id: sub.id,
          event_type: "subscription_renewed",
          amount: sub.price_amount,
          currency: sub.currency,
          notes: notes || `Manual ${interval} renewal`,
        } as never);
      } else if (mode === "refund") {
        const amt = Number(amount);
        if (!amt || amt <= 0) {
          toast.error("Enter a refund amount");
          setBusy(false);
          return;
        }
        await supabase.from("billing_events").insert({
          business_id: sub.business_id,
          subscription_id: sub.id,
          event_type: "refund_issued",
          amount: amt,
          currency: sub.currency,
          notes: notes || "Refund issued by platform admin",
        } as never);
      }
      toast.success(`${title} — done`);
      onDone();
      onOpenChange(false);
      setNotes("");
      setAmount("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            This action is logged in the billing activity feed and visible to the tenant admins.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {mode === "renew" && (
            <div className="grid gap-1.5">
              <Label>Billing interval</Label>
              <Select value={interval} onValueChange={(v) => setIntervalVal(v as "monthly" | "annual")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="annual">Annual</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {mode === "refund" && (
            <div className="grid gap-1.5">
              <Label>Refund amount ({sub.currency})</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>Notes (optional)</Label>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={run} disabled={busy}>
            {busy ? "Working…" : "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
