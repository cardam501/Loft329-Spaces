import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Mail, Check, AlertCircle } from "lucide-react";

const ACTIONS: { key: string; label: string; template: string }[] = [
  { key: "booking_created", label: "Booking created", template: "booking_created" },
  { key: "booking_confirmed", label: "Booking confirmed", template: "booking_confirmed" },
  { key: "booking_cancelled", label: "Booking cancelled", template: "booking_cancelled" },
  { key: "ticket_purchased", label: "Ticket purchased", template: "ticket_purchased" },
  { key: "membership_purchased", label: "Membership purchased", template: "membership_purchased" },
  { key: "membership_cancelled", label: "Membership cancelled/suspended", template: "membership_cancelled" },
  { key: "event_updated", label: "Event updated", template: "event_updated" },
  { key: "event_cancelled", label: "Event cancelled", template: "event_updated" },
  { key: "message_received", label: "New message", template: "message_received" },
];

type Stat = { last_at: string | null; count: number; dispatched: number };

export function EmailTemplateMap() {
  const [stats, setStats] = useState<Record<string, Stat>>({});

  useEffect(() => { void load(); }, []);

  async function load() {
    const { data } = await supabase
      .from("notifications")
      .select("source_action,created_at,email_dispatched_at")
      .not("source_action", "is", null)
      .order("created_at", { ascending: false })
      .limit(1000);
    const acc: Record<string, Stat> = {};
    for (const r of (data ?? []) as { source_action: string; created_at: string; email_dispatched_at: string | null }[]) {
      const s = acc[r.source_action] ?? { last_at: null, count: 0, dispatched: 0 };
      s.count += 1;
      if (r.email_dispatched_at) s.dispatched += 1;
      if (!s.last_at || r.created_at > s.last_at) s.last_at = r.created_at;
      acc[r.source_action] = s;
    }
    setStats(acc);
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base flex items-center gap-2">
        <Mail className="h-4 w-4" /> Email template trigger map
      </CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {ACTIONS.map((a) => {
          const s = stats[a.key];
          const wired = Boolean(s);
          return (
            <div key={a.key} className="flex items-center justify-between gap-2 border-b pb-2">
              <div>
                <div className="text-sm font-medium">{a.label}</div>
                <div className="text-xs text-muted-foreground">template: <code>{a.template}</code></div>
              </div>
              <div className="text-right text-xs">
                <Badge variant="outline" className={wired ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}>
                  {wired ? <><Check className="h-3 w-3 mr-1" /> wired</> : <><AlertCircle className="h-3 w-3 mr-1" /> no events</>}
                </Badge>
                {s ? (
                  <div className="mt-1 text-muted-foreground">
                    {s.count} sent · {s.dispatched} emailed
                    <br />last: {new Date(s.last_at!).toLocaleString()}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
