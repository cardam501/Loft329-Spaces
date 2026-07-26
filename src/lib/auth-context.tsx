import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { isSessionFromActiveBackend, purgeMismatchedStoredAuthState } from "@/lib/auth-session";

interface AuthState {
  session: Session | null;
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  role: string | null;
  roles: string[];
}

const AuthContext = createContext<AuthState>({
  session: null,
  user: null,
  loading: true,
  isAdmin: false,
  role: null,
  roles: [],
});

const ROLE_PRIORITY = ["admin", "entrepreneur", "pianist", "philanthropic", "member", "non_member"];

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);

  useEffect(() => {
    let mounted = true;


    const syncAdminState = async (userId?: string) => {
      if (!userId) {
        if (mounted) {
          setIsAdmin(false);
          setRoles([]);
        }
        return;
      }

      const { data } = await supabase
        .from("app_roles")
        .select("role")
        .eq("user_id", userId);

      const list = (data ?? []).map((r) => r.role as string);
      if (mounted) {
        setRoles(list);
        setIsAdmin(
          list.includes("admin") ||
          list.includes("platform_admin") ||
          list.includes("super_admin"),
        );
      }
    };

    const resetAuthState = () => {
      if (!mounted) return;
      setSession(null);
      setIsAdmin(false);
      setRoles([]);
    };

    const handleSession = async (nextSession: Session | null) => {
      if (nextSession) {
        // Backend-ref mismatch used to hard sign-out the user, which kicked
        // members out after a Stripe redirect when the server env var
        // (SUPABASE_PROJECT_ID) wasn't perfectly aligned with the JWT. The
        // server still validates every protected request via its own JWKS,
        // so a soft warning is safer than tearing down the local session.
        try {
          const isFromActiveBackend = await isSessionFromActiveBackend(nextSession);
          if (!isFromActiveBackend) {
            console.warn("[auth] session ref differs from runtime project ref; keeping session and continuing");
          }
        } catch (err) {
          console.warn("[auth] backend ref check failed; keeping session", err);
        }
      }

      if (!mounted) return;
      setSession(nextSession);
      try {
        await syncAdminState(nextSession?.user?.id);
      } catch (err) {
        console.warn("[auth] role sync failed; keeping session", err);
      }
    };

    void resetAuthState;


    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      void handleSession(nextSession);
    });

    const initSession = async () => {
      try {
        purgeMismatchedStoredAuthState();
        const { data } = await supabase.auth.getSession();
        await handleSession(data.session);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void initSession();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const role = roles.length
    ? (ROLE_PRIORITY.find((r) => roles.includes(r)) ?? roles[0])
    : null;

  return (
    <AuthContext.Provider
      value={{ session, user: session?.user ?? null, loading, isAdmin, role, roles }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
