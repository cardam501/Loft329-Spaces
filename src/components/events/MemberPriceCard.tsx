// Member-tier pricing display for a single event ticket card.
// Wraps resolveEventPrice() so EventsTab and the event landing page render
// the right price for the viewing user instantly, and logs the view to the
// event access audit log so admins can see who saw what.

import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Lock, Sparkles } from "lucide-react";
import { resolveEventPrice, type PricingEvent } from "@/lib/availability";
import { useAuth } from "@/lib/auth-context";
import { logEventAccessOnce } from "@/lib/event-access-log";

export function MemberPriceCard({
  event,
  eventId,
  viewerRoles,
  source,
}: {
  event: PricingEvent;
  eventId?: string;
  viewerRoles: string[] | null | undefined;
  source?: string;
}) {
  const view = resolveEventPrice(event, viewerRoles);
  const { user } = useAuth();

  useEffect(() => {
    if (!user?.id || !eventId) return;
    const action = view.restricted
      ? "view_restricted"
      : view.isMember
        ? "view_member_price"
        : "view_nonmember_price";
    logEventAccessOnce(`${user.id}:${eventId}:${action}`, {
      eventId,
      action,
      viewerRole: (viewerRoles ?? [])[0] ?? null,
      effectivePrice: view.effective ?? null,
      source: source ?? "member_price_card",
      metadata: { roles: viewerRoles ?? [], restricted: view.restricted },
    });
  }, [user?.id, eventId, view.restricted, view.isMember, view.effective, viewerRoles, source]);



  if (view.restricted) {
    return (
      <div
        data-testid="event-price-restricted"
        className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 space-y-1"
      >
        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-sm font-medium">
          <Lock className="h-4 w-4" /> Members only
        </div>
        <p className="text-xs text-muted-foreground">
          This event is open to active members.
          {view.teaser ? <> {view.teaser.label} <strong>${view.teaser.amount.toFixed(2)}</strong>.</> : null}
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="event-price-card"
      data-effective={view.effective ?? ""}
      data-is-member={view.isMember ? "true" : "false"}
      className="flex items-center justify-between gap-3"
    >
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight">
          {view.effective == null || view.effective === 0 ? "Free" : `$${view.effective.toFixed(2)}`}
        </span>
        {view.isMember ? (
          <Badge variant="secondary" className="gap-1">
            <Sparkles className="h-3 w-3" /> Member price
          </Badge>
        ) : null}
      </div>
      {view.teaser ? (
        <span className="text-xs text-muted-foreground">
          {view.teaser.label}{" "}
          <strong className="text-foreground">${view.teaser.amount.toFixed(2)}</strong>
        </span>
      ) : null}
    </div>
  );
}
