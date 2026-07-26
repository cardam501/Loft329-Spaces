import { createMiddleware, createStart } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";

function readJwtExp(token?: string | null): number | null {
  if (!token) return null;
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4 || 4)) % 4);
    const decoded = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof decoded.exp === "number" ? decoded.exp : null;
  } catch {
    return null;
  }
}

function tokenNeedsRefresh(token?: string | null): boolean {
  const exp = readJwtExp(token);
  if (!exp) return false;
  return exp * 1000 <= Date.now() + 60_000;
}

const attachSupabaseAuth = createMiddleware({ type: "function" }).client(async ({ next }) => {
  let session = (await supabase.auth.getSession()).data.session;

  if (session?.access_token && tokenNeedsRefresh(session.access_token)) {
    try {
      const { data } = await supabase.auth.refreshSession();
      session = data.session ?? session;
    } catch {
      // ignore — fall through with existing token
    }
  }

  const token = session?.access_token;
  return next({
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
}));
