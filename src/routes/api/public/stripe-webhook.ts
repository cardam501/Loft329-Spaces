import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { stripeFetch, verifyStripeSignature } from "@/lib/stripe-helpers";

async function logEvent(row: {
  event_id?: string | null;
  event_type?: string | null;
  signature_valid: boolean;
  status: string;
  error?: string | null;
  payload?: unknown;
  headers?: Record<string, string>;
  processed_at?: string | null;
}) {
  try {
    await supabaseAdmin.from("webhook_events").insert({
      source: "stripe",
      event_id: row.event_id ?? null,
      event_type: row.event_type ?? null,
      signature_valid: row.signature_valid,
      status: row.status,
      error: row.error ?? null,
      payload: (row.payload as never) ?? null,
      headers: (row.headers as never) ?? null,
      processed_at: row.processed_at ?? null,
    } as never);
  } catch (e) {
    console.error("Failed to log webhook event", e);
  }
}

export const Route = createFileRoute("/api/public/stripe-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headersObj: Record<string, string> = {};
        request.headers.forEach((v, k) => {
          if (!/authorization|cookie/i.test(k)) headersObj[k] = v;
        });

        const secret = process.env.STRIPE_WEBHOOK_SECRET;
        const sig = request.headers.get("stripe-signature");
        const payload = await request.text();

        if (!secret) {
          await logEvent({
            signature_valid: false,
            status: "error",
            error: "Webhook secret not configured",
            headers: headersObj,
          });
          return new Response("Webhook secret not configured", { status: 500 });
        }

        const ok = await verifyStripeSignature(payload, sig, secret);
        if (!ok) {
          // Surface in Vercel logs so secret/env mismatches are diagnosable
          // (e.g. the test webhook secret is set but live events are being
          // sent, or vice versa).
          console.error("[stripe-webhook] signature rejected", {
            hasSig: !!sig,
            secretLength: secret.length,
            payloadLength: payload.length,
          });
          await logEvent({
            signature_valid: false,
            status: "rejected",
            error: "Invalid signature — verify STRIPE_WEBHOOK_SECRET matches the Stripe dashboard endpoint",
            headers: headersObj,
            payload: tryParse(payload),
          });
          return new Response("Invalid signature", { status: 401 });
        }


        const event = tryParse(payload) as {
          id?: string;
          type?: string;
          data?: { object?: Record<string, unknown> };
        } | null;

        if (!event || !event.type) {
          await logEvent({
            signature_valid: true,
            status: "error",
            error: "Malformed payload",
            headers: headersObj,
            payload: event,
          });
          return new Response("Malformed payload", { status: 400 });
        }

        // Idempotency: skip if this event_id was already processed.
        if (event.id) {
          const { data: existing } = await supabaseAdmin
            .from("webhook_events")
            .select("id")
            .eq("event_id", event.id)
            .eq("status", "processed")
            .maybeSingle();
          if (existing) {
            return new Response(JSON.stringify({ received: true, duplicate: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
        }

        try {
          await handleEvent(event);
          await logEvent({
            event_id: event.id,
            event_type: event.type,
            signature_valid: true,
            status: "processed",
            payload: event,
            headers: headersObj,
            processed_at: new Date().toISOString(),
          });
          return new Response(JSON.stringify({ received: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("webhook handler error", msg);
          await logEvent({
            event_id: event.id,
            event_type: event.type,
            signature_valid: true,
            status: "error",
            error: msg,
            payload: event,
            headers: headersObj,
            processed_at: new Date().toISOString(),
          });
          return new Response("Handler error", { status: 500 });
        }
      },
    },
  },
});

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

async function handleEvent(event: { type?: string; data?: { object?: Record<string, unknown> } }) {
  const obj = (event.data?.object ?? {}) as Record<string, unknown>;
  switch (event.type) {
    case "checkout.session.completed": {
      const session = obj as {
        metadata?: Record<string, string>;
        customer?: string;
        subscription?: string;
        amount_total?: number;
        id?: string;
        payment_intent?: string;
      };
      const userId = session.metadata?.user_id;
      const mtId = session.metadata?.membership_type_id;
      const kind = session.metadata?.kind;

      // --- Booking checkout: flip booking + billing to paid/confirmed ---
      // The original handler only covered memberships, so booking payments
      // sent to this legacy webhook URL were silently ignored in production.
      if (kind === "booking" && session.metadata?.booking_id && userId) {
        const bookingId = session.metadata.booking_id;
        const amount = (session.amount_total ?? 0) / 100;
        const { error: bookingErr } = await supabaseAdmin
          .from("bookings")
          .update({
            payment_status: "completed" as never,
            status: "confirmed" as never,
          } as never)
          .eq("id", bookingId);
        if (bookingErr) {
          console.error("[stripe-webhook] booking update failed", bookingId, bookingErr);
          throw bookingErr;
        }
        const { data: existingBilling } = await supabaseAdmin
          .from("billing")
          .select("id")
          .eq("booking_id", bookingId)
          .maybeSingle();
        if (existingBilling?.id) {
          await supabaseAdmin
            .from("billing")
            .update({
              amount: amount as never,
              status: "completed" as never,
              type: "booking" as never,
              description: `Booking payment (${bookingId})` as never,
            } as never)
            .eq("id", existingBilling.id);
        } else {
          await supabaseAdmin.from("billing").insert({
            user_id: userId,
            amount,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${bookingId})`,
            booking_id: bookingId,
          } as never);
        }
        console.log("[stripe-webhook] booking marked paid", { bookingId, amount });
        break;
      }

      if (userId) {
        const update: Record<string, unknown> = {
          status: "active",
          stripe_customer_id: session.customer ?? null,
          stripe_subscription_id: session.subscription ?? null,
        };
        if (mtId) update.membership_type_id = mtId;

        // Auto-assign app_role based on membership type name
        if (mtId) {
          const { data: mt } = await supabaseAdmin
            .from("membership_types")
            .select("name")
            .eq("id", mtId)
            .maybeSingle();
          const roleMap: Record<string, string> = {
            Philanthropic: "philanthropic",
            Entrepreneur: "entrepreneur",
            Pianist: "pianist",
          };
          const role = mt?.name ? roleMap[mt.name] : null;
          if (role) {
            await supabaseAdmin
              .from("app_roles")
              .upsert({ user_id: userId, role: role as never } as never, {
                onConflict: "user_id,role",
              });
          }
        }

        if (session.subscription) {
          const r = await stripeFetch(`/subscriptions/${session.subscription}`, { method: "GET" });
          if (r.ok) {
            const sub = (await r.json()) as { current_period_end?: number; current_period_start?: number };
            if (sub.current_period_end)
              update.agreement_end_date = new Date(sub.current_period_end * 1000).toISOString().slice(0, 10);
            if (sub.current_period_start)
              update.agreement_start_date = new Date(sub.current_period_start * 1000).toISOString().slice(0, 10);
          }
        }
        await supabaseAdmin.from("members").update(update as never).eq("user_id", userId);
        await supabaseAdmin.from("billing").insert({
          user_id: userId,
          amount: (session.amount_total ?? 0) / 100,
          type: "membership" as never,
          status: "completed" as never,
          description: `Membership checkout (${session.id})`,
        });
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const s = obj as { metadata?: Record<string, string> };
      if (s.metadata?.kind === "booking" && s.metadata?.booking_id) {
        await supabaseAdmin
          .from("bookings")
          .update({
            payment_status: "failed" as never,
            cancellation_reason: "Payment not completed" as never,
          } as never)
          .eq("id", s.metadata.booking_id);
      }
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = obj as { id?: string; status?: string };
      const status =
        event.type === "customer.subscription.deleted" || sub.status === "canceled"
          ? "inactive"
          : sub.status === "active" || sub.status === "trialing"
          ? "active"
          : sub.status === "past_due"
          ? "suspended"
          : "pending";
      if (sub.id) {
        await supabaseAdmin
          .from("members")
          .update({ status: status as never })
          .eq("stripe_subscription_id", sub.id);
      }
      break;
    }
    case "invoice.payment_succeeded": {
      const inv = obj as { subscription?: string; amount_paid?: number; number?: string; id?: string };
      if (inv.subscription) {
        const { data: m } = await supabaseAdmin
          .from("members")
          .select("user_id")
          .eq("stripe_subscription_id", inv.subscription)
          .maybeSingle();
        if (m?.user_id) {
          await supabaseAdmin.from("billing").insert({
            user_id: m.user_id,
            amount: (inv.amount_paid ?? 0) / 100,
            type: "membership" as never,
            status: "completed" as never,
            description: `Invoice ${inv.number ?? inv.id}`,
          });
        }
      }
      break;
    }
    default:
      break;
  }
}
