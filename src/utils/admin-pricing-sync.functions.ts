import { createServerFn } from "@tanstack/react-start";
import { createStripeClient, type StripeEnv } from "@/lib/stripe.server";
import { ensureMembershipStripePrice } from "@/lib/stripe-membership.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type SyncResult = {
  name: string;
  lookup_key: string;
  expected_amount: number;
  stripe_price_id: string;
  stripe_amount: number;
  status: "synced" | "unchanged" | "error";
  message?: string;
};

function lookupKeyFor(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_monthly`;
}

export const resyncStripePrices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { env?: StripeEnv; businessId?: string }) => {
    if (!input?.businessId) throw new Error("Business is required");
    return { env: input.env ?? "sandbox" as StripeEnv, businessId: input.businessId };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context as { supabase: any; userId: string };

    // Verify admin
    const { data: roleRow, error: roleErr } = await supabase
      .from("app_roles")
      .select("role,business_id")
      .eq("user_id", userId)
      .in("role", ["admin", "platform_admin", "super_admin"]);
    if (roleErr) throw new Error(roleErr.message);
    const canManageBusiness = (roleRow ?? []).some((r: { role: string; business_id: string }) =>
      r.role === "platform_admin" || r.role === "super_admin" || r.business_id === data.businessId,
    );
    if (!canManageBusiness) throw new Error("Admin access required");

    const stripe = createStripeClient(data.env);

    const { data: types, error } = await supabaseAdmin
      .from("membership_types")
      .select("id,name,monthly_fee,is_active")
      .eq("business_id", data.businessId)
      .gt("monthly_fee", 0)
      .eq("is_active", true);
    if (error) throw new Error(error.message);

    const results: SyncResult[] = [];

    for (const t of (types ?? []) as Array<{ id: string; name: string; monthly_fee: number }>) {
      const lk = lookupKeyFor(t.name);
      const expected = Math.round(Number(t.monthly_fee) * 100);
      try {
        const before = await stripe.prices.list({ lookup_keys: [lk], limit: 1 });
        const beforeAmount = before.data[0]?.unit_amount ?? 0;

        const price = await ensureMembershipStripePrice(stripe, {
          priceId: lk,
          membershipTypeId: t.id,
        });

        results.push({
          name: t.name,
          lookup_key: lk,
          expected_amount: expected,
          stripe_price_id: price.id,
          stripe_amount: price.unit_amount ?? 0,
          status:
            before.data[0] && before.data[0].id === price.id && beforeAmount === expected
              ? "unchanged"
              : "synced",
        });
      } catch (err) {
        results.push({
          name: t.name,
          lookup_key: lk,
          expected_amount: expected,
          stripe_price_id: "",
          stripe_amount: 0,
          status: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Audit log
    await supabaseAdmin.from("admin_audit_log").insert({
      admin_id: userId,
      action: "resync_stripe_prices",
      target_table: "membership_types",
      metadata: { env: data.env, results },
    } as never);

    return { env: data.env, results };
  });
