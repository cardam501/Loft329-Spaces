import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { installTenantFetch, setActiveTenantId } from "@/integrations/supabase/tenant-fetch";
import { getTenantBySlug } from "@/lib/tenant.functions";

export type TenantStatus =
  | "Draft"
  | "Setup Incomplete"
  | "Payment Required"
  | "Active"
  | "Suspended"
  | "Internal Use";

export interface TenantBranding {
  logo_url: string | null;
  banner_url: string | null;
  primary_color: string;
  secondary_color: string;
  surface_bg: string;
  tagline: string;
}

export interface Tenant {
  business_id: string;
  name: string;
  subdomain: string;
  custom_domain: string | null;
  status: TenantStatus;
  branding: TenantBranding;
}

const DEFAULT_BRANDING: TenantBranding = {
  logo_url: null,
  banner_url: null,
  primary_color: "#2d2d2d",
  secondary_color: "#b87333",
  surface_bg: "#f5f3ee",
  tagline: "",
};


// Seed registry — used only as a first-paint fallback before the DB fetch
// resolves. The active tenant is always the one whose `slug` matches the
// current `?tenant=` query param (or persisted `localStorage` value).
const SEED_TENANTS: Record<string, Tenant> = {
  loft329: {
    business_id: "11111111-1111-4111-8111-111111111329",
    name: "Loft329",
    subdomain: "loft329",
    custom_domain: null,
    status: "Internal Use",
    branding: {
      logo_url: null,
      banner_url: null,
      primary_color: "#2d2d2d",
      secondary_color: "#b87333",
      surface_bg: "#f5f3ee",
      tagline: "A members studio for creators",
    },

  },
};

// Live registry mutated at runtime as slugs are resolved from the DB.
const REGISTRY: Record<string, Tenant> = { ...SEED_TENANTS };

// ---------- WCAG contrast helpers ----------
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r: number, g: number, b: number): string {
  const to = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}
function relLuminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: string, b: string): number {
  const la = relLuminance(hexToRgb(a));
  const lb = relLuminance(hexToRgb(b));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}
function pickForeground(bg: string): string {
  return contrast(bg, "#ffffff") >= contrast(bg, "#0d0d0d") ? "#ffffff" : "#0d0d0d";
}
function ensureReadable(color: string, surface: string, target = 4.5): string {
  if (contrast(color, surface) >= target) return color;
  const dark = "#0d0d0d";
  const light = "#ffffff";
  const towards = contrast(surface, dark) > contrast(surface, light) ? dark : light;
  let lo = 0;
  let hi = 1;
  let best = color;
  for (let i = 0; i < 12; i++) {
    const t = (lo + hi) / 2;
    const candidate = mix(color, towards, t);
    if (contrast(candidate, surface) >= target) {
      best = candidate;
      hi = t;
    } else {
      lo = t;
    }
  }
  return best;
}

interface TenantContextValue {
  tenant: Tenant;
  activeSlug: string;
  setTenantBySlug: (slug: string) => Promise<void>;
  /** Legacy alias — `id` is treated as a slug (or business_id fallback). */
  setTenantById: (idOrSlug: string) => void;
  availableTenants: Tenant[];
  impersonate: (tenant: Tenant) => void;
  exitImpersonation: () => void;
  isImpersonating: boolean;
  baseTenant: Tenant;
  /** Re-fetch the active tenant from the DB and re-hydrate branding. */
  refreshTenant: () => Promise<void>;
}


const TenantContext = createContext<TenantContextValue | null>(null);
const STORAGE_KEY = "lovable.active_tenant";
const IMPERSONATION_KEY = "lovable.impersonating";
const IMPERSONATION_DATA_KEY = "lovable.impersonating_data";

function readInitialSlug(): string {
  if (typeof window === "undefined") return "loft329";
  try {
    const qp = new URLSearchParams(window.location.search).get("tenant");
    if (qp) return qp.trim().toLowerCase();
  } catch { /* ignore */ }
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored) return stored;
  return "loft329";
}

function findInRegistry(slug: string): Tenant | undefined {
  if (REGISTRY[slug]) return REGISTRY[slug];
  return Object.values(REGISTRY).find((t) => t.subdomain === slug);
}

function resolveInitialTenant(slug: string): Tenant {
  return findInRegistry(slug) ?? REGISTRY.loft329;
}

function resolveImpersonation(): Tenant | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(IMPERSONATION_DATA_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Tenant>;
    if (!parsed.business_id || !parsed.name) return null;
    return {
      business_id: parsed.business_id,
      name: parsed.name,
      subdomain: parsed.subdomain ?? parsed.business_id,
      custom_domain: parsed.custom_domain ?? null,
      status: (parsed.status as TenantStatus) ?? "Active",
      branding: { ...DEFAULT_BRANDING, ...(parsed.branding ?? {}) },
    };
  } catch {
    return null;
  }
}

function sameTenant(a: Tenant, b: Tenant): boolean {
  return a.business_id === b.business_id || a.subdomain === b.subdomain || a.business_id === b.subdomain || a.subdomain === b.business_id;
}

export function applyBranding(tenant: { branding: TenantBranding; business_id?: string }) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const { primary_color: primary, secondary_color: secondary, surface_bg: bg } = tenant.branding;

  const primaryFg = pickForeground(primary);
  const secondaryFg = pickForeground(secondary);
  const primaryInk = ensureReadable(primary, bg, 4.5);
  const secondaryInk = ensureReadable(secondary, bg, 4.5);
  const primaryInkOnWhite = ensureReadable(primary, "#ffffff", 4.5);
  const secondaryInkOnWhite = ensureReadable(secondary, "#ffffff", 4.5);
  // Guaranteed-legible text colors chosen against the tenant background.
  const textMain = pickForeground(bg); // "#ffffff" or "#0d0d0d"
  const textMuted = textMain === "#ffffff"
    ? mix("#ffffff", bg, 0.35) // soft white on dark bg
    : mix("#0d0d0d", bg, 0.35); // soft ink on light bg

  root.style.setProperty("--business-primary", primary);
  root.style.setProperty("--business-secondary", secondary);
  root.style.setProperty("--business-bg", bg);
  // Wire the tenant surface color into the app background so branding
  // "Background" is actually visible across every page.
  root.style.setProperty("--background", bg);
  root.style.setProperty("--business-primary-foreground", primaryFg);
  root.style.setProperty("--business-secondary-foreground", secondaryFg);
  root.style.setProperty("--business-primary-ink", primaryInk);
  root.style.setProperty("--business-secondary-ink", secondaryInk);
  root.style.setProperty("--business-primary-ink-on-white", primaryInkOnWhite);
  root.style.setProperty("--business-secondary-ink-on-white", secondaryInkOnWhite);
  root.style.setProperty("--business-text-main", textMain);
  root.style.setProperty("--business-text-muted", textMuted);
  if (tenant.business_id) root.dataset.tenant = tenant.business_id;
}


if (typeof window !== "undefined") {
  installTenantFetch();
}

const LOFT329_ID = REGISTRY.loft329.business_id;

function dtoToTenant(slug: string, dto: {
  business_id: string;
  name: string;
  subdomain: string;
  status: string;
  branding: {
    logo_url: string | null;
    banner_url?: string | null;
    primary_color: string;
    secondary_color: string;
    surface_bg: string;
    tagline: string;
  };
}): Tenant {
  return {
    business_id: dto.business_id,
    name: dto.name,
    subdomain: dto.subdomain || slug,
    custom_domain: null,
    status: (dto.status as TenantStatus) ?? "Active",
    branding: {
      logo_url: dto.branding.logo_url,
      banner_url: dto.branding.banner_url ?? null,
      primary_color: dto.branding.primary_color,
      secondary_color: dto.branding.secondary_color,
      surface_bg: dto.branding.surface_bg,
      tagline: dto.branding.tagline,
    },
  };

}

export function TenantProvider({ children }: { children: ReactNode }) {
  const [activeSlug, setActiveSlug] = useState<string>(() => readInitialSlug());
  const [baseTenant, setBaseTenant] = useState<Tenant>(() => {
    const t = resolveInitialTenant(readInitialSlug());
    if (t.business_id === LOFT329_ID) return { ...t, status: "Internal Use" };
    return t;
  });
  const [impersonated, setImpersonated] = useState<Tenant | null>(() => {
    const restored = resolveImpersonation();
    if (restored && typeof window !== "undefined") {
      // Set the x-tenant-id header synchronously so the very first fetch
      // after a page refresh already carries the impersonated tenant.
      setActiveTenantId(restored.business_id);
      // Re-establish the super_admin_session marker if it was lost (e.g.
      // a fresh tab restoring impersonation from localStorage).
      try {
        if (!window.sessionStorage.getItem("super_admin_session")) {
          window.sessionStorage.setItem(
            "super_admin_session",
            JSON.stringify({ impersonating_business_id: restored.business_id, restored_at: Date.now() }),
          );
        }
      } catch { /* ignore */ }
    }
    return restored;
  });
  const [availableTenants, setAvailableTenants] = useState<Tenant[]>(() => Object.values(REGISTRY));
  const inflight = useRef<Record<string, Promise<Tenant | null>>>({});

  const tenant = impersonated ?? baseTenant;

  useEffect(() => {
    applyBranding(tenant);
    setActiveTenantId(tenant.business_id);
  }, [tenant]);

  const resolveFromDB = useCallback(async (slug: string): Promise<Tenant | null> => {
    if (!slug) return null;
    if (!inflight.current[slug]) {
      inflight.current[slug] = (async () => {
        try {
          const dto = await getTenantBySlug({ data: { slug } });
          if (!dto) return null;
          const next = dtoToTenant(slug, dto);
          REGISTRY[slug] = next;
          if (dto.subdomain && dto.subdomain !== slug) REGISTRY[dto.subdomain] = next;
          setAvailableTenants(Object.values(REGISTRY));
          return next;
        } catch {
          return null;
        }
      })();
    }
    return inflight.current[slug];
  }, []);

  // Hydrate active slug from DB on mount + whenever it changes.
  useEffect(() => {
    let cancelled = false;
    void resolveFromDB(activeSlug).then((next) => {
      if (cancelled || !next) return;
      const normalized =
        next.business_id === LOFT329_ID ? { ...next, status: "Internal Use" as const } : next;
      setBaseTenant(normalized);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(STORAGE_KEY, activeSlug);
      }
    });
    return () => { cancelled = true; };
  }, [activeSlug, resolveFromDB]);

  // Keep stored impersonation data fresh so logo/background changes are not
  // stuck behind stale localStorage snapshots.
  useEffect(() => {
    if (!impersonated) return;
    let cancelled = false;
    const key = impersonated.subdomain || impersonated.business_id;
    void resolveFromDB(key).then((next) => {
      if (cancelled || !next || !sameTenant(next, impersonated)) return;
      setImpersonated(next);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(IMPERSONATION_DATA_KEY, JSON.stringify(next));
      }
    });
    return () => { cancelled = true; };
  }, [impersonated?.business_id, impersonated?.subdomain, resolveFromDB]);

  // Cross-tab synchronization: react to localStorage changes made by other
  // tabs so the impersonation banner, active tenant, and x-tenant-id header
  // stay consistent everywhere. Also re-sync on tab focus / visibility.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncImpersonation = () => {
      const restored = resolveImpersonation();
      setImpersonated((current) => {
        // No change → keep the same reference to avoid re-renders.
        if (!restored && !current) return current;
        if (restored && current && sameTenant(restored, current)) return current;
        return restored;
      });
      try {
        if (restored) {
          setActiveTenantId(restored.business_id);
          if (!window.sessionStorage.getItem("super_admin_session")) {
            window.sessionStorage.setItem(
              "super_admin_session",
              JSON.stringify({ impersonating_business_id: restored.business_id, restored_at: Date.now() }),
            );
          }
        } else {
          window.sessionStorage.removeItem("super_admin_session");
        }
      } catch { /* ignore */ }
    };

    const syncActiveSlug = () => {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored && stored !== activeSlug) {
        setActiveSlug(stored);
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.storageArea && e.storageArea !== window.localStorage) return;
      if (!e.key || e.key === IMPERSONATION_KEY || e.key === IMPERSONATION_DATA_KEY) {
        syncImpersonation();
      }
      if (!e.key || e.key === STORAGE_KEY) {
        syncActiveSlug();
      }
    };

    const onFocus = () => {
      syncImpersonation();
      syncActiveSlug();
      // Always reassert the header in case another tab cleared it.
      const restored = resolveImpersonation();
      setActiveTenantId(restored?.business_id ?? baseTenant.business_id);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") onFocus();
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeSlug, baseTenant.business_id]);

  const setTenantBySlug = useCallback(async (slug: string) => {
    const clean = slug.trim().toLowerCase();
    setActiveSlug(clean);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, clean);
    }
    // Sync-render existing registry match immediately for snappy switching.
    const seed = findInRegistry(clean);
    if (seed) {
      const normalized =
        seed.business_id === LOFT329_ID ? { ...seed, status: "Internal Use" as const } : seed;
      setBaseTenant(normalized);
    }
    await resolveFromDB(clean);
  }, [resolveFromDB]);

  // Legacy: consumers used to call setTenantById(businessId). Prefer slug now.
  const setTenantById = useCallback((idOrSlug: string) => {
    // Try slug first, then match by business_id across the live registry.
    const bySlug = findInRegistry(idOrSlug);
    const target = bySlug ?? Object.values(REGISTRY).find((t) => t.business_id === idOrSlug);
    const slug = target ? Object.keys(REGISTRY).find((k) => REGISTRY[k] === target) ?? target.subdomain : idOrSlug;
    void setTenantBySlug(slug);
  }, [setTenantBySlug]);

  const impersonate = useCallback((target: Tenant) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(IMPERSONATION_KEY, target.business_id);
      window.localStorage.setItem(IMPERSONATION_DATA_KEY, JSON.stringify(target));
      // Marker so the app knows a super admin is impersonating; the actual
      // Supabase auth session is untouched (super admin remains signed in).
      try {
        window.sessionStorage.setItem(
          "super_admin_session",
          JSON.stringify({ impersonating_business_id: target.business_id, started_at: Date.now() }),
        );
      } catch { /* ignore */ }
    }
    setImpersonated(target);
  }, []);

  const exitImpersonation = useCallback(() => {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(IMPERSONATION_KEY);
      window.localStorage.removeItem(IMPERSONATION_DATA_KEY);
      try { window.sessionStorage.removeItem("super_admin_session"); } catch { /* ignore */ }
    }
    setImpersonated(null);
  }, []);

  const refreshTenant = useCallback(async () => {
    // Bust the resolveFromDB in-flight cache so we actually re-fetch.
    const key = (impersonated?.subdomain || impersonated?.business_id || activeSlug || "").toString();
    if (!key) return;
    delete inflight.current[key];
    const next = await resolveFromDB(key);
    if (!next) return;
    if (impersonated && sameTenant(next, impersonated)) {
      setImpersonated(next);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(IMPERSONATION_DATA_KEY, JSON.stringify(next));
      }
    } else {
      const normalized =
        next.business_id === LOFT329_ID ? { ...next, status: "Internal Use" as const } : next;
      setBaseTenant(normalized);
    }
  }, [activeSlug, impersonated, resolveFromDB]);

  const value = useMemo<TenantContextValue>(
    () => ({
      tenant,
      baseTenant,
      activeSlug,
      availableTenants,
      setTenantBySlug,
      setTenantById,
      impersonate,
      exitImpersonation,
      isImpersonating: impersonated !== null,
      refreshTenant,
    }),
    [tenant, baseTenant, activeSlug, availableTenants, impersonated, setTenantBySlug, setTenantById, impersonate, exitImpersonation, refreshTenant],
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    const fallback = { ...REGISTRY.loft329, status: "Internal Use" as TenantStatus };
    return {
      tenant: fallback,
      baseTenant: fallback,
      activeSlug: "loft329",
      availableTenants: Object.values(REGISTRY),
      setTenantBySlug: async () => {},
      setTenantById: () => {},
      impersonate: () => {},
      exitImpersonation: () => {},
      isImpersonating: false,
      refreshTenant: async () => {},
    };
  }

  return ctx;
}

/** @deprecated Use useTenant().availableTenants. Kept for legacy tests. */
export const TENANTS = REGISTRY;
