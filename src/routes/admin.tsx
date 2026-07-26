import { createFileRoute, redirect } from "@tanstack/react-router";

// Legacy /admin surface — the real admin console lives inside the
// dashboard's "Admin Panel" tab. Preserve the URL by redirecting.
export const Route = createFileRoute("/admin")({
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/dashboard",
      search: { ...(search as Record<string, unknown>), tab: "admin" } as never,
      replace: true,
    });
  },
});
