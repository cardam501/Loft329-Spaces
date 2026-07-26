import { loadStripe, type Stripe } from "@stripe/stripe-js";

export type StripeEnv = "sandbox" | "live";

// === BYOK Stripe publishable keys (safe to be in code) ===
// Live key is read from Vite env at build time so production deploys can flip
// to live mode without a code change. Set VITE_STRIPE_PUBLISHABLE_LIVE in Vercel.
const STRIPE_PUBLISHABLE_TEST =
  (import.meta.env.VITE_STRIPE_PUBLISHABLE_TEST as string | undefined) ||
  "pk_test_51TUebRLVxMrKdbzMaJlw1YzvMZRsqvogq0EC5kbu8jlT8SmwxdiSHcwly8aqorjkHtCvu2w1wHcGmQwW3OjfKTSW00vXhSwPhR";
const STRIPE_PUBLISHABLE_LIVE =
  (import.meta.env.VITE_STRIPE_PUBLISHABLE_LIVE as string | undefined) || "";

function isPreviewHost(host: string): boolean {
  if (!host) return false;
  if (host === "localhost" || host.startsWith("127.") || host.endsWith(".local")) return true;
  if (host.includes("lovableproject.com")) return true;
  if (/(^|\.)id-preview[^.]*\.lovable\.app$/.test(host)) return true;
  if (/(^|\.)project--[^.]+-dev\.lovable\.app$/.test(host)) return true;
  return false;
}

function resolveEnvironment(): StripeEnv {
  if (typeof window === "undefined") return "sandbox";
  if (isPreviewHost(window.location.hostname)) return "sandbox";
  // Live host but no live key configured → fall back to test
  if (!STRIPE_PUBLISHABLE_LIVE) return "sandbox";
  return "live";
}

let stripePromise: Promise<Stripe | null> | null = null;

export function getStripe(): Promise<Stripe | null> {
  if (!stripePromise) {
    const env = resolveEnvironment();
    const key = env === "live" ? STRIPE_PUBLISHABLE_LIVE : STRIPE_PUBLISHABLE_TEST;
    if (!key) throw new Error(`Stripe ${env} publishable key not configured`);
    stripePromise = loadStripe(key);
  }
  return stripePromise;
}

export function getStripeEnvironment(): StripeEnv {
  return resolveEnvironment();
}
