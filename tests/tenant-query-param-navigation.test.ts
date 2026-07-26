// Verifies the `?tenant=<slug>` query parameter is preserved across every
// client-side navigation after business creation. This is the staging
// fallback used until wildcard DNS is configured.
//
// Two layers are checked:
//   1. Source contract — `src/routes/__root.tsx` wires
//      `retainSearchParams(["tenant"])` + a `validateSearch` that reads
//      `tenant`. If either is removed, the retention behavior silently
//      breaks, so we lock the contract with a text assertion.
//   2. Behavior — a minimal router built with the same config is walked
//      through the post-creation flow (home -> platform -> business
//      overview -> dashboard) and `?tenant=` must stick to every URL,
//      whether the navigation comes from `router.navigate(...)` or from
//      a `<Link>`-style relative call. Additionally a fresh mount that
//      lands on `/?tenant=slug` (as `window.location.assign` from
//      onboarding does) must expose the tenant on the first render.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  retainSearchParams,
} from "@tanstack/react-router";

// ---------- 1. Source contract ----------

describe("__root.tsx retains ?tenant across navigations", () => {
  const source = readFileSync(
    path.resolve(__dirname, "../src/routes/__root.tsx"),
    "utf8",
  );

  it("imports retainSearchParams from the router", () => {
    expect(source).toMatch(/retainSearchParams/);
  });

  it("wires retainSearchParams(['tenant']) on the root route", () => {
    // Accept single or double quotes, any whitespace.
    expect(source).toMatch(/retainSearchParams\(\s*\[\s*["']tenant["']\s*\]\s*\)/);
  });

  it("validates the tenant search param on the root route", () => {
    expect(source).toMatch(/validateSearch/);
    expect(source).toMatch(/tenant\??:\s*string/);
  });
});

// ---------- 2. Behavior in a minimal router ----------

function buildTestRouter(initialUrl: string) {
  const rootRoute = createRootRoute({
    validateSearch: (s: Record<string, unknown>): { tenant?: string } =>
      typeof s.tenant === "string" && s.tenant.length > 0
        ? { tenant: s.tenant }
        : {},
    search: { middlewares: [retainSearchParams(["tenant"])] },
    component: () => null,
  });

  const routes = [
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => null }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/platform",
      component: () => null,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/platform/businesses/$slug",
      component: () => null,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/dashboard",
      component: () => null,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/settings",
      component: () => null,
    }),
  ];

  const routeTree = rootRoute.addChildren(routes);
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });
}

async function currentSearchString(router: ReturnType<typeof buildTestRouter>) {
  await router.load();
  return router.state.location.searchStr;
}

describe("post-creation navigation carries ?tenant everywhere", () => {
  it("keeps ?tenant on the initial load from /?tenant=slug", async () => {
    const router = buildTestRouter("/?tenant=acme");
    await router.load();
    expect(router.state.location.search).toMatchObject({ tenant: "acme" });
    expect(router.state.location.searchStr).toContain("tenant=acme");
  });

  it("retains ?tenant when navigating to /platform", async () => {
    const router = buildTestRouter("/?tenant=acme");
    await router.load();
    await router.navigate({ to: "/platform" });
    expect(await currentSearchString(router)).toContain("tenant=acme");
    expect(router.state.location.pathname).toBe("/platform");
  });

  it("retains ?tenant when navigating to the new business overview", async () => {
    const router = buildTestRouter("/?tenant=acme");
    await router.load();
    await router.navigate({
      to: "/platform/businesses/$slug",
      params: { slug: "acme" },
    });
    expect(router.state.location.pathname).toBe("/platform/businesses/acme");
    expect(await currentSearchString(router)).toContain("tenant=acme");
  });

  it("retains ?tenant across a chain of navigations (Link-style, no explicit search)", async () => {
    const router = buildTestRouter("/?tenant=acme");
    await router.load();

    const hops: Array<Parameters<typeof router.navigate>[0]> = [
      { to: "/platform" },
      { to: "/platform/businesses/$slug", params: { slug: "acme" } },
      { to: "/dashboard" },
      { to: "/settings" },
      { to: "/" },
    ];

    for (const hop of hops) {
      await router.navigate(hop);
      const s = router.state.location.searchStr;
      expect(s, `tenant lost after navigating to ${JSON.stringify(hop)}`).toContain(
        "tenant=acme",
      );
      expect(router.state.location.search).toMatchObject({ tenant: "acme" });
    }
  });

  it("does not add ?tenant when it was never present", async () => {
    const router = buildTestRouter("/");
    await router.load();
    await router.navigate({ to: "/platform" });
    expect(router.state.location.searchStr).not.toContain("tenant=");
    expect(router.state.location.search.tenant).toBeUndefined();
  });

  it("updates ?tenant when a navigation explicitly overrides it", async () => {
    const router = buildTestRouter("/?tenant=acme");
    await router.load();
    await router.navigate({ to: "/platform", search: { tenant: "other" } });
    expect(router.state.location.searchStr).toContain("tenant=other");
    expect(router.state.location.searchStr).not.toContain("tenant=acme");
  });
});
