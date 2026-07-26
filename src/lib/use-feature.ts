import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";

interface FeatureMap {
  [key: string]: boolean;
}

/**
 * Returns the active feature toggles for the currently active tenant (or
 * impersonated business). Reads businesses.feature_overrides + package_features.
 */
export function useFeatures(): { features: FeatureMap; loading: boolean } {
  const { tenant } = useTenant();

  const { data, isLoading } = useQuery({
    queryKey: ["tenant-features", tenant.business_id],
    queryFn: async (): Promise<FeatureMap> => {
      // Resolve business row by id (tenant.business_id is a UUID)
      const { data: biz } = await supabase
        .from("businesses")
        .select("id, package_id, feature_overrides")
        .eq("id", tenant.business_id)
        .maybeSingle();
      if (!biz) return {};

      const overrides = (biz.feature_overrides ?? {}) as Record<string, boolean>;
      const { data: pkgFeatures } = await supabase
        .from("package_features")
        .select("feature_key, enabled")
        .eq("package_id", biz.package_id ?? "");

      const { data: modules } = await supabase
        .from("business_modules")
        .select("module_key, enabled")
        .eq("business_id", biz.id);

      const result: FeatureMap = {};
      for (const row of pkgFeatures ?? []) {
        result[row.feature_key] = row.enabled;
      }
      for (const row of modules ?? []) {
        result[row.module_key] = row.enabled;
      }
      for (const [k, v] of Object.entries(overrides)) {
        result[k] = Boolean(v);
      }
      return result;
    },
    staleTime: 10_000,
  });

  return { features: data ?? {}, loading: isLoading };
}

export function useFeature(key: string): boolean {
  const { features } = useFeatures();
  return features[key] ?? false;
}
