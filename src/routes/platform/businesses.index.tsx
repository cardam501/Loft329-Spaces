import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/platform/StatusBadge";
import { useTenant, type TenantStatus } from "@/lib/tenant-context";
import { toast } from "sonner";
import { LogIn, ExternalLink } from "lucide-react";

export const Route = createFileRoute("/platform/businesses/")({
  component: BusinessesBoard,
});

const STATUSES: TenantStatus[] = [
  "Draft",
  "Setup Incomplete",
  "Payment Required",
  "Active",
  "Suspended",
  "Internal Use",
];

interface BizRow {
  id: string;
  slug: string;
  name: string;
  subdomain: string | null;
  custom_domain: string | null;
  status: string;
  package_id: string | null;
  branding: { primary_color?: string; secondary_color?: string; surface_bg?: string; tagline?: string; logo_url?: string | null } | null;
}

interface PackageRow {
  id: string;
  name: string;
  slug: string;
}

function BusinessesBoard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { impersonate } = useTenant();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const businessesQ = useQuery({
    queryKey: ["platform-businesses"],
    queryFn: async (): Promise<BizRow[]> => {
      const { data, error } = await supabase
        .from("businesses")
        .select("id, slug, name, subdomain, custom_domain, status, package_id, branding")
        .order("name");
      if (error) throw error;
      return data as unknown as BizRow[];
    },
  });

  const packagesQ = useQuery({
    queryKey: ["platform-packages-list"],
    queryFn: async (): Promise<PackageRow[]> => {
      const { data } = await supabase.from("platform_packages").select("id, name, slug").order("sort_order");
      return (data ?? []) as PackageRow[];
    },
  });

  const pkgById = useMemo(() => {
    const m = new Map<string, PackageRow>();
    for (const p of packagesQ.data ?? []) m.set(p.id, p);
    return m;
  }, [packagesQ.data]);

  const filtered = useMemo(() => {
    const list = businessesQ.data ?? [];
    return list.filter((b) => {
      if (statusFilter !== "all" && b.status !== statusFilter) return false;
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        b.name.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.subdomain ?? "").toLowerCase().includes(q)
      );
    });
  }, [businessesQ.data, query, statusFilter]);

  const updateStatus = async (id: string, status: string) => {
    const { error } = await supabase.from("businesses").update({ status }).eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`Status updated to ${status}`);
    qc.invalidateQueries({ queryKey: ["platform-businesses"] });
    qc.invalidateQueries({ queryKey: ["platform-stats"] });
  };

  const updatePackage = async (id: string, packageId: string) => {
    const { error } = await supabase
      .from("businesses")
      .update({ package_id: packageId === "none" ? null : packageId })
      .eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Package updated");
    qc.invalidateQueries({ queryKey: ["platform-businesses"] });
  };

  const doImpersonate = (b: BizRow) => {
    impersonate({
      business_id: b.id,
      name: b.name,
      subdomain: b.subdomain ?? b.slug,
      custom_domain: b.custom_domain,
      status: b.status as TenantStatus,
      branding: {
        logo_url: b.branding?.logo_url ?? null,
        banner_url: (b.branding as { banner_url?: string | null } | null)?.banner_url ?? null,
        primary_color: b.branding?.primary_color ?? "#2d2d2d",
        secondary_color: b.branding?.secondary_color ?? "#b87333",
        surface_bg: b.branding?.surface_bg ?? "#f5f3ee",
        tagline: b.branding?.tagline ?? "",
      },

    });
    toast.success(`Now impersonating ${b.name}`);
    navigate({ to: "/dashboard" });
  };

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="mb-6 flex flex-col gap-1">
        <div className="text-[10px] tracking-[0.2em] uppercase text-muted-foreground">Manage</div>
        <h1 className="text-2xl md:text-3xl font-semibold">Businesses</h1>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <Input
          placeholder="Search by name, slug or subdomain…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="sm:max-w-sm"
        />
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:max-w-[200px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Desktop table */}
      <div className="hidden md:block rounded-lg border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Business</th>
              <th className="text-left px-4 py-3 font-medium">Domain</th>
              <th className="text-left px-4 py-3 font-medium">Package</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
              <th className="text-right px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((b) => (
              <tr key={b.id} className="border-t hover:bg-muted/20">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    {b.branding?.logo_url ? (
                      <Link to="/platform/businesses/$slug" params={{ slug: b.slug }} className="h-7 w-7 rounded shrink-0 block overflow-hidden">
                        <img src={b.branding.logo_url} alt="" className="h-full w-full object-cover" />
                      </Link>
                    ) : (
                      <Link
                        to="/platform/businesses/$slug"
                        params={{ slug: b.slug }}
                        className="h-7 w-7 rounded shrink-0 block"
                        style={{
                          background: `linear-gradient(135deg, ${
                            b.branding?.primary_color ?? "#2d2d2d"
                          }, ${b.branding?.secondary_color ?? "#b87333"})`,
                        }}
                      />
                    )}
                    <div className="min-w-0">
                      <Link
                        to="/platform/businesses/$slug"
                        params={{ slug: b.slug }}
                        className="font-medium truncate hover:underline"
                      >
                        {b.name}
                      </Link>
                      <div className="text-xs text-muted-foreground truncate">{b.slug}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <a
                    href={`https://${b.custom_domain ?? `${b.subdomain ?? b.slug}.example.com`}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {b.custom_domain ?? `${b.subdomain ?? b.slug}.example.com`}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </td>
                <td className="px-4 py-3">
                  <Select
                    value={b.package_id ?? "none"}
                    onValueChange={(v) => updatePackage(b.id, v)}
                  >
                    <SelectTrigger className="h-8 w-[160px] text-xs">
                      <SelectValue placeholder="No package" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No package</SelectItem>
                      {(packagesQ.data ?? []).map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={b.status} />
                    <Select value={b.status} onValueChange={(v) => updateStatus(b.id, v)}>
                      <SelectTrigger className="h-7 w-[44px] text-xs px-2">
                        <span className="sr-only">Change status</span>
                      </SelectTrigger>
                      <SelectContent>
                        {STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/platform/businesses/$slug" params={{ slug: b.slug }}>
                        View
                      </Link>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => doImpersonate(b)}>
                      <LogIn className="h-3.5 w-3.5 mr-1" />
                      Impersonate
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground text-sm">
                  No businesses match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="md:hidden space-y-3">
        {filtered.map((b) => (
          <Card key={b.id}>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start gap-3">
                {b.branding?.logo_url ? (
                  <img src={b.branding.logo_url} alt="" className="h-10 w-10 rounded shrink-0 object-cover" />
                ) : (
                  <span
                    className="h-10 w-10 rounded shrink-0"
                    style={{
                      background: `linear-gradient(135deg, ${
                        b.branding?.primary_color ?? "#2d2d2d"
                      }, ${b.branding?.secondary_color ?? "#b87333"})`,
                    }}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <Link
                    to="/platform/businesses/$slug"
                    params={{ slug: b.slug }}
                    className="font-medium truncate hover:underline"
                  >
                    {b.name}
                  </Link>
                  <div className="text-xs text-muted-foreground truncate">
                    {b.custom_domain ?? `${b.subdomain ?? b.slug}.example.com`}
                  </div>
                </div>
                <StatusBadge status={b.status} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select value={b.status} onValueChange={(v) => updateStatus(b.id, v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={b.package_id ?? "none"}
                  onValueChange={(v) => updatePackage(b.id, v)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Package" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No package</SelectItem>
                    {(packagesQ.data ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" asChild>
                  <Link to="/platform/businesses/$slug" params={{ slug: b.slug }}>View</Link>
                </Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => doImpersonate(b)}>
                  <LogIn className="h-3.5 w-3.5 mr-1" />
                  Impersonate
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {filtered.length === 0 && (
          <div className="text-center text-muted-foreground text-sm py-10">No businesses match.</div>
        )}
      </div>

      {/* unused vars cleanup */}
      <span className="hidden">{pkgById.size}</span>
    </div>
  );
}
