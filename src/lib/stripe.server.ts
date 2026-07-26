import Stripe from "stripe";

export type StripeEnv = "sandbox" | "live";

function getEnv(key: string): string {
  const v = process.env[key];
  if (!v || !v.trim()) {
    throw new Error(
      `Server payment configuration error: ${key} is not set in the deployment environment. ` +
        `Add it to your hosting provider's environment variables (e.g. Vercel → Project Settings → Environment Variables) and redeploy.`,
    );
  }
  return v.trim();
}

/**
 * Validate a Stripe secret key against the target environment.
 * Throws a precise, actionable error if the key is missing or
 * doesn't match the requested mode. This prevents silent "Something
 * went wrong" Stripe iframe errors caused by env/key mismatches in
 * production deployments.
 */
function validateSecretKey(key: string, env: StripeEnv, envVarName: string): string {
  const trimmed = key.trim();
  const isTest = trimmed.startsWith("sk_test_");
  const isLive = trimmed.startsWith("sk_live_");

  if (!isTest && !isLive) {
    throw new Error(
      `${envVarName} is set but doesn't look like a Stripe secret key (expected sk_test_… or sk_live_…). ` +
        `Make sure you pasted the SECRET key, not a publishable (pk_) or restricted (rk_) key.`,
    );
  }
  if (env === "live" && !isLive) {
    throw new Error(
      `${envVarName} contains a TEST key (sk_test_…) but the request is in LIVE mode. ` +
        `Set STRIPE_LIVE_SECRET_KEY to a sk_live_… key in your hosting provider's environment variables.`,
    );
  }
  if (env === "sandbox" && !isTest) {
    throw new Error(
      `${envVarName} contains a LIVE key (sk_live_…) but the request is in TEST/sandbox mode. ` +
        `Set STRIPE_TEST_SECRET_KEY to a sk_test_… key in your hosting provider's environment variables.`,
    );
  }
  if (trimmed.length < 20) {
    throw new Error(`${envVarName} appears truncated — re-copy the full secret key from the Stripe dashboard.`);
  }
  return trimmed;
}

export function getSecretKey(env: StripeEnv): string {
  const envVarName = env === "sandbox" ? "STRIPE_TEST_SECRET_KEY" : "STRIPE_LIVE_SECRET_KEY";
  const raw = getEnv(envVarName);
  return validateSecretKey(raw, env, envVarName);
}

export function createStripeClient(env: StripeEnv): Stripe {
  return new Stripe(getSecretKey(env), {
    apiVersion: "2026-03-25.dahlia" as never,
  });
}

export async function verifyWebhook(
  req: Request,
  env: StripeEnv,
): Promise<Stripe.Event> {
  const signature = req.headers.get("stripe-signature");
  const body = await req.text();
  if (!signature || !body) throw new Error("Missing signature or body");

  const secret = getEnv("STRIPE_WEBHOOK_SECRET");

  const stripe = createStripeClient(env);
  // Cloudflare Workers: must use async crypto variant
  return await stripe.webhooks.constructEventAsync(body, signature, secret);
}
