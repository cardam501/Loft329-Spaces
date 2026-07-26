import { useTenant } from "@/lib/tenant-context";
import { Button } from "@/components/ui/button";
import { X, AlertTriangle } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";

export function ImpersonationBanner() {
  const { isImpersonating, tenant, exitImpersonation } = useTenant();
  const navigate = useNavigate();
  if (!isImpersonating) return null;

  const handleExit = () => {
    exitImpersonation();
    navigate({ to: "/platform" });
  };

  return (
    <div
      className="sticky top-0 z-[100] flex items-center justify-between gap-3 border-b px-4 py-2 text-sm text-white shadow"
      style={{
        background: `linear-gradient(90deg, ${tenant.branding.primary_color}, ${tenant.branding.secondary_color})`,
      }}
      role="alert"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span className="truncate font-medium">
          IMPERSONATING <span className="font-bold">{tenant.name}</span>
        </span>
        <span className="hidden sm:inline opacity-90">
          · Actions affect live tenant data
        </span>
      </div>
      <Button
        size="sm"
        variant="secondary"
        className="shrink-0 bg-white/15 text-white hover:bg-white/25 border-white/20"
        onClick={handleExit}
      >
        <X className="mr-1 h-3.5 w-3.5" /> Exit Impersonation
      </Button>
    </div>
  );
}

