import { createFileRoute, Link, Outlet, useNavigate, useRouterState, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { ImpersonationBanner } from "@/components/platform/ImpersonationBanner";
import { LayoutDashboard, Building2, Package, LogOut, ToggleLeft, AlertTriangle, Receipt, Globe, Users, DollarSign } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/platform")({
  component: PlatformLayout,
});

const NAV = [
  { to: "/platform", label: "Analytics", icon: LayoutDashboard, exact: true },
  { to: "/platform/businesses", label: "Businesses", icon: Building2, exact: false },
  { to: "/platform/packages", label: "Packages", icon: Package, exact: false },
  { to: "/platform/billing", label: "Billing", icon: Receipt, exact: false },
  { to: "/platform/revenue", label: "Revenue", icon: DollarSign, exact: false },
  { to: "/platform/domains", label: "Domains", icon: Globe, exact: false },
  { to: "/platform/users", label: "Users", icon: Users, exact: false },
  { to: "/platform/modules", label: "Modules", icon: ToggleLeft, exact: false },
  { to: "/platform/status", label: "Business Status", icon: AlertTriangle, exact: false },
] as const;

function PlatformLayout() {
  const { user, isAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const handleSignOut = async () => {
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      await supabase.auth.signOut();
    } finally {
      await router.invalidate();
      navigate({ to: "/auth", replace: true });
    }
  };

  useEffect(() => {
    if (!loading && (!user || !isAdmin)) {
      navigate({ to: "/" });
    }
  }, [user, isAdmin, loading, navigate]);

  if (loading) {
    return <div className="min-h-screen grid place-items-center text-muted-foreground">Loading…</div>;
  }
  if (!user || !isAdmin) return null;

  return (
    <div className="min-h-screen bg-background">
      <ImpersonationBanner />

      <div className="flex">
        {/* Desktop sidebar */}
        <aside className="hidden md:flex w-60 shrink-0 flex-col border-r bg-card sticky top-0 h-screen">
          <div className="px-5 py-5 border-b">
            <div className="text-[10px] tracking-[0.2em] uppercase text-muted-foreground">329 Platform</div>
            <div className="text-lg font-semibold mt-0.5">Super Admin</div>
          </div>
          <nav className="flex-1 px-2 py-4 space-y-1">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.to : pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                    active ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                  )}
                >
                  <item.icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="px-2 pb-4">
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center gap-2 rounded-md px-3 py-2 text-xs text-destructive hover:bg-destructive/10"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </aside>

        {/* Main */}
        <main className="flex-1 min-w-0 pb-20 md:pb-0">
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t bg-card/95 backdrop-blur">
        <div className="grid grid-cols-4 md:grid-cols-7 overflow-x-auto">
          {NAV.map((item) => {
            const active = item.exact ? pathname === item.to : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 py-2.5 text-[10px]",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <item.icon className="h-5 w-5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={handleSignOut}
            className="flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] text-destructive"
          >
            <LogOut className="h-5 w-5" />
            <span>Sign out</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
