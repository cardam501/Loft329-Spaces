import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { type StripeEnv, createStripeClient, verifyWebhook } from "@/lib/stripe.server";

function getSupabase() {
  return supabaseAdmin;
}

async function activateMembership(opts: {
  userId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  membershipTypeId?: string | null;
  priceId?: string | null;
  status: string;
  periodStart?: number | null;
  periodEnd?: number | null;
  cancelAtPeriodEnd?: boolean;
}) {
  const supabase = getSupabase();
  const update: Record<string, unknown> = {
    status: opts.status,
    stripe_customer_id: opts.customerId ?? null,
    stripe_subscription_id: opts.subscriptionId ?? null,
  };
  if (opts.membershipTypeId) update.membership_type_id = opts.membershipTypeId;
  if (opts.periodStart) {
    update.agreement_start_date = new Date(opts.periodStart * 1000).toISOString().slice(0, 10);
  }
  if (opts.periodEnd) {
    update.agreement_end_date = new Date(opts.periodEnd * 1000).toISOString().slice(0, 10);
  }
  await supabase.from("members").update(update as never).eq("user_id", opts.userId);
}

async function membershipTypeFromPriceId(priceId: string | null | undefined): Promise<string | null> {
  if (!priceId) return null;
  const map: Record<string, string> = {
    philanthropic_monthly: "Philanthropic",
    entrepreneur_monthly: "Entrepreneur",
    pianist_monthly: "Pianist",
  };
  const name = map[priceId];
  if (!name) return null;
  const { data } = await getSupabase()
    .from("membership_types")
    .select("id")
    .eq("name", name)
    .maybeSingle();
  return (data?.id as string) ?? null;
}

async function recordMembershipBillingRow(opts: {
  userId: string;
  amount: number;
  description: string;
  stripeSessionId: string;
}) {
  const existing = await getSupabase()
    .from("billing")
    .select("id")
    .eq("stripe_session_id", opts.stripeSessionId)
    .maybeSingle();

  if (existing.error) {
    throw existing.error;
  }

  if (existing.data?.id) {
    const { error } = await getSupabase()
      .from("billing")
      .update({
        user_id: opts.userId,
        amount: opts.amount,
        type: "membership" as never,
        status: "completed" as never,
        description: opts.description,
      } as never)
      .eq("id", existing.data.id);

    if (error) throw error;
    return;
  }

  const { error } = await getSupabase().from("billing").insert({
    user_id: opts.userId,
    amount: opts.amount,
    type: "membership" as never,
    status: "completed" as never,
    description: opts.description,
    stripe_session_id: opts.stripeSessionId,
  } as never);

  if (error) throw error;
}

async function handleEvent(event: { type?: string; data?: { object?: any } }, env: StripeEnv) {
  const obj = event.data?.object ?? {};
  const stripe = createStripeClient(env);

  switch (event.type) {
    case "checkout.session.completed": {
      const session = obj as {
        metadata?: Record<string, string>;
        customer?: string;
        subscription?: string;
        amount_total?: number;
        id?: string;
        client_reference_id?: string | null;
      };
      let userId = session.metadata?.user_id;
      const kind = session.metadata?.kind;
      // Fallback: bookings also pass bookingId via client_reference_id
      const refBookingId = session.client_reference_id && /^[a-f0-9-]{36}$/i.test(session.client_reference_id)
        ? session.client_reference_id
        : null;

      // Event ticket purchase
      if (kind === "event_ticket" && session.metadata?.ticket_id && userId) {
        const ticketId = session.metadata.ticket_id;
        const eventId = session.metadata.event_id;
        await getSupabase()
          .from("event_tickets")
          .update({
            status: "confirmed" as never,
            confirmed_at: new Date().toISOString() as never,
            amount_paid: ((session.amount_total ?? 0) / 100) as never,
            stripe_payment_intent_id: ((session as any).payment_intent ?? null) as never,
          } as never)
          .eq("id", ticketId);
        // Look up event title + ticket details for a friendly description
        let billingDescription = "Event ticket";
        try {
          const [{ data: evtRow }, { data: tktRow }] = await Promise.all([
            getSupabase().from("events").select("title").eq("id", eventId).maybeSingle(),
            getSupabase()
              .from("event_tickets")
              .select("quantity, ticket_type")
              .eq("id", ticketId)
              .maybeSingle(),
          ]);
          const title = (evtRow as { title?: string } | null)?.title?.trim() || "Event";
          const qty = Math.max(1, Number((tktRow as { quantity?: number } | null)?.quantity ?? 1));
          const tt = (tktRow as { ticket_type?: string } | null)?.ticket_type === "free" ? "free" : "paid";
          billingDescription = `${title} · ${qty} ${tt} ticket${qty === 1 ? "" : "s"}`;
        } catch { /* fallback */ }

        await getSupabase().from("billing").upsert({
          user_id: userId,
          amount: (session.amount_total ?? 0) / 100,
          type: "event" as never,
          status: "completed" as never,
          description: billingDescription,
          event_id: eventId,
          stripe_session_id: session.id,
        } as never, { onConflict: "stripe_session_id" } as never);

        await getSupabase().from("notifications").insert({
          user_id: userId,
          title: "Ticket confirmed",
          message: "Your event ticket is confirmed.",
          type: "success",
          event_id: eventId,
        } as never);
        // Notify host
        if (eventId) {
          const { data: evt } = await getSupabase()
            .from("events")
            .select("host_id, title")
            .eq("id", eventId)
            .maybeSingle();
          const e = evt as { host_id?: string; title?: string } | null;
          if (e?.host_id) {
            await getSupabase().from("notifications").insert({
              user_id: e.host_id,
              title: "New ticket sale",
              message: `Ticket sold for ${e.title ?? "your event"}`,
              type: "success",
              event_id: eventId,
            } as never);
          }
        }
        break;
      }

      // Event hosting add-on (entrepreneur unlock)
      if (kind === "event_host_addon" && userId) {
        await getSupabase().from("event_host_permissions").upsert({
          user_id: userId,
          source: "addon",
          active: true,
          stripe_subscription_id: session.subscription ?? null,
          notes: "Activated via paid add-on",
        } as never, { onConflict: "user_id" });
        await getSupabase().from("notifications").insert({
          user_id: userId,
          title: "Event hosting unlocked",
          message: "You can now host events.",
          type: "success",
        } as never);
        break;
      }

      // Booking checkout flow
      const isBooking = kind === "booking" || !!refBookingId;
      const bookingId = session.metadata?.booking_id ?? refBookingId ?? null;
      if (isBooking && bookingId) {
        // Resolve user_id from booking row if metadata missing
        if (!userId) {
          const { data: bookingRow } = await getSupabase()
            .from("bookings")
            .select("user_id")
            .eq("id", bookingId)
            .maybeSingle();
          userId = (bookingRow as { user_id?: string } | null)?.user_id ?? undefined;
        }
        await getSupabase()
          .from("bookings")
          .update({
            payment_status: "completed" as never,
            status: "confirmed" as never,
          } as never)
          .eq("id", bookingId);
        const { data: existingBilling } = await getSupabase()
          .from("billing")
          .select("id")
          .eq("booking_id", bookingId)
          .maybeSingle();
        if (existingBilling?.id) {
          await getSupabase().from("billing").update({
            amount: ((session.amount_total ?? 0) / 100) as never,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${bookingId})` as never,
          } as never).eq("id", existingBilling.id);
        } else if (userId) {
          await getSupabase().from("billing").insert({
            user_id: userId,
            amount: (session.amount_total ?? 0) / 100,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${bookingId})`,
            booking_id: bookingId,
          } as never);
        }
        console.log("[payments/webhook] booking confirmed", { bookingId, userId, sessionId: session.id });
        break;
      }

      if (!userId) break;
      let mtId = session.metadata?.membership_type_id ?? null;
      if (!mtId && session.metadata?.price_id) {
        mtId = await membershipTypeFromPriceId(session.metadata.price_id);
      }
      let periodStart: number | null = null;
      let periodEnd: number | null = null;
      if (session.subscription) {
        try {
          const sub = await stripe.subscriptions.retrieve(session.subscription);
          const item: any = sub.items?.data?.[0];
          periodStart = item?.current_period_start ?? (sub as any).current_period_start ?? null;
          periodEnd = item?.current_period_end ?? (sub as any).current_period_end ?? null;
        } catch (e) {
          console.error("Failed to retrieve subscription", e);
        }
      }
      await activateMembership({
        userId,
        customerId: session.customer ?? null,
        subscriptionId: session.subscription ?? null,
        membershipTypeId: mtId,
        priceId: session.metadata?.price_id ?? null,
        status: "active",
        periodStart,
        periodEnd,
      });
      const planName = session.metadata?.price_id
        ? (await getSupabase()
            .from("membership_types")
            .select("name")
            .eq("id", mtId ?? "")
            .maybeSingle()).data?.name ?? null
        : null;
      await recordMembershipBillingRow({
        userId,
        amount: (session.amount_total ?? 0) / 100,
        description: `${planName ?? "Membership"} membership`,
        stripeSessionId: session.id ?? "",
      });

      await getSupabase().from("notifications").insert({
        user_id: userId,
        title: "Membership activated",
        message: "Your payment was successful and your membership is now active.",
        type: "success",
      } as never);
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.created": {
      const sub = obj as any;
      const userId = sub.metadata?.user_id;
      if (!userId) break;
      const item = sub.items?.data?.[0];
      const priceLookupKey = item?.price?.lookup_key ?? sub.metadata?.price_id ?? null;
      const mtId =
        sub.metadata?.membership_type_id ??
        (await membershipTypeFromPriceId(priceLookupKey));
      const status = sub.cancel_at_period_end
        ? "active"
        : sub.status === "active" || sub.status === "trialing"
        ? "active"
        : sub.status === "past_due"
        ? "suspended"
        : sub.status === "canceled"
        ? "inactive"
        : "pending";
      await activateMembership({
        userId,
        customerId: sub.customer,
        subscriptionId: sub.id,
        membershipTypeId: mtId,
        priceId: priceLookupKey,
        status,
        periodStart: item?.current_period_start ?? sub.current_period_start ?? null,
        periodEnd: item?.current_period_end ?? sub.current_period_end ?? null,
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
      });
      break;
    }
    case "customer.subscription.deleted": {
      const sub = obj as any;
      await getSupabase()
        .from("members")
        .update({ status: "inactive" as never })
        .eq("stripe_subscription_id", sub.id);
      // Also deactivate host add-on permission if linked to this subscription
      await getSupabase()
        .from("event_host_permissions")
        .update({ active: false } as never)
        .eq("stripe_subscription_id", sub.id);
      break;
    }
    case "invoice.payment_succeeded": {
      const inv = obj as any;
      const subId = inv.subscription;
      if (subId) {
        const { data: m } = await getSupabase()
          .from("members")
          .select("user_id")
          .eq("stripe_subscription_id", subId)
          .maybeSingle();
        if (m?.user_id) {
          await getSupabase().from("billing").insert({
            user_id: m.user_id as string,
            amount: (inv.amount_paid ?? 0) / 100,
            type: "membership" as never,
            status: "completed" as never,
            description: `Invoice ${inv.number ?? inv.id}`,
          } as never);
        }
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const s = obj as { metadata?: Record<string, string> };
      if (s.metadata?.kind === "booking" && s.metadata?.booking_id) {
        await getSupabase()
          .from("bookings")
          .update({
            payment_status: "failed" as never,
            status: "cancelled" as never,
            cancellation_reason: "Payment not completed",
          } as never)
          .eq("id", s.metadata.booking_id);
      }
      break;
    }
    case "payment_intent.succeeded": {
      // Fallback path: if the corresponding checkout.session.completed didn't
      // arrive (or its metadata was lost), the PaymentIntent still carries
      // booking metadata when set via payment_intent_data.metadata at session
      // creation. Flip booking + billing to paid the same way.
      const pi = obj as {
        id?: string;
        amount?: number;
        amount_received?: number;
        metadata?: Record<string, string>;
      };
      const md = pi.metadata ?? {};
      if (md.kind === "booking" && md.booking_id && md.user_id) {
        const bookingId = md.booking_id;
        const userId = md.user_id;
        const amount = ((pi.amount_received ?? pi.amount ?? 0) as number) / 100;

        // Skip if already marked paid (idempotency across checkout.session +
        // payment_intent events).
        const { data: existingBooking } = await getSupabase()
          .from("bookings")
          .select("payment_status")
          .eq("id", bookingId)
          .maybeSingle();
        const already = (existingBooking as { payment_status?: string } | null)?.payment_status;
        if (already === "completed" || already === "paid") break;

        await getSupabase()
          .from("bookings")
          .update({
            payment_status: "completed" as never,
            status: "confirmed" as never,
          } as never)
          .eq("id", bookingId);

        const { data: existingBilling } = await getSupabase()
          .from("billing")
          .select("id")
          .eq("booking_id", bookingId)
          .maybeSingle();
        if (existingBilling?.id) {
          await getSupabase().from("billing").update({
            amount: amount as never,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${bookingId})` as never,
          } as never).eq("id", existingBilling.id);
        } else {
          await getSupabase().from("billing").insert({
            user_id: userId,
            amount,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${bookingId})`,
            booking_id: bookingId,
          } as never);
        }
      }
      break;
    }
    default:
      console.log("Unhandled stripe event:", event.type);
  }
}

export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // env may be supplied as ?env=sandbox|live. If the Stripe dashboard
        // is configured with a plain URL (no query), infer env by trying the
        // available secret keys. The signing secret is the same regardless.
        const rawEnv = new URL(request.url).searchParams.get("env");
        const signature = request.headers.get("stripe-signature");
        const body = await request.text();
        const secret = process.env.STRIPE_WEBHOOK_SECRET;

        if (!secret) {
          console.error("[payments/webhook] STRIPE_WEBHOOK_SECRET not configured");
          return new Response("Webhook secret not configured", { status: 500 });
        }
        if (!signature) {
          console.error("[payments/webhook] missing stripe-signature header");
          return new Response("Missing signature", { status: 400 });
        }

        const tryEnvs: StripeEnv[] =
          rawEnv === "sandbox" || rawEnv === "live"
            ? [rawEnv]
            : (() => {
                const out: StripeEnv[] = [];
                if (process.env.STRIPE_LIVE_SECRET_KEY) out.push("live");
                if (process.env.STRIPE_TEST_SECRET_KEY) out.push("sandbox");
                return out.length ? out : ["live"];
              })();

        let event: Awaited<ReturnType<typeof verifyWebhook>> | null = null;
        let usedEnv: StripeEnv | null = null;
        let lastErr: unknown = null;
        for (const e of tryEnvs) {
          try {
            const stripe = createStripeClient(e);
            event = await stripe.webhooks.constructEventAsync(body, signature, secret);
            usedEnv = e;
            break;
          } catch (err) {
            lastErr = err;
          }
        }
        if (!event || !usedEnv) {
          console.error("[payments/webhook] signature verification failed", {
            triedEnvs: tryEnvs,
            bodyLen: body.length,
            secretLen: secret.length,
            err: lastErr instanceof Error ? lastErr.message : String(lastErr),
          });
          return new Response("Invalid signature", { status: 401 });
        }

        try {
          await handleEvent(event as never, usedEnv);
          console.log("[payments/webhook] processed", {
            type: (event as { type?: string }).type,
            id: (event as { id?: string }).id,
            env: usedEnv,
          });
          return Response.json({ received: true, env: usedEnv });
        } catch (e) {
          console.error("[payments/webhook] handler error", {
            type: (event as { type?: string }).type,
            id: (event as { id?: string }).id,
            err: e instanceof Error ? e.message : String(e),
          });
          return new Response("Webhook handler error", { status: 500 });
        }
      },
    },
  },
});
