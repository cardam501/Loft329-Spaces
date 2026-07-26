import { Outlet, Link, createRootRoute, HeadContent, Scripts, retainSearchParams } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/lib/auth-context";
import { TenantProvider } from "@/lib/tenant-context";
import { DevBusinessSwitcher } from "@/components/dev/DevBusinessSwitcher";
import { ImpersonationBanner } from "@/components/platform/ImpersonationBanner";


import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  validateSearch: (s: Record<string, unknown>): { tenant?: string } => {
    // Only include `tenant` when it's a real string. If we returned
    // `{ tenant: undefined }` explicitly, `retainSearchParams(["tenant"])`
    // would see the key as "already present" and skip retention.
    return typeof s.tenant === "string" && s.tenant.length > 0
      ? { tenant: s.tenant }
      : {};
  },
  search: { middlewares: [retainSearchParams(["tenant"])] },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Spaces — A members studio for creators" },
      { name: "description", content: "Spaces is a 100-member creative studio and collaborative workspace. Private bookings, shared access, by application." },
      { property: "og:title", content: "Spaces — A members studio for creators" },
      { property: "og:description", content: "Spaces is a 100-member creative studio and collaborative workspace. Private bookings, shared access, by application." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Spaces — A members studio for creators" },
      { name: "twitter:description", content: "Spaces is a 100-member creative studio and collaborative workspace. Private bookings, shared access, by application." },
      { property: "og:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/d708b7ba-5f98-4da4-952d-6d9562b439fb/id-preview-831d0e36--532ff018-34ef-4a94-b83e-499efa36e873.lovable.app-1777432801007.png" },
      { name: "twitter:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/d708b7ba-5f98-4da4-952d-6d9562b439fb/id-preview-831d0e36--532ff018-34ef-4a94-b83e-499efa36e873.lovable.app-1777432801007.png" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  }));
  return (
    <QueryClientProvider client={queryClient}>
      <TenantProvider>
        <AuthProvider>
          <ImpersonationBanner />
          <Outlet />
          <Toaster richColors position="top-right" />
          <DevBusinessSwitcher />
        </AuthProvider>
      </TenantProvider>
    </QueryClientProvider>
  );
}

