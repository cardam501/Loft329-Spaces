import { createServerFn } from "@tanstack/react-start";
import { createStripeClient, getSecretKey, type StripeEnv } from "@/lib/stripe.server";
import { ensureMembershipStripePrice } from "@/lib/stripe-membership.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type { StripeEnv };

const ROLE_BY_PLAN: Record<string, string> = {
  Philanthropic: "philanthropic",
  Entrepreneur: "entrepreneur",
  Pianist: "pianist",
};

const PLAN_BY_PRICE_ID: Record<string, { membershipName: string; role: string }> = {
  philanthropic_monthly: { membershipName: "Philanthropic", role: "philanthropic" },
  entrepreneur_monthly: { membershipName: "Entrepreneur", role: "entrepreneur" },
  pianist_monthly: { membershipName: "Pianist", role: "pianist" },
};

const PAID_ROLE_NAMES = ["philanthropic", "entrepreneur", "pianist", "member", "non_member"];

async function resolveMembershipPlan(opts: {
  membershipTypeId?: string | null;
  priceId?: string | null;
}) {
  let resolvedMembershipTypeId = opts.membershipTypeId ?? null;
  let membershipName: string | null = null;

  if (resolvedMembershipTypeId) {
    const { data: mt } = await supabaseAdmin
      .from("membership_types")
      .select("id,name")
      .eq("id", resolvedMembershipTypeId)
      .maybeSingle();

    membershipName = (mt?.name as string | null) ?? null;
    if (!membershipName) {
      resolvedMembershipTypeId = null;
    }
  }

  const pricePlan = opts.priceId ? PLAN_BY_PRICE_ID[opts.priceId] ?? null : null;

  if (!membershipName && pricePlan) {
    membershipName = pricePlan.membershipName;
  }

  if (!resolvedMembershipTypeId && membershipName) {
    const { data: mt } = await supabaseAdmin
      .from("membership_types")
      .select("id")
      .eq("name", membershipName)
      .maybeSingle();

    resolvedMembershipTypeId = (mt?.id as string | null) ?? null;
  }

  return {
    membershipTypeId: resolvedMembershipTypeId,
    membershipName,
    role: (membershipName ? ROLE_BY_PLAN[membershipName] : null) ?? pricePlan?.role ?? null,
  };
}

async function resolveMembershipPlanFallback(opts: {
  membershipTypeId?: string;
  priceId: string;
}) {
  const directById = opts.membershipTypeId
    ? await supabaseAdmin
        .from("membership_types")
        .select("id,name,monthly_fee,is_active")
        .eq("id", opts.membershipTypeId)
        .maybeSingle()
    : { data: null };

  if (directById.data) {
    return directById.data;
  }

  const plan = PLAN_BY_PRICE_ID[opts.priceId] ?? null;
  if (!plan?.membershipName) return null;

  const byName = await supabaseAdmin
    .from("membership_types")
    .select("id,name,monthly_fee,is_active")
    .eq("name", plan.membershipName)
    .maybeSingle();

  return byName.data ?? null;
}

async function resolveOrCreateCustomer(
  stripe: ReturnType<typeof createStripeClient>,
  options: { email?: string; userId?: string },
): Promise<string | undefined> {
  if (!options.userId && !options.email) return undefined;

  if (options.userId) {
    const found = await stripe.customers.search({
      query: `metadata['userId']:'${options.userId}'`,
      limit: 1,
    });
    if (found.data.length) return found.data[0].id;
  }

  if (options.email) {
    const existing = await stripe.customers.list({ email: options.email, limit: 1 });
    if (existing.data.length) {
      const customer = existing.data[0];
      if (options.userId && customer.metadata?.userId !== options.userId) {
        await stripe.customers.update(customer.id, {
          metadata: { ...customer.metadata, userId: options.userId },
        });
      }
      return customer.id;
    }
  }

  const created = await stripe.customers.create({
    ...(options.email && { email: options.email }),
    ...(options.userId && { metadata: { userId: options.userId } }),
  });

  return created.id;
}

async function recordMembershipBillingRow(opts: {
  userId: string;
  amount: number;
  description: string;
  stripeSessionId: string;
}) {
  const existing = await supabaseAdmin
    .from("billing")
    .select("id")
    .eq("stripe_session_id", opts.stripeSessionId)
    .maybeSingle();

  if (existing.error) {
    throw existing.error;
  }

  if (existing.data?.id) {
    const { error } = await supabaseAdmin
      .from("billing")
      .update(
        {
          user_id: opts.userId,
          amount: opts.amount,
          type: "membership" as never,
          status: "completed" as never,
          description: opts.description as never,
        } as never,
      )
      .eq("id", existing.data.id);

    if (error) throw error;
    return;
  }

  const { error } = await supabaseAdmin
    .from("billing")
    .insert(
      {
        user_id: opts.userId,
        amount: opts.amount,
        type: "membership" as never,
        status: "completed" as never,
        description: opts.description as never,
        stripe_session_id: opts.stripeSessionId as never,
      } as never,
    );

  if (error) throw error;
}

export const verifyAndActivateCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { sessionId: string; environment: StripeEnv }) => {
    if (!data.sessionId || typeof data.sessionId !== "string") {
      throw new Error("Invalid sessionId");
    }
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    const stripe = createStripeClient(data.environment);
    const session = await stripe.checkout.sessions.retrieve(data.sessionId, {
      expand: ["subscription", "customer"],
    });

    console.log("[verifyAndActivateCheckout] session", {
      id: session.id,
      status: session.status,
      payment_status: session.payment_status,
      mode: session.mode,
      metadata: session.metadata,
      customer_email: session.customer_details?.email,
    });

    const paid = session.payment_status === "paid"
      || session.payment_status === "no_payment_required"
      || session.status === "complete";
    if (!paid) return { activated: false, reason: "not_paid" as const, payment_status: session.payment_status, status: session.status };

    const sub = (session.subscription && typeof session.subscription !== "string"
      ? session.subscription
      : null) as {
        id?: string;
        current_period_start?: number;
        current_period_end?: number;
        items?: {
          data: {
            current_period_start?: number;
            current_period_end?: number;
            price?: { lookup_key?: string | null } | null;
          }[];
        };
      } | null;
    const item = sub?.items?.data?.[0];
    const priceId = session.metadata?.price_id ?? item?.price?.lookup_key ?? null;
    const metadataUserId = session.metadata?.user_id ?? null;
    const userId = context.userId;

    if (!userId) return { activated: false, reason: "no_user" as const };

    if (metadataUserId && metadataUserId !== userId) {
      console.warn("[verifyAndActivateCheckout] session user mismatch", {
        authenticatedUserId: userId,
        metadataUserId,
      });
    }

    const { membershipTypeId: mtId, membershipName: mtName, role } = await resolveMembershipPlan({
      membershipTypeId: session.metadata?.membership_type_id ?? null,
      priceId,
    });

    const periodStart = item?.current_period_start ?? sub?.current_period_start ?? null;
    const periodEnd = item?.current_period_end ?? sub?.current_period_end ?? null;

    const update: Record<string, unknown> = {
      status: "active",
      stripe_customer_id: (session.customer as string | null) ?? null,
      stripe_subscription_id:
        typeof session.subscription === "string" ? session.subscription : sub?.id ?? null,
    };
    if (mtId) update.membership_type_id = mtId;
    if (periodStart) update.agreement_start_date = new Date(periodStart * 1000).toISOString().slice(0, 10);
    if (periodEnd) update.agreement_end_date = new Date(periodEnd * 1000).toISOString().slice(0, 10);

    const { data: memberUpdated, error: memberUpdateError } = await supabaseAdmin
      .from("members")
      .update(update as never)
      .eq("user_id", userId)
      .select("user_id");
    if (memberUpdateError) {
      console.error("[verifyAndActivateCheckout] members update failed", memberUpdateError);
      throw memberUpdateError;
    }
    // If no member row exists for this user, create one so role/access is consistent.
    if (!memberUpdated || memberUpdated.length === 0) {
      const insertPayload = { user_id: userId, ...update } as Record<string, unknown>;
      const { error: memberInsertError } = await supabaseAdmin
        .from("members")
        .insert(insertPayload as never);
      if (memberInsertError) {
        console.error("[verifyAndActivateCheckout] members insert failed", memberInsertError);
      }
    }

    if (role) {
      const { error: deleteError } = await supabaseAdmin
        .from("app_roles")
        .delete()
        .eq("user_id", userId)
        .in("role", PAID_ROLE_NAMES as never);
      if (deleteError) {
        console.error("[verifyAndActivateCheckout] role delete failed", deleteError);
        throw deleteError;
      }

      const { error: insertError } = await supabaseAdmin
        .from("app_roles")
        .insert({ user_id: userId, role: role as never } as never);
      if (insertError && !String(insertError.message ?? "").toLowerCase().includes("duplicate")) {
        console.error("[verifyAndActivateCheckout] role insert failed", insertError);
        throw insertError;
      }
      console.log("[verifyAndActivateCheckout] activated", { userId, role, mtId });
    } else {
      console.warn("[verifyAndActivateCheckout] no role mapping for checkout", {
        membershipTypeId: mtId,
        membershipName: mtName,
        priceId,
      });
    }

    // Idempotently record a billing/order row for this checkout session so it
    // shows up in the user's Order History regardless of whether the Stripe
    // webhook also fires. The unique index on stripe_session_id prevents
    // duplicates if both this path and the webhook insert for the same session.
    try {
      const amount = Number(session.amount_total ?? 0) / 100;
      const planLabel = mtName ?? "Membership";
      await recordMembershipBillingRow({
        userId,
        amount,
        description: `${planLabel} membership`,
        stripeSessionId: session.id,
      });
    } catch (e) {
      console.error("[verifyAndActivateCheckout] billing upsert failed", e);
    }

    if (!role) {
      return { activated: false, reason: "no_role_mapping" as const, membershipTypeId: mtId, userId };
    }

    return { activated: true, role, membershipTypeId: mtId, userId };
  });


export const createMembershipCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: {
    priceId: string;
    customerEmail?: string;
    userId?: string;
    membershipTypeId?: string;
    returnUrl: string;
    environment: StripeEnv;
  }) => {
    if (!data.priceId || typeof data.priceId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(data.priceId)) {
      throw new Error("Invalid priceId");
    }
    if (!data.returnUrl || typeof data.returnUrl !== "string" || !/^https?:\/\//i.test(data.returnUrl)) {
      throw new Error("Invalid returnUrl");
    }
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    if (data.membershipTypeId && !/^[a-f0-9-]{36}$/i.test(data.membershipTypeId)) {
      throw new Error("Invalid membershipTypeId");
    }
    if (data.customerEmail && (typeof data.customerEmail !== "string" || data.customerEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.customerEmail))) {
      throw new Error("Invalid customerEmail");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    const logCtx = { priceId: data.priceId, membershipTypeId: data.membershipTypeId ?? null, env: data.environment };
    try {
      const stripe = createStripeClient(data.environment);
      const userId = context.userId;
      const customerEmail = data.customerEmail
        ?? (typeof context.claims.email === "string" ? context.claims.email : undefined);

      if (!userId) {
        console.error("[createMembershipCheckout] missing userId after auth", logCtx);
        const error = new Error("We couldn't verify your account. Please sign in again.") as Error & { status: number };
        error.status = 401;
        throw error;
      }

      const stripePrice = await ensureMembershipStripePrice(stripe, {
        priceId: data.priceId,
        membershipTypeId: data.membershipTypeId,
      });
      if (!stripePrice || !stripePrice.id) {
        console.error("[createMembershipCheckout] price lookup failed", logCtx);
        const fallbackMembership = await resolveMembershipPlanFallback({
          priceId: data.priceId,
          membershipTypeId: data.membershipTypeId,
        });

        if (!fallbackMembership) {
          throw new Error(`No Stripe price available for ${data.priceId}`);
        }

        throw new Error(
          `Payment gateway price is missing for ${data.priceId}. Membership exists (${fallbackMembership.name}) but the server payment credentials are misconfigured.`,
        );
      }
      const isRecurring = stripePrice.type === "recurring";
      const customerId = await resolveOrCreateCustomer(stripe, { email: customerEmail, userId });

      console.log("[createMembershipCheckout] creating session", { ...logCtx, userId, priceObjectId: stripePrice.id, mode: isRecurring ? "subscription" : "payment", hasCustomer: Boolean(customerId) });

      const session = await stripe.checkout.sessions.create({
        line_items: [{ price: stripePrice.id, quantity: 1 }],
        mode: isRecurring ? "subscription" : "payment",
        ui_mode: "embedded_page",
        // Restrict to immediate full-payment methods only.
        // Explicitly excludes buy-now-pay-later options like Klarna,
        // Afterpay/Clearpay, and Affirm.
        payment_method_types: ["card"],
        return_url: data.returnUrl,
        redirect_on_completion: "if_required",
        ...(customerId && { customer: customerId }),
        metadata: {
          user_id: userId,
          kind: "membership",
          ...(data.membershipTypeId && { membership_type_id: data.membershipTypeId }),
          price_id: data.priceId,
        },
        ...(isRecurring && {
          subscription_data: {
            metadata: {
              user_id: userId,
              kind: "membership",
              ...(data.membershipTypeId && { membership_type_id: data.membershipTypeId }),
              price_id: data.priceId,
            },
          },
        }),
      });

      if (!session.client_secret) {
        console.error("[createMembershipCheckout] Stripe returned no client_secret", { ...logCtx, sessionId: session.id, status: session.status });
        throw new Error("Stripe did not return a client_secret for this checkout session");
      }

      console.log("[createMembershipCheckout] session created", { ...logCtx, sessionId: session.id });
      return {
        clientSecret: session.client_secret,
        sessionId: session.id,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[createMembershipCheckout] failed", { ...logCtx, message });
      // Surface a precise error message to the client (Stripe error, validation, etc.)
      throw new Error(`Checkout creation failed: ${message}`);
    }
  });


export const verifyBookingPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { sessionId: string; environment: StripeEnv }) => {
    if (!data.sessionId || typeof data.sessionId !== "string") {
      throw new Error("Invalid sessionId");
    }
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    const stripe = createStripeClient(data.environment);
    const session = await stripe.checkout.sessions.retrieve(data.sessionId, {
      expand: ["payment_intent"],
    });

    const bookingId = session.metadata?.booking_id ?? null;
    const paid = session.payment_status === "paid"
      || session.payment_status === "no_payment_required"
      || session.status === "complete";

    if (!bookingId) {
      return { synced: false, reason: "no_booking" as const };
    }

    if (!paid) {
      return {
        synced: false,
        reason: "not_paid" as const,
        bookingId,
        payment_status: session.payment_status,
        status: session.status,
      };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id,user_id,title,status,payment_status")
      .eq("id", bookingId)
      .maybeSingle();

    if (bookingError) throw bookingError;
    if (!booking) {
      return { synced: false, reason: "booking_not_found" as const, bookingId };
    }
    if (booking.user_id !== context.userId) {
      const err = new Error("Unauthorized booking payment") as Error & { status?: number };
      err.status = 403;
      throw err;
    }

    const amount = Number(session.amount_total ?? 0) / 100;

    const { error: updateBookingError } = await supabaseAdmin
      .from("bookings")
      .update({
        payment_status: "completed" as never,
        status: "confirmed" as never,
      } as never)
      .eq("id", bookingId);

    if (updateBookingError) throw updateBookingError;

    const { data: existingBilling, error: existingBillingError } = await supabaseAdmin
      .from("billing")
      .select("id")
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (existingBillingError) throw existingBillingError;

    if (existingBilling?.id) {
      const { error: billingUpdateError } = await supabaseAdmin
        .from("billing")
        .update({
          amount: amount as never,
          status: "completed" as never,
          type: "booking" as never,
          description: `Booking payment (${booking.title ?? bookingId})` as never,
        } as never)
        .eq("id", existingBilling.id);
      if (billingUpdateError) throw billingUpdateError;
    } else {
      const { error: billingInsertError } = await supabaseAdmin
        .from("billing")
        .insert({
          user_id: booking.user_id,
          amount,
          type: "booking" as never,
          status: "completed" as never,
          description: `Booking payment (${booking.title ?? bookingId})`,
          booking_id: bookingId,
        } as never);
      if (billingInsertError) throw billingInsertError;
    }

    return { synced: true, bookingId, amount };
  });

/**
 * Reconcile the caller's bookings that are still marked awaiting_payment by
 * searching Stripe for completed checkout sessions tagged with the booking_id
 * in metadata. This is the safety net for users who paid but exited the
 * checkout window before being redirected back (so the in-app
 * verifyBookingPayment never ran) or whose webhook delivery failed.
 */
export const reconcileMyPendingBookings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { environment: StripeEnv }) => {
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    // Cover both legacy and current states: the booking checkout flow may
    // leave a row in status='awaiting_payment' OR just payment_status='pending'
    // depending on when it was created. Either is a candidate for reconcile.
    const { data: pending, error } = await supabaseAdmin
      .from("bookings")
      .select("id,user_id,title,status,payment_status,stripe_session_id")
      .eq("user_id", context.userId)
      .or("status.eq.awaiting_payment,payment_status.eq.pending")
      .neq("status", "cancelled");

    if (error) {
      console.error("[reconcile] pending bookings query failed", {
        userId: context.userId,
        error: error.message,
      });
      return { reconciled: 0, checked: 0, error: error.message };
    }
    if (!pending || pending.length === 0) {
      return { reconciled: 0, checked: 0 };
    }

    let stripe: ReturnType<typeof createStripeClient>;
    let secret: string;
    try {
      stripe = createStripeClient(data.environment);
      secret = getSecretKey(data.environment);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[reconcile] stripe client init failed", {
        environment: data.environment,
        error: message,
      });
      return { reconciled: 0, checked: pending.length, error: message };
    }
    let reconciled = 0;

    const markPaid = async (booking: { id: string; user_id: string; title: string | null }, amount: number) => {
      try {
        const { error: updateError } = await supabaseAdmin
          .from("bookings")
          .update({
            payment_status: "completed" as never,
            status: "confirmed" as never,
          } as never)
          .eq("id", booking.id);
        if (updateError) {
          console.error("[reconcile] bookings update failed", {
            bookingId: booking.id,
            error: updateError.message,
          });
          throw updateError;
        }

        const { data: existingBilling, error: existingBillingError } = await supabaseAdmin
          .from("billing")
          .select("id")
          .eq("booking_id", booking.id)
          .maybeSingle();
        if (existingBillingError) {
          console.error("[reconcile] billing lookup failed", {
            bookingId: booking.id,
            error: existingBillingError.message,
          });
        }

        if (existingBilling?.id) {
          const { error: billingUpdateError } = await supabaseAdmin
            .from("billing")
            .update({
              amount: amount as never,
              status: "completed" as never,
              type: "booking" as never,
              description: `Booking payment (${booking.title ?? booking.id})` as never,
            } as never)
            .eq("id", existingBilling.id);
          if (billingUpdateError) {
            console.error("[reconcile] billing update failed", {
              bookingId: booking.id,
              error: billingUpdateError.message,
            });
          }
        } else {
          const { error: billingInsertError } = await supabaseAdmin.from("billing").insert({
            user_id: booking.user_id,
            amount,
            type: "booking" as never,
            status: "completed" as never,
            description: `Booking payment (${booking.title ?? booking.id})`,
            booking_id: booking.id,
          } as never);
          if (billingInsertError) {
            console.error("[reconcile] billing insert failed", {
              bookingId: booking.id,
              error: billingInsertError.message,
            });
          }
        }

        reconciled += 1;
        console.log("[reconcile] booking marked paid", { bookingId: booking.id, amount });
        return true;
      } catch (err) {
        console.error("[reconcile] markPaid threw", {
          bookingId: booking.id,
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    };

    for (const booking of pending) {
      // 1) Preferred: deterministic retrieval by the session id we stored at
      //    checkout creation time. Works immediately, no Stripe search index lag.
      if (booking.stripe_session_id) {
        try {
          const session = await stripe.checkout.sessions.retrieve(booking.stripe_session_id);
          const paid = session.payment_status === "paid"
            || session.payment_status === "no_payment_required"
            || session.status === "complete";
          if (paid) {
            const amount = Number(session.amount_total ?? 0) / 100;
            await markPaid(booking, amount);
            continue;
          }
          // Not paid yet — skip the search fallback to avoid extra API calls.
          continue;
        } catch (err) {
          console.error("[reconcile] checkout session retrieve failed", {
            bookingId: booking.id,
            sessionId: booking.stripe_session_id,
            error: err instanceof Error ? err.message : String(err),
          });
          // fall through to PI search
        }
      }

      // 2) Fallback for legacy bookings without a stored session id: search
      //    PaymentIntents by booking_id metadata. Eventually consistent.
      try {
        const query = encodeURIComponent(`metadata['booking_id']:'${booking.id}'`);
        const res = await fetch(
          `https://api.stripe.com/v1/payment_intents/search?query=${query}&limit=5`,
          { headers: { Authorization: `Bearer ${secret}` } },
        );
        if (!res.ok) {
          console.error("[reconcile] stripe PI search failed", {
            bookingId: booking.id,
            status: res.status,
            body: await res.text(),
          });
          continue;
        }
        const body = (await res.json()) as {
          data?: Array<{ status?: string; amount_received?: number | null; amount?: number | null }>;
        };
        const paidPI = (body.data ?? []).find((p) => p.status === "succeeded");
        if (!paidPI) continue;
        const amount = Number(paidPI.amount_received ?? paidPI.amount ?? 0) / 100;
        await markPaid(booking, amount);
      } catch (err) {
        console.error("[reconcile] PI search threw", {
          bookingId: booking.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return { reconciled, checked: pending.length };
  });

export const createBookingCheckout = createServerFn({ method: "POST" })
  .inputValidator((data: {
    bookingId: string;
    amountInCents: number;
    description: string;
    customerEmail?: string;
    userId: string;
    returnUrl: string;
    environment: StripeEnv;
  }) => {
    if (!/^[a-f0-9-]{36}$/i.test(data.bookingId)) throw new Error("Invalid bookingId");
    if (!Number.isInteger(data.amountInCents) || data.amountInCents < 50) {
      throw new Error("Amount must be at least 50 cents");
    }
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    return data;
  })
  .handler(async ({ data }) => {
    const logCtx = {
      bookingId: data.bookingId,
      env: data.environment,
      amountInCents: data.amountInCents,
      userId: data.userId,
    };
    try {
      const stripe = createStripeClient(data.environment);

      console.log("[createBookingCheckout] creating session", logCtx);

      const session = await stripe.checkout.sessions.create({
        line_items: [{
          price_data: {
            currency: "usd",
            product_data: {
              name: "Space Booking",
              description: data.description.slice(0, 500),
            },
            unit_amount: data.amountInCents,
          },
          quantity: 1,
        }],
        mode: "payment",
        ui_mode: "embedded_page",
        client_reference_id: data.bookingId,
        // Full payment only — no Klarna/Afterpay/Affirm financing.
        payment_method_types: ["card"],
        return_url: data.returnUrl,
        redirect_on_completion: "if_required",
        ...(data.customerEmail && { customer_email: data.customerEmail }),
        metadata: {
          kind: "booking",
          booking_id: data.bookingId,
          user_id: data.userId,
        },
        payment_intent_data: {
          metadata: {
            kind: "booking",
            booking_id: data.bookingId,
            user_id: data.userId,
          },
        },
      });

      if (!session.client_secret) {
        console.error("[createBookingCheckout] Stripe returned no client_secret", {
          ...logCtx,
          sessionId: session.id,
          status: session.status,
        });
        throw new Error("Stripe did not return a client_secret for this booking checkout session");
      }

      console.log("[createBookingCheckout] session created", { ...logCtx, sessionId: session.id });

      // Persist the Stripe checkout session id on the booking so we can
      // deterministically reconcile payment status later (Check my payment
      // button / safety-net sweep) without relying on the eventually-
      // consistent PaymentIntent search index.
      try {
        const { error: sessionPersistError } = await supabaseAdmin
          .from("bookings")
          .update({ stripe_session_id: session.id } as never)
          .eq("id", data.bookingId);
        if (sessionPersistError) {
          console.error("[createBookingCheckout] failed to persist stripe_session_id", {
            ...logCtx,
            sessionId: session.id,
            error: sessionPersistError.message,
          });
        }
      } catch (persistErr) {
        console.error("[createBookingCheckout] persist stripe_session_id threw", {
          ...logCtx,
          sessionId: session.id,
          error: persistErr instanceof Error ? persistErr.message : String(persistErr),
        });
      }

      return {
        clientSecret: session.client_secret,
        sessionId: session.id,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Include Stripe-specific fields when present for easier debugging in
      // Vercel / Cloudflare logs.
      const stripeMeta = (err && typeof err === "object")
        ? {
            type: (err as { type?: string }).type,
            code: (err as { code?: string }).code,
            statusCode: (err as { statusCode?: number }).statusCode,
            requestId: (err as { requestId?: string }).requestId,
          }
        : undefined;
      console.error("[createBookingCheckout] failed", { ...logCtx, message, stripe: stripeMeta });
      throw new Error(`Booking checkout creation failed: ${message}`);
    }
  });

/**
 * Cancel a member's active Stripe membership subscription. Used when an
 * admin promotes a user to the Admin role — admins should never be billed
 * for a membership plan after promotion.
 */
export const cancelMemberSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { targetUserId: string; environment: StripeEnv }) => {
    if (!data.targetUserId || typeof data.targetUserId !== "string") {
      throw new Error("Invalid targetUserId");
    }
    if (data.environment !== "sandbox" && data.environment !== "live") {
      throw new Error("Invalid environment");
    }
    return data;
  })
  .handler(async ({ data, context }) => {
    // Only admins may cancel another user's subscription.
    const { data: callerRoles } = await supabaseAdmin
      .from("app_roles")
      .select("role")
      .eq("user_id", context.userId);
    const isAdmin = (callerRoles ?? []).some((r) => r.role === "admin");
    if (!isAdmin) throw new Error("Forbidden");

    const { data: member } = await supabaseAdmin
      .from("members")
      .select("stripe_subscription_id,stripe_customer_id")
      .eq("user_id", data.targetUserId)
      .maybeSingle();

    const subId = member?.stripe_subscription_id ?? null;
    const customerId = member?.stripe_customer_id ?? null;

    let cancelled = false;
    if (subId) {
      const stripe = createStripeClient(data.environment);
      try {
        await stripe.subscriptions.cancel(subId);
        cancelled = true;
      } catch (err) {
        console.warn("[cancelMemberSubscription] stripe cancel failed", err);
      }
    }

    // Clear local subscription tracking so the dashboard reflects cancellation
    // immediately even if the webhook hasn't fired yet.
    await supabaseAdmin
      .from("members")
      .update({
        stripe_subscription_id: null,
        auto_renewal: false,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", data.targetUserId);

    if (customerId) {
      await supabaseAdmin
        .from("stripe_subscriptions")
        .update({ status: "canceled", cancel_at_period_end: true })
        .eq("customer_id", customerId);
    }

    return { cancelled, hadSubscription: !!subId };
  });
