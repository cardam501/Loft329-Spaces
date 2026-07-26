import { createFileRoute } from "@tanstack/react-router";
import { BusinessStatusTab } from "@/components/admin/BusinessStatusTab";

export const Route = createFileRoute("/platform/status")({
  component: PlatformStatus,
});

function PlatformStatus() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <h1 className="text-2xl font-semibold tracking-tight mb-6">Business Status</h1>
      <BusinessStatusTab />
    </div>
  );
}
