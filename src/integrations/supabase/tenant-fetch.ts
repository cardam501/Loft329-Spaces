/**
 * Tenant-aware fetch wrapper.
 *
 * Monkey-patches `globalThis.fetch` once so every outgoing request targeting
 * the Supabase URL automatically carries an `x-tenant-id` header. The
 * Postgres helper `public.current_tenant_id()` reads that header so future
 * RLS policies can scope reads/writes to the active business.
 *
 * Why this approach: `src/integrations/supabase/client.ts` is auto-generated
 * and cannot be edited, and its `global.fetch` is captured at client-create
 * time. Patching the global fetch lets the existing `supabase` client (and
 * any future ones) pick up the tenant header transparently.
 */

let activeTenantId: string | null = null;
let patched = false;

const SUPABASE_HOST = (() => {
  const url =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_SUPABASE_URL) ||
    (typeof process !== "undefined" && process.env?.SUPABASE_URL) ||
    "";
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
})();

export function setActiveTenantId(id: string | null): void {
  activeTenantId = id;
}

export function getActiveTenantId(): string | null {
  return activeTenantId;
}

function targetsSupabase(url: string): boolean {
  if (!SUPABASE_HOST) return false;
  try {
    return new URL(url, "http://x").host === SUPABASE_HOST;
  } catch {
    return false;
  }
}

export function installTenantFetch(): void {
  if (patched || typeof globalThis === "undefined" || !globalThis.fetch) return;
  patched = true;

  const originalFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;

    if (!activeTenantId || !targetsSupabase(url)) {
      return originalFetch(input as RequestInfo, init);
    }

    const headers = new Headers(
      input instanceof Request ? input.headers : init?.headers,
    );
    headers.set("x-tenant-id", activeTenantId);

    if (input instanceof Request) {
      return originalFetch(new Request(input, { headers }));
    }
    return originalFetch(input as RequestInfo, { ...init, headers });
  }) as typeof fetch;
}
