import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { UnifiedScheduler } from "@/components/scheduling/UnifiedScheduler";
import { isSlotAvailable, describeBlock, type BookingSlot, type SpaceNode } from "@/lib/availability";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";

export const Route = createFileRoute("/scheduler")({
  component: () => (
    <BusinessStatusGuard>
      <SchedulerPage />
    </BusinessStatusGuard>
  ),
});

function SchedulerPage() {
  const { user, loading } = useAuth();
  const [spaces, setSpaces] = useState<SpaceNode[]>([]);
  const [bookings, setBookings] = useState<BookingSlot[]>([]);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setBusy(true);
      const [sRes, bRes] = await Promise.all([
        supabase.from("spaces").select("id,name,parent_space_id,is_container").order("display_order"),
        supabase
          .from("bookings")
          .select("id,space_id,start_time,end_time,status,title,user_id")
          .in("status", ["confirmed", "awaiting_payment", "pending"])
          .gte("end_time", new Date(Date.now() - 86400_000).toISOString()),
      ]);
      if (cancelled) return;
      setSpaces((sRes.data as SpaceNode[]) ?? []);
      setBookings((bRes.data as BookingSlot[]) ?? []);
      setBusy(false);
    })();
    return () => { cancelled = true; };
  }, []);

  if (loading) return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card><CardContent className="p-6 text-center space-y-2">
          <p>Sign in to view the scheduler.</p>
          <Link to="/auth" className="text-primary underline">Sign in</Link>
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted/20">
      <div className="max-w-7xl mx-auto p-3 sm:p-6 space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Unified Scheduler</h1>
          <p className="text-sm text-muted-foreground">
            Hierarchy-aware availability: bookings on parent spaces block their children, and vice versa.
          </p>
        </div>
        {busy ? (
          <Card><CardContent className="p-12 text-center text-muted-foreground">Loading schedule…</CardContent></Card>
        ) : (
          <UnifiedScheduler
            spaces={spaces}
            bookings={bookings}
            onSelectSlot={(spaceId, start) => {
              const end = new Date(start.getTime() + 60 * 60_000);
              const check = isSlotAvailable(spaceId, start, end, bookings, spaces);
              const spaceName = spaces.find((s) => s.id === spaceId)?.name ?? spaceId;
              if (!check.available) {
                toast.error("Space conflict — cannot reserve", {
                  description: check.conflicts.slice(0, 2).map(describeBlock).join(" · "),
                });
                return;
              }
              toast.info(`Open booking for ${spaceName} at ${start.toLocaleString()}`);
            }}
          />

        )}
        <Legend />
      </div>
    </div>
  );
}

function Legend() {
  return (
    <Card>
      <CardContent className="p-4 flex flex-wrap gap-4 text-xs">
        <Item color="bg-primary" label="Direct booking on this space" />
        <Item
          label="Blocked by parent reservation"
          style="bg-amber-500/20 border border-amber-500/60 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(245,158,11,0.18)_4px,rgba(245,158,11,0.18)_8px)]"
        />
        <Item
          label="Blocked by child reservation"
          style="bg-sky-500/15 border border-sky-500/50 bg-[repeating-linear-gradient(-45deg,transparent,transparent_4px,rgba(14,165,233,0.15)_4px,rgba(14,165,233,0.15)_8px)]"
        />
      </CardContent>
    </Card>
  );
}

function Item({ color, label, style }: { color?: string; label: string; style?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`h-4 w-6 rounded ${color ?? ""} ${style ?? ""}`} />
      <span>{label}</span>
    </div>
  );
}
