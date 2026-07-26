import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { listMyWorkspaces, type TenantDTO } from "@/lib/tenant.functions";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, Building2, ArrowRight } from "lucide-react";

export const Route = createFileRoute("/select-workspace")({
  component: SelectWorkspacePage,
});

function SelectWorkspacePage() {
  const { user, loading } = useAuth();
  const { setTenantBySlug } = useTenant();
  const nav = useNavigate();
  const [workspaces, setWorkspaces] = useState<TenantDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      nav({ to: "/auth", replace: true });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const list = await listMyWorkspaces();
        if (cancelled) return;
        setWorkspaces(list);
        if (list.length === 1) {
          await setTenantBySlug(list[0].slug);
          nav({ to: "/", search: { tenant: list[0].slug } as never, replace: true });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load workspaces");
      }
    })();
    return () => { cancelled = true; };
  }, [loading, user, nav, setTenantBySlug]);

  const pick = async (w: TenantDTO) => {
    await setTenantBySlug(w.slug);
    nav({ to: "/", search: { tenant: w.slug } as never });
  };

  if (loading || workspaces === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="text-center">
          <p className="text-destructive mb-3">{error}</p>
          <Link to="/auth"><Button variant="outline">Back to sign in</Button></Link>
        </div>
      </div>
    );
  }

  if (workspaces.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center space-y-4">
            <Building2 className="h-10 w-10 mx-auto text-muted-foreground" />
            <h1 className="text-xl font-semibold">No workspaces yet</h1>
            <p className="text-sm text-muted-foreground">
              You don't belong to any business workspace. Create one to get started.
            </p>
            <Link to="/onboarding"><Button className="w-full">Launch a workspace</Button></Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-6">
      <div className="max-w-3xl mx-auto py-12">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">Select Business Workspace</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Choose which business you'd like to operate in.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {workspaces.map((w) => (
            <button
              key={w.business_id}
              onClick={() => pick(w)}
              className="group text-left rounded-xl border border-border bg-card p-5 hover:border-primary transition-colors"
            >
              <div className="flex items-center gap-3">
                {w.branding.logo_url ? (
                  <img src={w.branding.logo_url} alt="" className="h-10 w-10 rounded object-cover" />
                ) : (
                  <span
                    className="h-10 w-10 rounded"
                    style={{
                      background: `linear-gradient(135deg, ${w.branding.primary_color}, ${w.branding.secondary_color})`,
                    }}
                  />
                )}
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{w.name}</div>
                  <div className="text-xs text-muted-foreground truncate">/{w.slug} · {w.status}</div>
                </div>
                <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
