import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/platform/businesses")({
  component: BusinessesLayout,
});

function BusinessesLayout() {
  return <Outlet />;
}
