import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Globe, Save, Search } from "lucide-react";

export const Route = createFileRoute("/platform/domains")({
  component: DomainsPage,
  head: () => ({
    meta: [
      { title: "Custom Domains — Super Admin" },
      { name: "description", content: "Manage custom domain mappings across all tenants." },
    ],
  }),
});

interface Row {
  id: string;
  name: string;
  slug: string;
  subdomain: string | null;
  custom_domain: string | null;
  status: string;
}

function DomainsPage() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { subdomain: string; custom_domain: string }>>({});

  const rowsQ = useQuery({
    queryKey: ["platform-domains"],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase
        .from("businesses")
        .select("id,name,slug,subdomain,custom_domain,status")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const filtered = useMemo(() => {
    const list = rowsQ.data ?? [];
    if (!q.trim()) return list;
    const term = q.toLowerCase();
    return list.filter(
      (r) =>
        r.name.toLowerCase().includes(term) ||
        r.slug.toLowerCase().includes(term) ||
        (r.custom_domain ?? "").toLowerCase().includes(term) ||
        (r.subdomain ?? "").toLowerCase().includes(term),
    );
  }, [rowsQ.data, q]);

  const draftFor = (r: Row) =>
    drafts[r.id] ?? { subdomain: r.subdomain ?? "", custom_domain: r.custom_domain ?? "" };

  const save = async (r: Row) => {
    const d = draftFor(r);
    const payload = {
      subdomain: d.subdomain.trim() || null,
      custom_domain: d.custom_domain.trim() || null,
    };
    const { error } = await supabase.from("businesses").update(payload).eq("id", r.id);
    if (error) return toast.error(error.message);
    toast.success(`Updated ${r.name}`);
    setDrafts((prev) => {
      const { [r.id]: _drop, ...rest } = prev;
      return rest;
    });
    qc.invalidateQueries({ queryKey: ["platform-domains"] });
  };

  return (
    <div className="p-4 md:p-8 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <Globe className="h-5 w-5" /> Custom Domains
          </h1>
          <p className="text-sm text-muted-foreground">Map subdomains and custom domains for every tenant.</p>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search business or domain…" className="pl-9 w-72" />
        </div>
      </header>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Business</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Subdomain</th>
                  <th className="px-4 py-3 text-left">Custom Domain</th>
                  <th className="px-4 py-3 w-24" />
                </tr>
              </thead>
              <tbody>
                {rowsQ.isLoading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No businesses found.</td></tr>
                ) : (
                  filtered.map((r) => {
                    const d = draftFor(r);
                    const dirty =
                      d.subdomain !== (r.subdomain ?? "") || d.custom_domain !== (r.custom_domain ?? "");
                    return (
                      <tr key={r.id} className="border-t">
                        <td className="px-4 py-3">
                          <div className="font-medium">{r.name}</div>
                          <div className="text-xs text-muted-foreground">{r.slug}</div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline">{r.status}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Input
                            value={d.subdomain}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [r.id]: { ...d, subdomain: e.target.value } }))
                            }
                            placeholder="tenant"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <Input
                            value={d.custom_domain}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [r.id]: { ...d, custom_domain: e.target.value } }))
                            }
                            placeholder="app.example.com"
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button size="sm" disabled={!dirty} onClick={() => save(r)}>
                            <Save className="h-3.5 w-3.5 mr-1" /> Save
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        DNS: point custom domains via A record <code>185.158.133.1</code> and a <code>TXT _lovable</code> verify record.
      </p>
    </div>
  );
}
