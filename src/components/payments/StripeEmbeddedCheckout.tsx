import { useCallback, useEffect, useMemo, useState } from "react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { useServerFn } from "@tanstack/react-start";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { createMembershipCheckout } from "@/utils/payments.functions";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { clearLegacyAuthState } from "@/lib/auth-session";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
// auth-session backend-mismatch guards removed; rely on Supabase session directly

interface Props {
  priceId: string;
  customerEmail?: string;
  userId?: string;
  membershipTypeId?: string;
  returnUrl?: string;
}

async function extractErrorMessage(err: unknown): Promise<string> {
  if (err instanceof Response) {
    if (err.status === 401) return "Your session has expired. Please sign in again to continue.";
    if (err.status === 403) return "You don't have permission to start this checkout.";
    if (err.status >= 500) return "Our payment service is temporarily unavailable. Please try again in a moment.";
    try {
      const text = await err.clone().text();
      return text || `Checkout failed (${err.status}).`;
    } catch {
      return `Checkout failed (${err.status}).`;
    }
  }
  const anyErr = err as { message?: string; cause?: unknown; data?: unknown; code?: string; status?: number; statusCode?: number } | null;
  const nestedMessage = typeof anyErr?.cause === "object" && anyErr?.cause && "message" in (anyErr.cause as Record<string, unknown>)
    ? String((anyErr.cause as { message?: string }).message ?? "")
    : "";
  const message = String(anyErr?.message ?? nestedMessage ?? "").trim();
  const lower = message.toLowerCase();

  if (
    anyErr?.code === "AUTH_INVALID_SESSION"
    || anyErr?.status === 401
    || anyErr?.statusCode === 401
    || lower.includes("session has expired")
    || lower.includes("sign in again")
    || lower.includes("invalid session")
    || lower.includes("no access token")
    || lower.includes("couldn't verify your account")
  ) {
    return "Your session has expired. Please sign in again to continue.";
  }

  if (message) return message;
  return "We couldn't start the checkout. Please try again.";
}

export function StripeEmbeddedCheckout({
  priceId,
  customerEmail,
  userId,
  membershipTypeId,
  returnUrl,
}: Props) {
  const createCheckout = useServerFn(createMembershipCheckout);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setClientSecret(null);
    setError(null);

    const attemptCreate = async (): Promise<{ clientSecret: string; sessionId?: string } | null> => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error("Your session has expired. Please sign in again to continue.");
      }


      return await createCheckout({
        data: {
          priceId,
          customerEmail,
          userId,
          membershipTypeId,
          returnUrl:
            returnUrl ||
            `${window.location.origin}/dashboard?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          environment: getStripeEnvironment(),
        },
      });
    };

    const detectAuthError = (err: unknown): boolean => {
      if (err instanceof Response) return err.status === 401 || err.status === 403;
      const anyErr = err as { status?: number; statusCode?: number; message?: string } | null;
      const status = anyErr?.status ?? anyErr?.statusCode;
      if (status === 401 || status === 403) return true;
      const msg = String(anyErr?.message ?? "").toLowerCase();
      if (msg.includes("invariant failed") && msg.includes("content-type")) return true;
      return /unauthorized|invalid session|invalid token|jwt|no active session|session has expired|sign in again|missing user id|missing access token/.test(msg);
    };

    const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Checkout request timed out. Please try again.")), ms);
        p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
      });

    (async () => {
      try {
        let result;
        try {
          result = await withTimeout(attemptCreate(), 20000);
        } catch (err) {
          if (!detectAuthError(err)) throw err;
          console.warn("[StripeEmbeddedCheckout] auth error creating checkout, retrying once");
          try {
            result = await withTimeout(attemptCreate(), 20000);
          } catch (retryErr) {
            if (detectAuthError(retryErr)) {
              throw new Error("Your session has expired. Please sign in again to continue.");
            }
            throw retryErr;
          }
        }

        if (cancelled) return;
        if (!result || typeof result !== "object" || !("clientSecret" in result) || !result.clientSecret) {
          throw new Error("Checkout session was created incorrectly. Please try again.");
        }
        if (result.sessionId) {
          sessionStorage.setItem("membershipCheckoutSessionId", result.sessionId);
        }
        setClientSecret(result.clientSecret);
      } catch (err) {
        console.error("[StripeEmbeddedCheckout] failed to create session", err);
        if (detectAuthError(err)) {
          await clearLegacyAuthState().catch(() => undefined);
        }
        const msg = await extractErrorMessage(err);
        if (!cancelled) setError(msg);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceId, customerEmail, userId, membershipTypeId, returnUrl, attempt]);

  const handleRetry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  const options = useMemo(
    () =>
      clientSecret
        ? {
            clientSecret,
            onComplete: () => {
              // With redirect_on_completion: "if_required", Stripe stays on
              // the embedded form after non-redirect payments (e.g. Link,
              // saved cards). Manually navigate to the return URL so the
              // dashboard activation flow runs instead of hanging on
              // "Processing…".
              const sessionId = sessionStorage.getItem("membershipCheckoutSessionId") ?? "";
              const target =
                returnUrl?.replace("{CHECKOUT_SESSION_ID}", sessionId) ||
                `${window.location.origin}/dashboard?checkout=success&session_id=${sessionId}`;
              window.location.href = target;
            },
          }
        : null,
    [clientSecret, returnUrl],
  );

  if (error) {
    const needsSignIn = error.toLowerCase().includes("sign in again");

    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
        <AlertCircle className="h-8 w-8 text-destructive" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">Unable to start checkout</p>
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={handleRetry} variant="outline" size="sm">
            <RefreshCw className="mr-2 h-4 w-4" />
            Try again
          </Button>
          {needsSignIn ? (
            <Button size="sm" onClick={() => { window.location.href = "/auth?mode=signin"; }}>
              Sign in again
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (!options) {
    return (
      <div className="flex items-center justify-center gap-2 p-8 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span className="text-sm">Preparing checkout…</span>
      </div>
    );
  }

  return (
    <div id="checkout" key={attempt}>
      <EmbeddedCheckoutProvider stripe={getStripe()} options={options}>
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    </div>
  );
}
