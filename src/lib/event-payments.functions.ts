import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createStripeClient, type StripeEnv } from "@/lib/stripe.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertModuleEnabled } from "@/lib/module-access";

// Build a human-readable billing description like:
//   "Yoga class · 2 paid tickets" / "Concert · 1 paid ticket"
// Falls back to a simple label if the lookup fails.
async function buildTicketBillingDescription(
  eventId: string,
  ticketId: string,
): Promise<string> {
  try {
    const [{ data: evt }, { data: tkt }] = await Promise.all([
      supabaseAdmin.from("events").select("title").eq("id", eventId).maybeSingle(),
      supabaseAdmin
        .from("event_tickets")
        .select("quantity, ticket_type")
        .eq("id", ticketId)
        .maybeSingle(),
    ]);
    const title = (evt as { title?: string } | null)?.title?.trim() || "Event";
    const qty = Math.max(1, Number((tkt as { quantity?: number } | null)?.quantity ?? 1));
    const type = (tkt as { ticket_type?: string } | null)?.ticket_type === "free" ? "free" : "paid";
    return `${title} · ${qty} ${type} ticket${qty === 1 ? "" : "s"}`;
  } catch {
    return "Event ticket";
  }
}

// Verify a Stripe checkout session for an event ticket and reconcile the
// ticket / billing / notifications if Stripe reports it as paid. Fallback for
// when the Stripe webhook hasn't fired yet. Safe to call repeatedly.
export const verifyTicketPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { sessionId: string; environment: StripeEnv }) => {
    if (!d.sessionId || typeof d.sessionId !== "string") throw new Error("Invalid sessionId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const stripe = createStripeClient(data.environment);
    const session = await stripe.checkout.sessions.retrieve(data.sessionId, {
      expand: ["payment_intent"],
    });
    const ticketId = session.metadata?.ticket_id ?? null;
    const eventId = session.metadata?.event_id ?? null;
    const metadataUserId = session.metadata?.user_id ?? null;
    if (!ticketId || !eventId) return { synced: false, reason: "no_ticket" as const };
    const paid = session.payment_status === "paid"
      || session.payment_status === "no_payment_required"
      || session.status === "complete";
    if (!paid) return { synced: false, reason: "not_paid" as const, payment_status: session.payment_status };
    if (metadataUserId && metadataUserId !== context.userId) {
      return { synced: false, reason: "user_mismatch" as const };
    }

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("id, user_id, status")
      .eq("id", ticketId)
      .maybeSingle();
    if (!ticket) return { synced: false, reason: "ticket_not_found" as const };
    const t = ticket as { id: string; user_id: string; status: string };
    if (t.user_id !== context.userId) return { synced: false, reason: "not_your_ticket" as const };

    const amount = Number(session.amount_total ?? 0) / 100;
    const paymentIntentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : (session.payment_intent as { id?: string } | null)?.id ?? null;
    const wasUnconfirmed = t.status !== "confirmed" && t.status !== "checked_in";

    if (wasUnconfirmed) {
      await supabaseAdmin
        .from("event_tickets")
        .update({
          status: "confirmed" as never,
          confirmed_at: new Date().toISOString() as never,
          amount_paid: amount as never,
          stripe_payment_intent_id: paymentIntentId as never,
        } as never)
        .eq("id", ticketId);
    }

    // Billing entry (idempotent — one row per user/event)
    const { data: existingBilling } = await supabaseAdmin
      .from("billing")
      .select("id")
      .eq("user_id", context.userId)
      .eq("event_id", eventId)
      .eq("type", "event")
      .maybeSingle();
    if (!existingBilling?.id) {
      const description = await buildTicketBillingDescription(eventId, ticketId);
      await supabaseAdmin.from("billing").insert({
        user_id: context.userId,
        amount,
        type: "event" as never,
        status: "completed" as never,
        description,
        event_id: eventId,
      } as never);
    }

    if (wasUnconfirmed) {
      await supabaseAdmin.from("notifications").insert({
        user_id: context.userId,
        title: "Ticket confirmed",
        message: "Your event ticket is confirmed.",
        type: "success",
        event_id: eventId,
      } as never);
      const { data: evt } = await supabaseAdmin
        .from("events").select("host_id, title").eq("id", eventId).maybeSingle();
      const e = evt as { host_id?: string; title?: string } | null;
      if (e?.host_id) {
        await supabaseAdmin.from("notifications").insert({
          user_id: e.host_id,
          title: "New ticket sale",
          message: `Ticket sold for ${e.title ?? "your event"}`,
          type: "success",
          event_id: eventId,
        } as never);
      }
    }

    return { synced: true, ticketId, eventId, amount };
  });

// Host / admin action: re-check Stripe for every still-pending ticket on an
// event that has a recorded stripe_session_id. Confirms paid ones (ticket
// status, billing row, notifications, ticket-count trigger) and reports any
// that are still genuinely unpaid. Safe to run repeatedly.
export const reconcilePendingTickets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { eventId: string; environment: StripeEnv }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;

    // Authorize: admin OR host/creator of this event
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    const isAdmin = !!roles?.length;
    const { data: evt } = await supabaseAdmin
      .from("events")
      .select("id, host_id, created_by, title")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!evt) throw new Error("Event not found");
    const e = evt as { id: string; host_id: string | null; created_by: string; title: string };
    if (!isAdmin && e.host_id !== userId && e.created_by !== userId) {
      throw new Error("Not authorized");
    }

    const { data: pending } = await supabaseAdmin
      .from("event_tickets")
      .select("id, user_id, status, stripe_session_id")
      .eq("event_id", data.eventId)
      .eq("status", "pending");

    const rows = (pending ?? []) as Array<{ id: string; user_id: string; status: string; stripe_session_id: string | null }>;
    let checked = 0;
    let confirmed = 0;
    let stillPending = 0;
    let missingSession = 0;
    const auditTickets: Array<{
      ticket_id: string;
      user_id: string;
      stripe_session_id: string | null;
      stripe_payment_intent_id?: string | null;
      outcome: "confirmed" | "still_pending" | "missing_session" | "error";
      amount?: number;
      error?: string;
    }> = [];

    const stripe = createStripeClient(data.environment);

    for (const t of rows) {
      if (!t.stripe_session_id) {
        missingSession += 1;
        auditTickets.push({ ticket_id: t.id, user_id: t.user_id, stripe_session_id: null, outcome: "missing_session" });
        continue;
      }
      checked += 1;
      try {
        const session = await stripe.checkout.sessions.retrieve(t.stripe_session_id, {
          expand: ["payment_intent"],
        });
        const paid = session.payment_status === "paid"
          || session.payment_status === "no_payment_required"
          || session.status === "complete";
        if (!paid) {
          stillPending += 1;
          auditTickets.push({ ticket_id: t.id, user_id: t.user_id, stripe_session_id: t.stripe_session_id, outcome: "still_pending" });
          continue;
        }

        const amount = Number(session.amount_total ?? 0) / 100;
        const paymentIntentId =
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : (session.payment_intent as { id?: string } | null)?.id ?? null;

        await supabaseAdmin
          .from("event_tickets")
          .update({
            status: "confirmed" as never,
            confirmed_at: new Date().toISOString() as never,
            amount_paid: amount as never,
            stripe_payment_intent_id: paymentIntentId as never,
          } as never)
          .eq("id", t.id);

        // Idempotent billing entry for the purchaser
        const { data: existingBilling } = await supabaseAdmin
          .from("billing")
          .select("id")
          .eq("user_id", t.user_id)
          .eq("event_id", data.eventId)
          .eq("type", "event")
          .maybeSingle();
        if (!existingBilling?.id) {
          const description = await buildTicketBillingDescription(data.eventId, t.id);
          await supabaseAdmin.from("billing").insert({
            user_id: t.user_id,
            amount,
            type: "event" as never,
            status: "completed" as never,
            description,
            event_id: data.eventId,
          } as never);
        }

        await supabaseAdmin.from("notifications").insert({
          user_id: t.user_id,
          title: "Ticket confirmed",
          message: "Your event ticket is confirmed.",
          type: "success",
          event_id: data.eventId,
        } as never);
        if (e.host_id) {
          await supabaseAdmin.from("notifications").insert({
            user_id: e.host_id,
            title: "New ticket sale",
            message: `Ticket sold for ${e.title}`,
            type: "success",
            event_id: data.eventId,
          } as never);
        }
        confirmed += 1;
        auditTickets.push({
          ticket_id: t.id,
          user_id: t.user_id,
          stripe_session_id: t.stripe_session_id,
          stripe_payment_intent_id: paymentIntentId,
          outcome: "confirmed",
          amount,
        });
        try {
          await supabaseAdmin.from("event_access_log").insert({
            event_id: data.eventId,
            user_id: t.user_id,
            action: "purchase_paid",
            effective_price: amount,
            source: "reconcilePendingTickets",
            metadata: {
              ticket_id: t.id,
              stripe_session_id: t.stripe_session_id,
              stripe_payment_intent_id: paymentIntentId,
              environment: data.environment,
            },
          } as never);
        } catch (err) {
          console.error("[event_access_log_fail] reconcilePendingTickets", err);
        }

      } catch (err) {
        console.error("reconcilePendingTickets: session lookup failed", t.stripe_session_id, err);
        stillPending += 1;
        auditTickets.push({
          ticket_id: t.id,
          user_id: t.user_id,
          stripe_session_id: t.stripe_session_id,
          outcome: "error",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Audit trail: record who ran reconciliation, which event, and per-ticket outcomes
    try {
      await supabaseAdmin.from("admin_audit_log").insert({
        admin_id: userId,
        action: "reconcile_pending_tickets",
        target_table: "event_tickets",
        target_id: data.eventId,
        reason: isAdmin ? "admin_reconcile" : "host_reconcile",
        metadata: {
          event_id: data.eventId,
          event_title: e.title,
          actor_role: isAdmin ? "admin" : "host",
          environment: data.environment,
          summary: { total: rows.length, checked, confirmed, stillPending, missingSession },
          tickets: auditTickets,
        },
      } as never);
    } catch (err) {
      console.error("reconcilePendingTickets: audit log insert failed", err);
    }

    return { checked, confirmed, stillPending, missingSession, total: rows.length };

  });


export const createEventTicketCheckout = createServerFn({ method: "POST" })
  .inputValidator((d: {
    eventId: string;
    userId: string;
    quantity?: number;
    customerEmail?: string;
    returnUrl: string;
    environment: StripeEnv;
  }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.eventId)) throw new Error("Invalid eventId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    const qty = Math.floor(d.quantity ?? 1);
    if (!Number.isFinite(qty) || qty < 1 || qty > 20) throw new Error("Quantity must be between 1 and 20");
    return { ...d, quantity: qty };
  })
  .handler(async ({ data }) => {
    // Load event
    const { data: evt } = await supabaseAdmin
      .from("events")
      .select("id, title, ticket_price, event_status, tickets_total, tickets_sold, capacity")
      .eq("id", data.eventId)
      .maybeSingle();
    if (!evt) throw new Error("Event not found");
    const e = evt as { id: string; title: string; ticket_price: number | null; event_status: string; tickets_total: number | null; tickets_sold: number | null; capacity: number };
    if (e.event_status === "cancelled") throw new Error("Event cancelled");
    const cap = e.tickets_total ?? e.capacity;
    const remaining = cap > 0 ? cap - (e.tickets_sold ?? 0) : Number.MAX_SAFE_INTEGER;
    if (remaining <= 0) throw new Error("Sold out");
    if (data.quantity > remaining) throw new Error(`Only ${remaining} ticket(s) remaining`);
    const price = Number(e.ticket_price ?? 0);
    if (price <= 0) throw new Error("Event is free — use claim flow");

    // Already has a ticket?
    const { data: existing } = await supabaseAdmin
      .from("event_tickets")
      .select("id, status")
      .eq("event_id", data.eventId)
      .eq("user_id", data.userId)
      .neq("status", "refunded")
      .neq("status", "cancelled")
      .maybeSingle();
    if (existing && (existing as { status: string }).status !== "pending") {
      throw new Error("You already have a ticket");
    }

    // Create or reuse a pending ticket row
    let ticketId: string;
    if (existing) {
      ticketId = (existing as { id: string }).id;
      await supabaseAdmin
        .from("event_tickets")
        .update({ quantity: data.quantity } as never)
        .eq("id", ticketId);
    } else {
      const { data: t, error } = await supabaseAdmin
        .from("event_tickets")
        .insert({
          event_id: data.eventId,
          user_id: data.userId,
          ticket_type: "paid",
          status: "pending",
          amount_paid: 0,
          quantity: data.quantity,
        } as never)
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      ticketId = (t as { id: string }).id;
    }

    const stripe = createStripeClient(data.environment);
    const session = await stripe.checkout.sessions.create({
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: { name: `Ticket: ${e.title}` },
          unit_amount: Math.round(price * 100),
        },
        quantity: data.quantity,
      }],
      mode: "payment",
      ui_mode: "embedded_page",
      // Full payment only — no buy-now-pay-later options.
      payment_method_types: ["card"],
      return_url: data.returnUrl,
      ...(data.customerEmail && { customer_email: data.customerEmail }),
      metadata: {
        kind: "event_ticket",
        event_id: data.eventId,
        user_id: data.userId,
        ticket_id: ticketId,
        quantity: String(data.quantity),
      },
      payment_intent_data: {
        metadata: {
          kind: "event_ticket",
          event_id: data.eventId,
          user_id: data.userId,
          ticket_id: ticketId,
          quantity: String(data.quantity),
        },
      },
    });

    await supabaseAdmin
      .from("event_tickets")
      .update({ stripe_session_id: session.id } as never)
      .eq("id", ticketId);

    if (!session.client_secret) throw new Error("No client_secret");
    return session.client_secret;
  });

// Attendee self-service: cancel own ticket. Paid + confirmed tickets are
// refunded through Stripe; free or still-pending tickets are simply cancelled.
export const cancelMyTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; environment: StripeEnv }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.ticketId)) throw new Error("Invalid ticketId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("id, user_id, event_id, status, ticket_type, amount_paid, stripe_payment_intent_id")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");
    const t = ticket as {
      id: string; user_id: string; event_id: string; status: string;
      ticket_type: string; amount_paid: number; stripe_payment_intent_id: string | null;
    };
    if (t.user_id !== userId) throw new Error("Not your ticket");
    if (t.status === "cancelled" || t.status === "refunded") {
      throw new Error("Ticket already cancelled");
    }

    const isPaid = t.ticket_type === "paid" && Number(t.amount_paid) > 0 && t.status === "confirmed";
    let newStatus: "cancelled" | "refunded" = "cancelled";

    if (isPaid) {
      if (!t.stripe_payment_intent_id) throw new Error("No payment found to refund");
      const stripe = createStripeClient(data.environment);
      await stripe.refunds.create({ payment_intent: t.stripe_payment_intent_id });
      newStatus = "refunded";
    }

    const patch: Record<string, unknown> = { status: newStatus };
    if (newStatus === "refunded") patch.refunded_at = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from("event_tickets")
      .update(patch as never)
      .eq("id", t.id);
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("notifications").insert({
      user_id: userId,
      title: newStatus === "refunded" ? "Ticket refunded" : "Ticket cancelled",
      message: newStatus === "refunded"
        ? "Your ticket was cancelled and a refund has been issued."
        : "Your ticket has been cancelled.",
      type: "info",
      event_id: t.event_id,
    } as never);

    return { ok: true, status: newStatus };
  });

// Admin: refund a paid ticket through Stripe (falls back to status-only for free)
export const adminRefundTicketPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; environment: StripeEnv }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.ticketId)) throw new Error("Invalid ticketId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) throw new Error("Admin only");

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("id, user_id, event_id, amount_paid, stripe_payment_intent_id")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");
    const t = ticket as { id: string; user_id: string; event_id: string; amount_paid: number; stripe_payment_intent_id: string | null };

    if (Number(t.amount_paid) > 0 && t.stripe_payment_intent_id) {
      const stripe = createStripeClient(data.environment);
      await stripe.refunds.create({ payment_intent: t.stripe_payment_intent_id });
    }

    await supabaseAdmin
      .from("event_tickets")
      .update({ status: "refunded", refunded_at: new Date().toISOString() } as never)
      .eq("id", t.id);

    await supabaseAdmin.from("notifications").insert({
      user_id: t.user_id,
      title: "Ticket refunded",
      message: "Your event ticket has been refunded.",
      type: "info",
      event_id: t.event_id,
    } as never);

    return { ok: true };
  });

// Host: refund an attendee's paid ticket on their own event (Stripe refund)
export const hostRefundTicket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ticketId: string; environment: StripeEnv }) => {
    if (!/^[a-f0-9-]{36}$/i.test(d.ticketId)) throw new Error("Invalid ticketId");
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "events");
    const { userId } = context;

    const { data: ticket } = await supabaseAdmin
      .from("event_tickets")
      .select("id, user_id, event_id, amount_paid, stripe_payment_intent_id, status")
      .eq("id", data.ticketId)
      .maybeSingle();
    if (!ticket) throw new Error("Ticket not found");
    const t = ticket as { id: string; user_id: string; event_id: string; amount_paid: number; stripe_payment_intent_id: string | null; status: string };

    // Verify caller is host (or admin) of this event
    const { data: roles } = await supabaseAdmin
      .from("app_roles").select("role").eq("user_id", userId).eq("role", "admin");
    if (!roles?.length) {
      const { data: evt } = await supabaseAdmin
        .from("events").select("host_id, created_by").eq("id", t.event_id).maybeSingle();
      if (!evt) throw new Error("Event not found");
      const e = evt as { host_id: string | null; created_by: string };
      if (e.host_id !== userId && e.created_by !== userId) throw new Error("Not your event");
    }

    if (t.status === "refunded") throw new Error("Already refunded");

    if (Number(t.amount_paid) > 0 && t.stripe_payment_intent_id) {
      const stripe = createStripeClient(data.environment);
      await stripe.refunds.create({ payment_intent: t.stripe_payment_intent_id });
    }

    await supabaseAdmin
      .from("event_tickets")
      .update({ status: "refunded", refunded_at: new Date().toISOString() } as never)
      .eq("id", t.id);

    await supabaseAdmin.from("notifications").insert({
      user_id: t.user_id,
      title: "Ticket refunded",
      message: "Your event ticket has been refunded by the host.",
      type: "info",
      event_id: t.event_id,
    } as never);

    return { ok: true };
  });

export const createHostAddonCheckout = createServerFn({ method: "POST" })
  .inputValidator((d: {
    userId: string;
    customerEmail?: string;
    returnUrl: string;
    environment: StripeEnv;
  }) => {
    if (d.environment !== "sandbox" && d.environment !== "live") throw new Error("Invalid environment");
    return d;
  })
  .handler(async ({ data }) => {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("business_id")
      .eq("id", data.userId)
      .maybeSingle();

    const businessId = (profile as { business_id?: string } | null)?.business_id;
    const { data: policy } = businessId
      ? await supabaseAdmin
        .from("booking_policies")
        .select("value")
        .eq("business_id", businessId)
        .eq("key", "event_host_addon")
        .maybeSingle()
      : { data: null };
    const cfg = (policy?.value as { amount?: number; interval?: string } | undefined) ?? {};
    const amount = Number(cfg.amount ?? 25);

    const stripe = createStripeClient(data.environment);
    const session = await stripe.checkout.sessions.create({
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: { name: "Event Hosting Add-on (monthly)" },
          unit_amount: Math.round(amount * 100),
          recurring: { interval: (cfg.interval as "month" | "year") ?? "month" },
        },
        quantity: 1,
      }],
      mode: "subscription",
      ui_mode: "embedded_page",
      // Full payment only — no buy-now-pay-later options.
      payment_method_types: ["card"],
      return_url: data.returnUrl,
      ...(data.customerEmail && { customer_email: data.customerEmail }),
      metadata: {
        kind: "event_host_addon",
        user_id: data.userId,
      },
      subscription_data: {
        metadata: {
          kind: "event_host_addon",
          user_id: data.userId,
        },
      },
    });

    if (!session.client_secret) throw new Error("No client_secret");
    return session.client_secret;
  });
