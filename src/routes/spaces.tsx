import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";

export const Route = createFileRoute("/spaces")({
  head: () => ({ meta: [{ title: "Spaces" }, { name: "description", content: "Studios and offices available for booking, each with its own rules." }] }),
  component: () => (
    <BusinessStatusGuard>
      <ModuleGuard module="bookings" label="Spaces & Bookings">
        <SpacesPage />
      </ModuleGuard>
    </BusinessStatusGuard>
  ),
});

function SpacesPage() {
  const [spaces, setSpaces] = useState<{ id: string; name: string; description: string | null; capacity: number; base_hourly_rate: number; allows_collaborative: boolean }[]>([]);
  useEffect(() => {
    supabase.from("spaces").select("id,name,description,capacity,base_hourly_rate,allows_collaborative").order("display_order").then(({ data }) => setSpaces(data ?? []));
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      
      <main className="flex-1 container-editorial py-20">
        <div className="eyebrow mb-4">Spaces</div>
        <h1 className="mb-12">Four rooms. Each with its own rules.</h1>
        <div className="grid md:grid-cols-2 gap-6">
          {spaces.map((s) => (
            <Card key={s.id}>
              <CardHeader>
                <CardTitle className="serif text-2xl">{s.name}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-muted-foreground mb-4">{s.description}</p>
                <div className="text-sm flex gap-4 text-muted-foreground">
                  <span>Capacity {s.capacity}</span>
                  <span>·</span>
                  <span>From ${s.base_hourly_rate}/hr</span>
                  {s.allows_collaborative && (<><span>·</span><span>Collaborative eligible</span></>)}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </main>
      
    </div>
  );
}
