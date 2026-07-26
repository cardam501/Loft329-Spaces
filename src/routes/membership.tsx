import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BusinessStatusGuard } from "@/components/guardrails/BusinessStatusGuard";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";

export const Route = createFileRoute("/membership")({
  head: () => ({ meta: [{ title: "Membership — Spaces" }, { name: "description", content: "Five membership tiers. Capped at 100 active members. By application." }] }),
  component: () => (
    <BusinessStatusGuard>
      <ModuleGuard module="memberships" label="Memberships">
        <MembershipPage />
      </ModuleGuard>
    </BusinessStatusGuard>
  ),
});

function MembershipPage() {
  const [types, setTypes] = useState<{ id: string; name: string; description: string | null; monthly_fee: number; hours_included: number; allows_collaborative: boolean }[]>([]);
  useEffect(() => {
    supabase.from("membership_types").select("id,name,description,monthly_fee,hours_included,allows_collaborative").order("display_order").then(({ data }) => setTypes(data ?? []));
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      
      <main className="flex-1 container-editorial py-20">
        <div className="eyebrow mb-4">Membership</div>
        <h1 className="mb-4">Five tiers. One hundred members.</h1>
        <p className="text-muted-foreground max-w-2xl mb-12">Each member belongs to one tier. Pricing and benefits are set in the system and may evolve.</p>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {types.map((t) => (
            <Card key={t.id}>
              <CardHeader>
                <div className="flex items-start justify-between">
                  <CardTitle className="serif text-2xl">{t.name}</CardTitle>
                  {t.allows_collaborative && <Badge variant="secondary">Collaborative</Badge>}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-muted-foreground">
                <p>{t.description ?? "—"}</p>
                <div className="pt-3 border-t border-border text-foreground">
                  <div>{t.monthly_fee > 0 ? `$${t.monthly_fee}/mo` : "Configured per agreement"}</div>
                  <div>{t.hours_included > 0 ? `${t.hours_included} hours included` : "Pay as you book"}</div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </main>
      
    </div>
  );
}
