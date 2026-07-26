import { type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useModuleState, type ModuleKey } from "@/hooks/use-module-enabled";
import { useTenant } from "@/lib/tenant-context";
import { checkModuleAccess } from "@/lib/module-access.functions";
import { ModuleNotEnabled } from "./ModuleNotEnabled";

export function ModuleGuard({
  module, label, children,
}: { module: ModuleKey; label: string; children: ReactNode }) {
  const { enabled, loading } = useModuleState(module);
  const { tenant } = useTenant();
  const check = useServerFn(checkModuleAccess);

  // Server-side verification — even if a user tampered with the client
  // feature cache, this call hits the DB and returns the authoritative answer.
  const { data: serverAllowed, isLoading: serverLoading } = useQuery({
    queryKey: ["module-access", module, tenant.business_id],
    queryFn: async () => {
      const res = await check({ data: { module, business_id: tenant.business_id } });
      return res.allowed;
    },
    staleTime: 30_000,
  });

  if (loading || serverLoading) {
    return (
      <div className="container-editorial py-16 text-center text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }
  if (!enabled || serverAllowed === false) {
    return <ModuleNotEnabled moduleLabel={label} />;
  }
  return <>{children}</>;
}
