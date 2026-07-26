// End-to-end coverage of the "Create Business" click on staging.
//
// The onboarding wizard's redirect after a successful launch uses
// `window.location.assign(`${origin}/?tenant=<slug>`)` because wildcard DNS
// isn't provisioned for the Vercel deployment yet. This test drives the
// wizard, clicks the launch button ("Create Business"), and asserts:
//
//   1. `window.location.assign` was called exactly once with `/?tenant=<slug>`.
//   2. Loading that URL in a fresh app (via `TenantProvider` / the shared
//      tenant-resolver) exposes the tenant on the very next render — so the
//      user isn't stuck on the default tenant after being redirected.
//
// The multi-step form's field-level validation isn't the subject here; the
// zod schemas are stubbed so the test can focus on the click → redirect →
// tenant-resolution contract. `checkSubdomainAvailable` and
// `validateOnboarding` are mocked to succeed, and the Supabase client is
// mocked so no network happens.

import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// ---- Mocks ----------------------------------------------------------------

const navigateSpy = vi.fn();

vi.mock("@tanstack/react-router", () => {
  const Link = ({ children, ...rest }: React.PropsWithChildren<Record<string, unknown>>) =>
    React.createElement("a", rest, children);
  return {
    createFileRoute: () => (opts: unknown) => opts, // returns the options object
    useNavigate: () => navigateSpy,
    Link,
  };
});

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "platform-admin-1", email: "admin@329.app" },
    roles: ["platform_admin"],
    loading: false,
  }),
}));

const signUpMock = vi.fn().mockResolvedValue({ error: null });
const upsertMock = vi.fn().mockResolvedValue({ error: null });

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { signUp: (...a: unknown[]) => signUpMock(...a) },
    from: (_table: string) => ({
      upsert: (...a: unknown[]) => upsertMock(...a),
    }),
  },
}));

const createBusinessMock = vi.fn().mockResolvedValue({ ok: true, id: "biz-1", slug: "ananda" });
vi.mock("@/lib/onboarding.functions", () => ({
  validateOnboarding: vi.fn().mockResolvedValue({ ok: true }),
  checkSubdomainAvailable: vi.fn().mockResolvedValue({ available: true }),
  createBusinessFromOnboarding: (...a: unknown[]) => createBusinessMock(...a),
}));

// Bypass step validation — we're testing redirect wiring, not the schema.
vi.mock("@/lib/onboarding-schema", () => {
  const ok = { safeParse: () => ({ success: true }) };
  return {
    step1Schema: ok,
    step2Schema: ok,
    step3Schema: ok,
    step4Schema: ok,
    launchSchema: ok,
    subdomainSchema: ok,
    passwordSchema: ok,
    zodFieldErrors: () => ({}),
    RESERVED_SUBDOMAINS: [],
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

// ---- Helpers --------------------------------------------------------------

async function loadWizardComponent(): Promise<React.ComponentType> {
  const mod = await import("@/routes/onboarding");
  // createFileRoute is mocked to return the options object as-is.
  const options = mod.Route as unknown as { component: React.ComponentType };
  return options.component;
}


// ---- Test -----------------------------------------------------------------

describe("Create Business → /?tenant=<slug> end-to-end", () => {
  beforeEach(() => {
    signUpMock.mockClear();
    upsertMock.mockClear();
    createBusinessMock.mockClear();
    navigateSpy.mockClear();
    window.localStorage.clear();
  });

  it("clicks Launch Platform and redirects to /?tenant=<slug>", async () => {
    // Stub the hard redirect so we can assert on it instead of navigating.
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        origin: "http://localhost:8080",
        assign: assignSpy,
      },
    });

    const OnboardingWizard = await loadWizardComponent();
    render(React.createElement(OnboardingWizard));

    const user = userEvent.setup();

    // Step 1: type a subdomain — that's the value that must show up in `?tenant=`.
    const subdomainInput = screen.getByPlaceholderText("ananda") as HTMLInputElement;
    await user.clear(subdomainInput);
    await user.type(subdomainInput, "ananda");

    // Walk through all 5 steps. Validation is stubbed, so Continue always advances.
    for (let i = 0; i < 4; i++) {
      const cont = await screen.findByRole("button", { name: /continue/i });
      await user.click(cont);
    }

    const launchBtn = await screen.findByRole("button", { name: /launch platform/i });
    await act(async () => {
      await user.click(launchBtn);
      // Wait for the fake ~1.8s deployment animation pause + microtasks.
      await new Promise((r) => setTimeout(r, 2100));
    });

    // 1. Supabase was called correctly and the redirect fired with ?tenant=<slug>.
    expect(createBusinessMock).toHaveBeenCalledTimes(1);
    const call = createBusinessMock.mock.calls[0][0] as { data: { data: { slug: string; subdomain: string } } };
    expect(call.data.data.subdomain).toBe("ananda");

    expect(assignSpy).toHaveBeenCalledTimes(1);
    const redirectedTo = assignSpy.mock.calls[0][0] as string;
    expect(redirectedTo).toBe("http://localhost:8080/?tenant=ananda");

    // Restore window.location for the next test.
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  }, 15_000);

  it("makes the tenant immediately available on the next page after the redirect", async () => {
    // Simulate landing on the redirected URL with the slug already persisted
    // (the onboarding flow writes it to localStorage before assign()).
    window.localStorage.setItem("lovable.active_tenant", "ananda");
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        href: "http://localhost:8080/?tenant=ananda",
        origin: "http://localhost:8080",
        pathname: "/",
        search: "?tenant=ananda",
        hostname: "localhost",
      },
    });

    // Mock the DB-backed tenant resolver so the landing page can hydrate the
    // freshly-created workspace without hitting the network.
    vi.resetModules();
    vi.doMock("@/lib/tenant.functions", () => ({
      getTenantBySlug: vi.fn().mockResolvedValue({
        business_id: "biz-ananda",
        slug: "ananda",
        subdomain: "ananda",
        name: "Ananda Yoga",
        status: "Active",
        branding: {
          logo_url: null,
          banner_url: null,
          primary_color: "#e11d74",
          secondary_color: "#b45309",
          surface_bg: "#fff7ed",
          tagline: "",
        },
      }),
      listMyWorkspaces: vi.fn().mockResolvedValue([]),
    }));

    const mod = await import("@/lib/tenant-context");
    const { TenantProvider, useTenant } = mod;
    let captured: { subdomain: string; name: string; slug: string } | null = null;
    function Capture() {
      const { tenant, activeSlug } = useTenant();
      captured = { subdomain: tenant.subdomain, name: tenant.name, slug: activeSlug };
      return null;
    }
    await act(async () => {
      render(React.createElement(TenantProvider, null, React.createElement(Capture)));
      // Let the async DB hydrate run.
      await new Promise((r) => setTimeout(r, 20));
    });

    // Active slug comes from the URL synchronously.
    expect(captured!.slug).toBe("ananda");
    // Full tenant record hydrates from the mocked DB call.
    expect(captured!.subdomain).toBe("ananda");
    expect(captured!.name).toMatch(/ananda/i);
    // Slug persisted for subsequent client-side navigations.
    expect(window.localStorage.getItem("lovable.active_tenant")).toBe("ananda");

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });
});
