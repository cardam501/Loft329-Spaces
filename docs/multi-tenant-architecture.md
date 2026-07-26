# 329 Platform — Multi-Tenant Architecture (Phase 5)

Reference manifest for the white-label SaaS engine. Three layers cooperate to
keep every request scoped to a single tenant: the **client runtime**, the
**fetch middleware**, and **PostgreSQL RLS**.

---

## 1. Runtime resolution of `business_id`

File: `src/lib/tenant-context.tsx`

`TenantProvider` resolves the active tenant in this order:

1. `localStorage["lovable.active_tenant"]` (slug) — set by the Dev Switcher
   and persisted across reloads.
2. Subdomain match against `TENANTS[*].subdomain` (e.g. `ananda.app → Ananda`).
3. Fallback to `loft329` (internal tenant).

Platform admins may **impersonate** a tenant via `impersonate(target)`. The
impersonated tenant is stored under `lovable.impersonating_data` and overrides
`baseTenant` until `exitImpersonation()` is called. `ImpersonationBanner`
makes this state visible at all times.

Whenever the active tenant changes, `applyBranding(tenant)` runs and
`setActiveTenantId(tenant.business_id)` updates the fetch middleware.

### Fetch middleware

File: `src/integrations/supabase/tenant-fetch.ts`

`installTenantFetch()` monkey-patches `globalThis.fetch`. Any request whose
host matches `VITE_SUPABASE_URL` automatically receives an
`x-tenant-id: <business_id>` header. This is the single source of truth the
database uses to scope rows — components never pass the tenant id manually.

---

## 2. Database session variable + RLS

Migration: `supabase/migrations/20260624105907_*.sql`

- `public.current_tenant_id()` reads
  `current_setting('request.headers', true)::json ->> 'x-tenant-id'`,
  casts it to `uuid`, and returns it. Marked `STABLE` `SECURITY DEFINER`
  with a locked `search_path`.
- `public.is_platform_admin()` short-circuits the check for staff.
- Every tenant-scoped table (`spaces`, `bookings`, `events`, `members`,
  `pricing_rules`, …) has a single policy applied to **all** operations:

  ```sql
  USING (business_id = public.current_tenant_id() OR public.is_platform_admin())
  WITH CHECK (business_id = public.current_tenant_id() OR public.is_platform_admin())
  ```

PostgREST receives the `x-tenant-id` header from the patched fetch and exposes
it via `request.headers`, so RLS evaluates per request without any client
trust. A suspended/missing header yields `NULL`, which fails the predicate and
returns zero rows — cross-tenant leaks are impossible at the database layer.

---

## 3. Dynamic palette + WCAG-safe fallbacks

File: `src/lib/tenant-context.tsx` → `applyBranding()`
File: `src/styles.css` (token declarations)

Each tenant ships three raw brand inputs: `primary_color`,
`secondary_color`, `surface_bg`. `applyBranding` derives **six** CSS variables
at runtime using a WCAG luminance/contrast engine:

| Token                                     | Purpose                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| `--business-primary` / `--business-secondary` | Raw brand fills (buttons, badges, progress bars).                                  |
| `--business-primary-foreground`           | `pickForeground()` → `#fff` or `#0d0d0d`, whichever beats the brand fill (≥4.5:1).    |
| `--business-secondary-foreground`         | Same for the secondary fill.                                                         |
| `--business-primary-ink`                  | `ensureReadable(primary, surface_bg)` — brand-tinted text on the page background.    |
| `--business-secondary-ink`                | Same for secondary.                                                                  |
| `--business-primary-ink-on-white`         | `ensureReadable(primary, #fff)` — brand text on cards/tables.                        |
| `--business-secondary-ink-on-white`       | Same for secondary.                                                                  |

`ensureReadable()` binary-searches a mix between the brand color and the
nearer contrast extreme (`#000` or `#fff`) until the ratio passes 4.5:1. This
means any palette — neon, pastel, all-white — auto-darkens its text variant
without losing brand hue on fills.

### Component contract

- Use `--business-primary` / `--business-secondary` for **fills only**.
- Pair them with the matching `-foreground` token for text on that fill.
- For brand-colored text on the page (`bg-background`) use `*-ink`.
- For brand-colored text on cards/tables (`bg-white`) use `*-ink-on-white`.
- Never hardcode `text-white` or `text-[#hex]` on a brand surface.

---

## 4. Dev Sandbox

`src/components/dev/DevBusinessSwitcher.tsx` only mounts when:

- `import.meta.env.DEV` is true, **or**
- `localStorage["lovable.dev_switcher"] === "1"` (manual QA opt-in).

Production builds without the flag never render the widget.
