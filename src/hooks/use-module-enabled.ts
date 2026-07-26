import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";
import { useFeatures } from "@/lib/use-feature";

export type ModuleKey =
  | "messaging" | "events" | "bookings" | "analytics"
  | "staff" | "notifications" | "live_chat" | "memberships"
  | "calendar";

// Map every legacy ModuleKey to the possible feature keys stored across
// package_features, business_modules and businesses.feature_overrides.
const ALIASES: Record<ModuleKey, string[]> = {
  messaging: ["messaging", "chat"],
  live_chat: ["live_chat", "community_chat"],
  events: ["events"],
  bookings: ["bookings", "booking"],
  analytics: ["analytics"],
  // "staff" and "employees" are the same licensed module ("Staff / Employees").
  staff: ["staff", "employees"],
  notifications: ["notifications"],
  memberships: ["memberships", "membership"],
  // Calendar is licensed on its own but auto-enabled whenever Bookings,
  // Events, or Staff/Employees is licensed. Any of those keys unlocks it.
  calendar: ["calendar", "bookings", "booking", "events", "staff", "employees"],
};

/**
 * Strict feature check. Returns `false` until the tenant's licensed feature
 * map has loaded, so gates never flash-enable before the real state arrives.
 * Any of the aliased keys being `true` counts as enabled.
 */
export function useModuleEnabled(key: ModuleKey): boolean {
  const { features, loading } = useFeatures();
  if (loading) return false;
  const aliases = ALIASES[key] ?? [key];
  return aliases.some((k) => features[k] === true);
}


/** Same as `useModuleEnabled` but also surfaces the loading state. */
export function useModuleState(key: ModuleKey): { enabled: boolean; loading: boolean } {
  const { features, loading } = useFeatures();
  const aliases = ALIASES[key] ?? [key];
  const enabled = aliases.some((k) => features[k] === true);
  return { enabled, loading };
}

export async function setModuleEnabled(
  businessId: string, key: ModuleKey, enabled: boolean, userId?: string,
) {
  await supabase.from("business_modules").upsert(
    { business_id: businessId, module_key: key, enabled, updated_by: userId ?? null, updated_at: new Date().toISOString() } as never,
    { onConflict: "business_id,module_key" },
  );
}

/**
 * Hook helper to invalidate the tenant feature cache after a mutation.
 * Prefer this over the removed in-memory cache so React Query drives updates.
 */
export function useInvalidateFeatures() {
  const qc = useQueryClient();
  const { tenant } = useTenant();
  return () => qc.invalidateQueries({ queryKey: ["tenant-features", tenant.business_id] });
}
