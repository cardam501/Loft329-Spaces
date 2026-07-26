import { createServerFn } from "@tanstack/react-start";
import { launchSchema, subdomainSchema, zodFieldErrors, type LaunchInput } from "./onboarding-schema";

interface ValidateResult {
  ok: boolean;
  errors?: Record<string, string>;
}

/**
 * Server-side validation for the onboarding wizard. Re-validates every field
 * against the shared zod schema and checks subdomain uniqueness against the
 * businesses table. This is intentionally public (no auth) — it only returns
 * pass/fail + field error messages, never secrets.
 */
export const validateOnboarding = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => raw as Partial<LaunchInput>)
  .handler(async ({ data }): Promise<ValidateResult> => {
    const parsed = launchSchema.safeParse(data);
    if (!parsed.success) {
      return { ok: false, errors: zodFieldErrors(parsed.error) };
    }

    // Uniqueness check — use admin client (loaded inside handler to keep it out of the client bundle).
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await supabaseAdmin
      .from("businesses")
      .select("id")
      .or(`slug.eq.${parsed.data.subdomain},subdomain.eq.${parsed.data.subdomain}`)
      .maybeSingle();

    if (existing) {
      return { ok: false, errors: { subdomain: "This subdomain is already taken" } };
    }
    return { ok: true };
  });

/** Lightweight availability check for inline subdomain feedback. */
export const checkSubdomainAvailable = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => raw as { subdomain: string })
  .handler(async ({ data }): Promise<{ available: boolean; reason?: string }> => {
    const parsed = subdomainSchema.safeParse(data.subdomain);
    if (!parsed.success) {
      return { available: false, reason: parsed.error.issues[0]?.message ?? "Invalid subdomain" };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await supabaseAdmin
      .from("businesses")
      .select("id")
      .or(`slug.eq.${parsed.data},subdomain.eq.${parsed.data}`)
      .maybeSingle();
    return existing ? { available: false, reason: "Already taken" } : { available: true };
  });

interface CreateBusinessInput {
  data: Partial<LaunchInput>;
  monthly: number;
}

interface CreateBusinessResult {
  ok: boolean;
  id?: string;
  slug?: string;
  errors?: Record<string, string>;
  message?: string;
}

/**
 * Creates the business row using the admin client so onboarding is not blocked
 * by RLS (the signing-up user has no admin role yet). Re-validates input and
 * enforces subdomain uniqueness server-side.
 */
export const createBusinessFromOnboarding = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => raw as CreateBusinessInput)
  .handler(async ({ data: input }): Promise<CreateBusinessResult> => {
    const parsed = launchSchema.safeParse(input.data);
    if (!parsed.success) {
      return { ok: false, errors: zodFieldErrors(parsed.error) };
    }
    const d = parsed.data;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: existing } = await supabaseAdmin
      .from("businesses")
      .select("id")
      .or(`slug.eq.${d.subdomain},subdomain.eq.${d.subdomain}`)
      .maybeSingle();
    if (existing) {
      return { ok: false, errors: { subdomain: "This subdomain is already taken" } };
    }

    const payload = {
      name: d.businessName,
      slug: d.subdomain,
      subdomain: d.subdomain,
      status: "Active",
      branding: {
        logo_url: d.logoUrl || null,
        banner_url: d.bannerUrl || null,
        primary_color: d.primaryColor,
        secondary_color: d.secondaryColor,
        industry_template: d.industry,
        concierge_setup: d.conciergeSetup,
        billing: {
          last4: d.billingCardLast4,
          zip: d.billingZip,
          mrr: input.monthly ?? 0,
        },
        stripe_connect: { connected: d.stripeConnected },
      },
      feature_overrides: d.modules,
    };

    const { data: inserted, error } = await supabaseAdmin
      .from("businesses")
      .upsert(payload, { onConflict: "slug" })
      .select("id, slug")
      .single();

    if (error) {
      return { ok: false, message: error.message };
    }

    // Seed business_modules from the licensed feature set chosen in onboarding.
    // Anything not explicitly selected is stored as disabled — no more
    // silent "all modules on" fallback.
    const MODULE_KEYS = [
      "messaging", "events", "bookings", "analytics",
      "staff", "notifications", "live_chat", "memberships",
    ] as const;
    const chosen = (d.modules ?? {}) as Record<string, boolean>;
    const aliasEnabled = (k: string): boolean => {
      const aliases: Record<string, string[]> = {
        messaging: ["messaging", "chat", "live_chat"],
        live_chat: ["live_chat", "chat", "messaging"],
        memberships: ["memberships", "membership"],
        bookings: ["bookings", "booking"],
      };
      const keys = aliases[k] ?? [k];
      return keys.some((key) => chosen[key] === true);
    };
    const moduleRows = MODULE_KEYS.map((k) => ({
      business_id: inserted.id,
      module_key: k,
      enabled: aliasEnabled(k),
    }));
    await supabaseAdmin
      .from("business_modules")
      .upsert(moduleRows, { onConflict: "business_id,module_key" });

    // Create (or find) the admin user for this business and assign the admin role.
    let adminUserId: string | undefined;
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: d.adminEmail,
      password: d.adminPassword,
      email_confirm: true,
      user_metadata: { display_name: d.businessName },
    });
    if (created?.user?.id) {
      adminUserId = created.user.id;
    } else if (createErr) {
      // User may already exist — look them up by email so we can still grant the role.
      try {
        let page = 1;
        while (!adminUserId && page < 20) {
          const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
          const match = list?.users.find(
            (u) => (u.email ?? "").toLowerCase() === d.adminEmail.toLowerCase(),
          );
          if (match) adminUserId = match.id;
          if (!list || list.users.length < 200) break;
          page += 1;
        }
      } catch {
        /* fall through */
      }
    }

    if (adminUserId) {
      await supabaseAdmin
        .from("app_roles")
        .upsert(
          { user_id: adminUserId, business_id: inserted.id, role: "admin" },
          { onConflict: "user_id,role" },
        );
    }

    return { ok: true, id: inserted.id, slug: inserted.slug };
  });

