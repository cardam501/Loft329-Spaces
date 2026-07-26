import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface TenantDTO {
  business_id: string;
  slug: string;
  subdomain: string;
  name: string;
  status: string;
  branding: {
    logo_url: string | null;
    banner_url: string | null;
    primary_color: string;
    secondary_color: string;
    surface_bg: string;
    tagline: string;
  };
}

const DEFAULT_BRANDING = {
  logo_url: null as string | null,
  banner_url: null as string | null,
  primary_color: "#2d2d2d",
  secondary_color: "#b87333",
  surface_bg: "#f5f3ee",
  tagline: "",
};

function normalizeBranding(raw: unknown): TenantDTO["branding"] {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_BRANDING };
  const b = raw as Record<string, unknown>;
  const stringValue = (...keys: string[]) => {
    for (const key of keys) {
      const value = b[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    return undefined;
  };
  return {
    logo_url: stringValue("logo_url", "logoUrl", "logo", "logoURL") ?? null,
    banner_url: stringValue("banner_url", "bannerUrl", "banner", "bannerURL") ?? null,
    primary_color: stringValue("primary_color", "primaryColor", "brand_primary") ?? DEFAULT_BRANDING.primary_color,
    secondary_color: stringValue("secondary_color", "secondaryColor", "brand_secondary") ?? DEFAULT_BRANDING.secondary_color,
    surface_bg: stringValue("surface_bg", "surfaceBg", "background_color", "backgroundColor", "bg_color", "page_background") ?? DEFAULT_BRANDING.surface_bg,
    tagline: stringValue("tagline", "slogan") ?? "",
  };
}

function toDTO(row: {
  id: string;
  name: string;
  slug: string;
  subdomain: string | null;
  status: string;
  branding: unknown;
}): TenantDTO {
  return {
    business_id: row.id,
    slug: row.slug,
    subdomain: row.subdomain ?? row.slug,
    name: row.name,
    status: row.status,
    branding: normalizeBranding(row.branding),
  };
}

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

/**
 * Public tenant lookup used by the browser TenantProvider to hydrate the
 * active workspace from `?tenant=<slug>`. Reads through the publishable key
 * against the existing anon SELECT policy on public.businesses; only safe
 * columns are projected.
 */
export const getTenantBySlug = createServerFn({ method: "GET" })
  .inputValidator((raw: unknown) => raw as { slug: string })
  .handler(async ({ data }): Promise<TenantDTO | null> => {
    const slug = (data.slug ?? "").toString().trim().toLowerCase();
    if (!slug) return null;
    const sb = publicClient();
    const { data: row } = await sb
      .from("businesses")
      .select("id, name, slug, subdomain, status, branding")
      .or(`slug.eq.${slug},subdomain.eq.${slug}`)
      .maybeSingle();
    return row ? toDTO(row) : null;
  });

/**
 * Public list of every business workspace. Used by the login form so users
 * can pick which workspace they're signing into before submitting.
 * Reads through the publishable key against the anon SELECT policy on
 * public.businesses.
 */
export const listPublicWorkspaces = createServerFn({ method: "GET" }).handler(
  async (): Promise<TenantDTO[]> => {
    const sb = publicClient();
    const { data, error } = await sb
      .from("businesses")
      .select("id, name, slug, subdomain, status, branding")
      .order("name", { ascending: true });
    if (error || !data) return [];
    return data.map(toDTO);
  },
);

/**
 * Every workspace the signed-in user can access. Platform / super admins
 * see every business row; other users see rows they have an app_roles
 * assignment against.
 */
export const listMyWorkspaces = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TenantDTO[]> => {
    const { supabase, userId } = context;

    const { data: roles } = await supabase
      .from("app_roles")
      .select("business_id, role")
      .eq("user_id", userId);

    const isPlatformAdmin = (roles ?? []).some((r) =>
      ["platform_admin", "super_admin", "admin"].includes(r.role as string),
    );

    let query = supabase
      .from("businesses")
      .select("id, name, slug, subdomain, status, branding")
      .order("name", { ascending: true });

    if (!isPlatformAdmin) {
      const ids = Array.from(
        new Set((roles ?? []).map((r) => r.business_id).filter((id): id is string => !!id)),
      );
      if (ids.length === 0) return [];
      query = query.in("id", ids);
    }

    const { data, error } = await query;
    if (error) return [];
    return (data ?? []).map(toDTO);
  });
