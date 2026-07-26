// Server-side authorization helpers that back <ModuleGuard />.
// These run inside server functions (via createServerFn) so a user cannot
// unlock a disabled module by bypassing the client UI — every protected
// server function calls assertModuleEnabled() before touching data.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type ModuleKey =
  | "messaging"
  | "events"
  | "bookings"
  | "analytics"
  | "staff"
  | "notifications"
  | "live_chat"
  | "memberships"
  | "calendar";

// Legacy aliases mirror src/hooks/use-module-enabled.ts so a business_module
// row keyed on either name unlocks the same feature.
const ALIASES: Record<ModuleKey, string[]> = {
  messaging: ["messaging", "chat"],
  live_chat: ["live_chat", "community_chat"],
  events: ["events"],
  bookings: ["bookings", "booking"],
  analytics: ["analytics"],
  staff: ["staff", "employees"],
  notifications: ["notifications"],
  memberships: ["memberships", "membership"],
  // Calendar auto-unlocks when Bookings, Events, or Staff/Employees is on.
  calendar: ["calendar", "bookings", "booking", "events", "staff", "employees"],
};


export class ModuleDisabledError extends Error {
  code = "module_disabled" as const;
  status = 403;
  constructor(public module: ModuleKey) {
    super(`The "${module}" module is not enabled for this business.`);
  }
}

/**
 * Resolves the business_id the caller belongs to. Platform admins may pass
 * an explicit override (impersonation); everyone else is pinned to their own.
 */
export async function resolveCallerBusinessId(
  supabase: SupabaseClient<Database>,
  userId: string,
  overrideBusinessId?: string | null,
): Promise<string | null> {
  if (overrideBusinessId) {
    const { data: isPlatform } = await supabase.rpc("is_platform_admin");
    if (isPlatform) return overrideBusinessId;
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("business_id")
    .eq("id", userId)
    .maybeSingle();
  return (profile?.business_id as string | null) ?? overrideBusinessId ?? null;
}

/**
 * Returns true if ANY alias of `moduleKey` is enabled for this business.
 * Uses the business_module_enabled(uuid, text) RPC that also powers the
 * database write-triggers, so client and server share one source of truth.
 */
export async function isModuleEnabled(
  supabase: SupabaseClient<Database>,
  businessId: string,
  moduleKey: ModuleKey,
): Promise<boolean> {
  const keys = ALIASES[moduleKey] ?? [moduleKey];
  for (const key of keys) {
    const { data, error } = await supabase.rpc("business_module_enabled", {
      _business_id: businessId,
      _module_key: key,
    });
    if (error) continue;
    if (data === true) return true;
  }
  return false;
}

/**
 * Throws ModuleDisabledError when the caller's active business does not
 * have `moduleKey` enabled. Call this at the top of every server function
 * that belongs to a licensed module.
 */
export async function assertModuleEnabled(
  supabase: SupabaseClient<Database>,
  userId: string,
  moduleKey: ModuleKey,
  overrideBusinessId?: string | null,
  context?: { path?: string | null; reason?: string | null },
): Promise<string> {
  const businessId = await resolveCallerBusinessId(supabase, userId, overrideBusinessId);
  if (!businessId) {
    await logModuleBlockedSafe({ userId, moduleKey, businessId: null, reason: "no_business", path: context?.path });
    throw new ModuleDisabledError(moduleKey);
  }
  const ok = await isModuleEnabled(supabase, businessId, moduleKey);
  if (!ok) {
    await logModuleBlockedSafe({ userId, moduleKey, businessId, reason: context?.reason ?? "module_disabled", path: context?.path });
    throw new ModuleDisabledError(moduleKey);
  }
  return businessId;
}

/**
 * Writes an admin_audit_log entry when a user is blocked by server-side
 * ModuleGuard authorization. Uses the service-role admin client so the
 * write always lands regardless of the caller's RLS context. Never
 * throws — audit failures are logged but do not mask the 403.
 */
async function logModuleBlockedSafe(input: {
  userId: string;
  moduleKey: ModuleKey;
  businessId: string | null;
  reason: string;
  path?: string | null;
}): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("admin_audit_log").insert({
      admin_id: input.userId,
      action: "module_blocked",
      target_table: "business_modules",
      target_id: input.businessId,
      reason: `Server-side ModuleGuard denied "${input.moduleKey}" (${input.reason})`,
      metadata: {
        module: input.moduleKey,
        business_id: input.businessId,
        reason: input.reason,
        path: input.path ?? null,
        blocked_at: new Date().toISOString(),
      },
    } as never);
  } catch (err) {
    console.error("[module_blocked_audit_fail]", err, {
      userId: input.userId,
      module: input.moduleKey,
      businessId: input.businessId,
    });
  }
}
