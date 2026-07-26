import type { Session } from "@supabase/supabase-js";

let runtimeProjectRefPromise: Promise<string | null> | null = null;

function getAuthStorageKeys(): string[] {
  if (typeof window === "undefined") return [];

  return Object.keys(window.localStorage).filter((key) =>
    key.startsWith("sb-")
    || key.includes("supabase.auth")
    || key.includes("-auth-token"),
  );
}

function extractAccessToken(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;

  if ("access_token" in value && typeof value.access_token === "string") {
    return value.access_token;
  }

  if ("currentSession" in value && value.currentSession && typeof value.currentSession === "object") {
    const nested = value.currentSession as { access_token?: unknown };
    if (typeof nested.access_token === "string") {
      return nested.access_token;
    }
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const token = extractAccessToken(item);
      if (token) return token;
    }
  }

  return null;
}

function readStoredAccessToken(key: string): string | null {
  if (typeof window === "undefined") return null;

  const raw = window.localStorage.getItem(key);
  if (!raw) return null;

  try {
    return extractAccessToken(JSON.parse(raw));
  } catch {
    return null;
  }
}

function decodeJwtPayload(token?: string | null): Record<string, unknown> | null {
  if (!token) return null;

  const payload = token.split(".")[1];
  if (!payload) return null;

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4 || 4)) % 4);
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function getConfiguredProjectRef(): string | null {
  const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
  if (projectId) return projectId;

  const url = import.meta.env.VITE_SUPABASE_URL;
  if (!url) return null;

  try {
    return new URL(url).hostname.split(".")[0] ?? null;
  } catch {
    return null;
  }
}

export async function getRuntimeProjectRef(): Promise<string | null> {
  if (typeof window === "undefined") return getConfiguredProjectRef();
  if (!runtimeProjectRefPromise) {
    runtimeProjectRefPromise = fetch("/api/public/auth-project", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) return getConfiguredProjectRef();
        const data = await response.json() as { projectRef?: unknown };
        return typeof data.projectRef === "string" ? data.projectRef : getConfiguredProjectRef();
      })
      .catch(() => getConfiguredProjectRef());
  }

  return runtimeProjectRefPromise;
}

export function getSessionProjectRef(sessionOrToken?: Session | string | null): string | null {
  const accessToken = typeof sessionOrToken === "string"
    ? sessionOrToken
    : sessionOrToken?.access_token;
  const payload = decodeJwtPayload(accessToken);

  const ref = typeof payload?.ref === "string" ? payload.ref : null;
  if (ref) return ref;

  const issuer = typeof payload?.iss === "string" ? payload.iss : null;
  if (!issuer) return null;

  try {
    return new URL(issuer).hostname.split(".")[0] ?? null;
  } catch {
    return null;
  }
}

export function isSessionFromCurrentBackend(sessionOrToken?: Session | string | null): boolean {
  const currentProjectRef = getConfiguredProjectRef();
  const sessionProjectRef = getSessionProjectRef(sessionOrToken);

  if (!currentProjectRef || !sessionProjectRef) return true;
  return currentProjectRef === sessionProjectRef;
}

export async function isSessionFromActiveBackend(sessionOrToken?: Session | string | null): Promise<boolean> {
  const currentProjectRef = await getRuntimeProjectRef();
  const sessionProjectRef = getSessionProjectRef(sessionOrToken);

  if (!currentProjectRef || !sessionProjectRef) return true;
  return currentProjectRef === sessionProjectRef;
}

export function purgeMismatchedStoredAuthState(): boolean {
  if (typeof window === "undefined") return false;

  let removedAny = false;

  for (const key of getAuthStorageKeys()) {
    const accessToken = readStoredAccessToken(key);
    if (!accessToken) continue;
    if (isSessionFromCurrentBackend(accessToken)) continue;

    try {
      window.localStorage.removeItem(key);
      removedAny = true;
    } catch {
      // Ignore storage cleanup failures.
    }
  }

  if (removedAny) {
    try {
      window.sessionStorage.removeItem("membershipCheckoutSessionId");
      window.sessionStorage.removeItem("autoCheckout");
    } catch {
      // Ignore session storage cleanup failures.
    }
  }

  return removedAny;
}

export async function clearLegacyAuthState() {
  try {
    await Promise.race([
      supabaseSignOutSafe(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch {
    // Ignore sign-out errors — we still want to purge local cached auth.
  }

  if (typeof window === "undefined") return;

  for (const key of getAuthStorageKeys()) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore per-key storage failures.
    }
  }

  try {
    window.sessionStorage.removeItem("membershipCheckoutSessionId");
    window.sessionStorage.removeItem("autoCheckout");
  } catch {
    // Ignore session storage cleanup failures.
  }
}

async function supabaseSignOutSafe() {
  const { supabase } = await import("@/integrations/supabase/client");
  await supabase.auth.signOut({ scope: "local" });
}