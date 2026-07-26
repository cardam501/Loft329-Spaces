import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { getMyPermissions } from "@/lib/custom-permissions.functions";
import {
  levelSatisfies,
  type PermissionLevel,
  type PermissionMap,
  type PermissionModuleKey,
} from "@/lib/custom-permissions";

export function useCustomPermissions() {
  const { user, isAdmin } = useAuth();
  const { tenant } = useTenant();
  const fn = useServerFn(getMyPermissions);

  const enabled = !!user && !!tenant.business_id && !isAdmin;

  const { data, isLoading } = useQuery({
    queryKey: ["custom-permissions", user?.id, tenant.business_id],
    queryFn: async () => fn({ data: { business_id: tenant.business_id } }),
    enabled,
    staleTime: 30_000,
  });

  const permissions: PermissionMap = isAdmin ? {} : (data?.permissions ?? {});

  return {
    isAdmin,
    role: data?.role ?? null,
    permissions,
    loading: enabled && isLoading,
    can(module: PermissionModuleKey, minLevel: PermissionLevel = "view"): boolean {
      if (isAdmin) return true;
      return levelSatisfies(permissions[module], minLevel);
    },
  };
}
