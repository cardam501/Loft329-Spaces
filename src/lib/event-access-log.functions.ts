import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type EventAccessAction =
  | "view_price"
  | "view_restricted"
  | "view_member_price"
  | "view_nonmember_price"
  | "purchase_free"
  | "purchase_paid";

type Input = {
  eventId: string;
  action: EventAccessAction | string;
  viewerRole?: string | null;
  effectivePrice?: number | null;
  currency?: string | null;
  source?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Records an event access event (price view / ticket purchase) for the
 * signed-in user. Surface in admin via the Event Access Log tab.
 */
export const logEventAccessServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: Input) => {
    if (!input?.eventId) throw new Error("eventId required");
    if (!input?.action) throw new Error("action required");
    return {
      eventId: input.eventId,
      action: String(input.action).slice(0, 64),
      viewerRole: input.viewerRole ?? null,
      effectivePrice: input.effectivePrice ?? null,
      currency: input.currency ?? "USD",
      source: input.source ?? null,
      metadata: input.metadata ?? {},
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context as { supabase: any; userId: string };
    const { error } = await supabase.from("event_access_log").insert({
      event_id: data.eventId,
      user_id: userId,
      action: data.action,
      viewer_role: data.viewerRole,
      effective_price: data.effectivePrice,
      currency: data.currency,
      source: data.source,
      metadata: data.metadata,
    } as never);
    if (error) {
      console.error("[event_access_log_fail]", error, data);
      throw new Error(error.message);
    }
    return { ok: true };
  });
