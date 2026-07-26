import { createFileRoute } from "@tanstack/react-router";
import { ModuleMatrixTab } from "@/components/admin/ModuleMatrixTab";

export const Route = createFileRoute("/platform/modules")({
  component: PlatformModules,
});

function PlatformModules() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <h1 className="text-2xl font-semibold tracking-tight mb-6">Modules</h1>
      <ModuleMatrixTab />
    </div>
  );
}
