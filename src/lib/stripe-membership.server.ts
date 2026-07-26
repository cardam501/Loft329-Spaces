import type Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type MembershipTypeRecord = {
  id: string;
  name: string;
  monthly_fee: number;
  is_active: boolean | null;
};

const PLAN_NAME_BY_PRICE_ID: Record<string, string> = {
  philanthropic_monthly: "Philanthropic",
  entrepreneur_monthly: "Entrepreneur",
  pianist_monthly: "Pianist",
};

function inferPlanName(priceId: string): string | null {
  return PLAN_NAME_BY_PRICE_ID[priceId] ?? null;
}

async function getMembershipType(
  priceId: string,
  membershipTypeId?: string,
): Promise<MembershipTypeRecord | null> {
  if (membershipTypeId) {
    const { data, error } = await supabaseAdmin
      .from("membership_types")
      .select("id,name,monthly_fee,is_active")
      .eq("id", membershipTypeId)
      .maybeSingle();

    if (error) {
      throw new Error(`Membership lookup failed: ${error.message}`);
    }

    if (data) {
      return data as MembershipTypeRecord;
    }
  }

  const planName = inferPlanName(priceId);
  if (!planName) return null;

  const { data, error } = await supabaseAdmin
    .from("membership_types")
    .select("id,name,monthly_fee,is_active")
    .eq("name", planName)
    .maybeSingle();

  if (error) {
    throw new Error(`Membership lookup failed: ${error.message}`);
  }

  return (data as MembershipTypeRecord | null) ?? null;
}

export async function ensureMembershipStripePrice(
  stripe: Stripe,
  opts: { priceId: string; membershipTypeId?: string },
) {
  const membership = await getMembershipType(opts.priceId, opts.membershipTypeId);
  if (!membership) {
    throw new Error(`No membership configuration found for ${opts.priceId}`);
  }

  if (membership.is_active === false) {
    throw new Error(`Membership is inactive: ${membership.name}`);
  }

  if (!membership.monthly_fee || membership.monthly_fee <= 0) {
    throw new Error(`Membership price is invalid for ${membership.name}`);
  }

  const expectedAmount = Math.round(membership.monthly_fee * 100);

  const existing = await stripe.prices.list({ lookup_keys: [opts.priceId], limit: 1 });
  const existingPrice = existing.data[0];
  if (existingPrice && existingPrice.unit_amount === expectedAmount && existingPrice.active) {
    return existingPrice;
  }

  // Pricing changed (or price is inactive) — create a new Stripe price and
  // transfer the lookup_key so future lookups resolve to the new amount.
  // Reuse the existing product when possible to keep history clean.
  let productId: string | undefined =
    existingPrice && typeof existingPrice.product === "string"
      ? existingPrice.product
      : undefined;

  if (!productId) {
    const product = await stripe.products.create({
      name: membership.name,
      description: `${membership.name} membership`,
      metadata: {
        membership_type_id: membership.id,
        lookup_key: opts.priceId,
      },
    });
    productId = product.id;
  }

  console.log(
    `Syncing Stripe price for ${opts.priceId}: ${existingPrice?.unit_amount ?? "none"} -> ${expectedAmount}`,
  );

  const newPrice = await stripe.prices.create({
    currency: "usd",
    unit_amount: expectedAmount,
    recurring: { interval: "month" },
    product: productId,
    lookup_key: opts.priceId,
    transfer_lookup_key: true,
    metadata: {
      membership_type_id: membership.id,
      membership_name: membership.name,
    },
  });

  // Deactivate the stale price so it can't be reused on new checkouts.
  if (existingPrice && existingPrice.id !== newPrice.id) {
    try {
      await stripe.prices.update(existingPrice.id, { active: false });
    } catch (err) {
      console.warn(`Could not deactivate old price ${existingPrice.id}:`, err);
    }
  }

  return newPrice;
}