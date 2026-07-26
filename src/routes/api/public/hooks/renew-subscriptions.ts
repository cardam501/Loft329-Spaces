import { createFileRoute } from "@tanstack/react-router";

// Automated subscription renewal scheduler.
// - Finds subscriptions whose next_renewal_at has elapsed (status renewing or active)
// - Rolls current_period_start/end + next_renewal_at forward
// - Sets status to 'active'
// - Creates a paid invoice for the new period
// - Records billing_events (subscription_renewed + invoice_paid)
//
// The DB trigger trg_subscriptions_status_event also logs a subscription_renewed
// row when status flips into 'renewing'; we insert an explicit subscription_renewed
// event on the active transition so the timeline shows the completed renewal too.

export const Route = createFileRoute("/api/public/hooks/renew-subscriptions")({
  server: {
    handlers: {
      POST: async () => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const nowIso = new Date().toISOString();

        const { data: dueSubs, error: subErr } = await supabaseAdmin
          .from("subscriptions")
          .select("id, business_id, status, billing_interval, price_amount, currency, current_period_end, next_renewal_at")
          .in("status", ["renewing", "active"])
          .lte("next_renewal_at", nowIso);

        if (subErr) {
          return new Response(JSON.stringify({ error: subErr.message }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }

        const results: Array<{ subscription_id: string; invoice_id?: string; error?: string }> = [];

        for (const sub of dueSubs ?? []) {
          try {
            const intervalMs =
              sub.billing_interval === "annual"
                ? 365 * 24 * 60 * 60 * 1000
                : 30 * 24 * 60 * 60 * 1000;

            const prevEnd = sub.current_period_end ? new Date(sub.current_period_end) : new Date();
            const newStart = prevEnd;
            const newEnd = new Date(newStart.getTime() + intervalMs);

            // 1. Roll subscription forward + mark active
            const { error: updErr } = await supabaseAdmin
              .from("subscriptions")
              .update({
                status: "active",
                current_period_start: newStart.toISOString(),
                current_period_end: newEnd.toISOString(),
                next_renewal_at: newEnd.toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", sub.id);
            if (updErr) throw updErr;

            // 2. Create paid invoice for the new period
            const invoiceNumber = `INV-${new Date().getFullYear()}-${sub.id.slice(0, 8).toUpperCase()}-${Date.now().toString().slice(-6)}`;
            const amount = Number(sub.price_amount ?? 0);
            const { data: invoice, error: invErr } = await supabaseAdmin
              .from("invoices")
              .insert({
                business_id: sub.business_id,
                subscription_id: sub.id,
                invoice_number: invoiceNumber,
                status: amount > 0 ? "paid" : "void",
                amount_due: amount,
                amount_paid: amount,
                currency: sub.currency ?? "USD",
                period_start: newStart.toISOString(),
                period_end: newEnd.toISOString(),
                issued_at: new Date().toISOString(),
                paid_at: amount > 0 ? new Date().toISOString() : null,
                line_items: [
                  {
                    description: `Subscription (${sub.billing_interval}) renewal`,
                    amount,
                    quantity: 1,
                  },
                ],
              })
              .select("id")
              .single();
            if (invErr) throw invErr;

            // 3. Record billing events (explicit renewed + invoice_paid)
            await supabaseAdmin.from("billing_events").insert([
              {
                business_id: sub.business_id,
                subscription_id: sub.id,
                invoice_id: invoice?.id ?? null,
                event_type: "subscription_renewed",
                amount,
                currency: sub.currency ?? "USD",
                notes: `Automated renewal for period ${newStart.toISOString().slice(0, 10)} → ${newEnd.toISOString().slice(0, 10)}`,
              },
              ...(amount > 0
                ? [
                    {
                      business_id: sub.business_id,
                      subscription_id: sub.id,
                      invoice_id: invoice?.id ?? null,
                      event_type: "invoice_paid",
                      amount,
                      currency: sub.currency ?? "USD",
                      notes: `Invoice ${invoiceNumber} marked paid`,
                    },
                  ]
                : []),
            ]);

            results.push({ subscription_id: sub.id, invoice_id: invoice?.id });
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            results.push({ subscription_id: sub.id, error: message });
          }
        }

        return new Response(
          JSON.stringify({ processed: results.length, results, ran_at: nowIso }),
          { headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
