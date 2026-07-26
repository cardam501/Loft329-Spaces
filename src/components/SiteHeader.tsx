import { Link, useNavigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useModuleEnabled } from "@/hooks/use-module-enabled";
import { useUnreadMessages } from "@/hooks/use-unread-messages";

export function SiteHeader() {
  const { user, isAdmin, role } = useAuth();
  const { tenant } = useTenant();
  const nav = useNavigate();
  const messagingOn = useModuleEnabled("messaging");
  const analyticsOn = useModuleEnabled("analytics");
  const bookingsOn = useModuleEnabled("bookings");
  const membershipsOn = useModuleEnabled("memberships");
  const { total: unread } = useUnreadMessages(user?.id ?? null, !!user && messagingOn);

  const signOut = async () => {
    await supabase.auth.signOut();
    nav({ to: "/" });
  };

  return (
    <header
      className="border-b border-border/60 backdrop-blur sticky top-0 z-40"
      style={{
        background: "color-mix(in srgb, var(--business-bg) 85%, transparent)",
        color: "var(--business-text-main)",
      }}
    >
      <div className="container-editorial flex items-center justify-between h-16">
        <Link to="/" className="flex items-center gap-2 min-w-0" style={{ color: "var(--business-text-main)" }}>
          {tenant.branding.logo_url ? (
            <img src={tenant.branding.logo_url} alt={`${tenant.name} logo`} className="h-9 w-9 rounded object-cover" />
          ) : (
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded font-bold text-sm"
              style={{
                background: `linear-gradient(135deg, var(--business-primary), var(--business-secondary))`,
                color: "var(--business-primary-foreground)",
              }}
              aria-hidden
            >
              {tenant.name.trim().charAt(0).toUpperCase() || "•"}
            </span>
          )}
          <div className="min-w-0 leading-tight">
            <div
              className="serif font-bold text-2xl sm:text-3xl truncate"
              style={{ color: "var(--business-text-main)" }}
            >
              {tenant.name}
            </div>
          </div>

        </Link>

        <nav className="hidden md:flex items-center gap-8 text-sm">
          <Link to="/about" activeProps={{ className: "text-accent" }}>About</Link>
          {membershipsOn && <Link to="/membership" activeProps={{ className: "text-accent" }}>Membership</Link>}
          {bookingsOn && <Link to="/spaces" activeProps={{ className: "text-accent" }}>Spaces</Link>}
          {user && <Link to="/dashboard" activeProps={{ className: "text-accent" }}>Dashboard</Link>}
          {user && bookingsOn && <Link to="/booking" search={{ date: undefined, space: undefined }} activeProps={{ className: "text-accent" }}>Book</Link>}
          {user && messagingOn && (
            <Link to="/messages" activeProps={{ className: "text-accent" }} className="relative inline-flex items-center gap-1.5">
              Messages
              {unread > 0 && (
                <span
                  aria-label={`${unread} unread messages`}
                  className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-accent-foreground text-[10px] font-semibold"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </Link>
          )}
          {isAdmin && analyticsOn && <Link to="/analytics" activeProps={{ className: "text-accent" }}>Analytics</Link>}
          {isAdmin && <Link to="/dashboard" search={{ tab: "admin" } as never} activeProps={{ className: "text-accent" }}>Admin</Link>}
          {isAdmin && <Link to="/platform" activeProps={{ className: "text-accent" }}>Platform</Link>}
        </nav>
        <div className="flex items-center gap-3">
          {user ? (
            <>
              {role && (
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-accent/10 text-accent border border-accent/20 capitalize">
                  {role.replace("_", " ")}
                </span>
              )}
              <Link to="/select-workspace" className="hidden sm:inline text-xs text-muted-foreground hover:text-foreground">
                Switch workspace
              </Link>
              <Button variant="ghost" size="sm" onClick={signOut}>Sign out</Button>
            </>
          ) : (
            <>
              <Link to="/auth"><Button variant="ghost" size="sm">Sign in</Button></Link>
              <Link to="/auth" search={{ mode: "signup" } as never}>
                <Button size="sm">Apply</Button>
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
