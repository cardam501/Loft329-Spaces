import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Plus, Pencil, Archive, ArchiveRestore } from "lucide-react";
import { ModulePricingPanel } from "@/components/platform/ModulePricingPanel";
import { QuotePreviewPanel } from "@/components/platform/QuotePreviewPanel";

export const Route = createFileRoute("/platform/packages")({
  component: PackagesMatrix,
});

interface Feature {
  key: string;
  label: string;
  description: string | null;
}
interface PackageRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_monthly: number;
  price_annual: number;
  sort_order: number;
  is_active: boolean;
}
interface PackageFeature {
  package_id: string;
  feature_key: string;
  enabled: boolean;
}
interface Business {
  id: string;
  name: string;
  feature_overrides: Record<string, boolean> | null;
}

function slugify(v: string) {
  return v
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function PackagesMatrix() {
  const qc = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<PackageRow | null>(null);

  const featuresQ = useQuery({
    queryKey: ["features-catalog"],
    queryFn: async (): Promise<Feature[]> => {
      const { data } = await supabase
        .from("platform_features")
        .select("key, label, description")
        .order("sort_order");
      return (data ?? []) as Feature[];
    },
  });

  const packagesQ = useQuery({
    queryKey: ["packages-list-full"],
    queryFn: async (): Promise<PackageRow[]> => {
      const { data } = await supabase
        .from("platform_packages")
        .select("id, slug, name, description, price_monthly, price_annual, sort_order, is_active")
        .order("sort_order");
      return (data ?? []) as unknown as PackageRow[];
    },
  });

  const matrixQ = useQuery({
    queryKey: ["package-features"],
    queryFn: async (): Promise<PackageFeature[]> => {
      const { data } = await supabase
        .from("package_features")
        .select("package_id, feature_key, enabled");
      return (data ?? []) as PackageFeature[];
    },
  });

  const businessesQ = useQuery({
    queryKey: ["platform-businesses-overrides"],
    queryFn: async (): Promise<Business[]> => {
      const { data } = await supabase
        .from("businesses")
        .select("id, name, feature_overrides")
        .order("name");
      return (data ?? []) as Business[];
    },
  });

  const matrix = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const row of matrixQ.data ?? []) {
      m.set(`${row.package_id}:${row.feature_key}`, row.enabled);
    }
    return m;
  }, [matrixQ.data]);

  const visiblePackages = (packagesQ.data ?? []).filter((p) =>
    showArchived ? true : p.is_active,
  );

  const togglePackageFeature = async (packageId: string, featureKey: string, next: boolean) => {
    const { error } = await supabase
      .from("package_features")
      .upsert({ package_id: packageId, feature_key: featureKey, enabled: next });
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["package-features"] });
    qc.invalidateQueries({ queryKey: ["tenant-features"] });
  };

  const setArchived = async (pkg: PackageRow, archived: boolean) => {
    const { error } = await supabase
      .from("platform_packages")
      .update({ is_active: !archived } as never)
      .eq("id", pkg.id);
    if (error) return toast.error(error.message);
    toast.success(archived ? "Package archived" : "Package restored");
    qc.invalidateQueries({ queryKey: ["packages-list-full"] });
    qc.invalidateQueries({ queryKey: ["packages-list"] });
  };

  const openCreate = () => {
    setEditing(null);
    setEditorOpen(true);
  };
  const openEdit = (p: PackageRow) => {
    setEditing(p);
    setEditorOpen(true);
  };

  const [activeBizId, setActiveBizId] = useState<string>("");
  const activeBiz = (businessesQ.data ?? []).find((b) => b.id === activeBizId) ?? null;

  const toggleBusinessOverride = async (featureKey: string, next: boolean | null) => {
    if (!activeBiz) return;
    const current = { ...(activeBiz.feature_overrides ?? {}) };
    if (next === null) delete current[featureKey];
    else current[featureKey] = next;

    const { error } = await supabase
      .from("businesses")
      .update({ feature_overrides: current })
      .eq("id", activeBiz.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["platform-businesses-overrides"] });
    qc.invalidateQueries({ queryKey: ["tenant-features"] });
    toast.success("Override saved");
  };

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[10px] tracking-[0.2em] uppercase text-muted-foreground">
            Entitlements
          </div>
          <h1 className="text-2xl md:text-3xl font-semibold">Packages & Modules</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create tiers, set pricing, and assign modules. Toggle a switch to enable a module for a
            tier.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={showArchived} onCheckedChange={setShowArchived} />
            Show archived
          </label>
          <Button onClick={openCreate}>
            <Plus className="w-4 h-4 mr-1.5" /> New package
          </Button>
        </div>
      </div>

      <ModulePricingPanel />

      <QuotePreviewPanel />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Package tiers</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-4 py-3 font-medium sticky left-0 bg-muted/40 min-w-[220px]">
                    Module
                  </th>
                  {visiblePackages.map((p) => (
                    <th key={p.id} className="text-center px-4 py-3 font-medium min-w-[160px]">
                      <div className="flex flex-col items-center gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className={p.is_active ? "" : "line-through opacity-60"}>
                            {p.name}
                          </span>
                          {!p.is_active && (
                            <Badge variant="outline" className="text-[9px]">
                              Archived
                            </Badge>
                          )}
                        </div>
                        <div className="text-[10px] text-muted-foreground normal-case font-normal">
                          ${Number(p.price_monthly).toLocaleString()}/mo · $
                          {Number(p.price_annual).toLocaleString()}/yr
                        </div>
                        <div className="flex items-center gap-1 mt-0.5">
                          <button
                            className="p-1 rounded hover:bg-muted"
                            title="Edit"
                            onClick={() => openEdit(p)}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            className="p-1 rounded hover:bg-muted"
                            title={p.is_active ? "Archive" : "Restore"}
                            onClick={() => setArchived(p, p.is_active)}
                          >
                            {p.is_active ? (
                              <Archive className="w-3 h-3" />
                            ) : (
                              <ArchiveRestore className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(featuresQ.data ?? []).map((f) => (
                  <tr key={f.key} className="border-t">
                    <td className="px-4 py-3 sticky left-0 bg-card">
                      <div className="font-medium">{f.label}</div>
                      {f.description && (
                        <div className="text-xs text-muted-foreground">{f.description}</div>
                      )}
                    </td>
                    {visiblePackages.map((p) => {
                      const enabled = matrix.get(`${p.id}:${f.key}`) ?? false;
                      return (
                        <td key={p.id} className="text-center px-4 py-3">
                          <Switch
                            checked={enabled}
                            disabled={!p.is_active}
                            onCheckedChange={(v) => togglePackageFeature(p.id, f.key, v)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {visiblePackages.length === 0 && (
                  <tr>
                    <td
                      className="px-4 py-8 text-center text-sm text-muted-foreground"
                      colSpan={1 + (featuresQ.data?.length ?? 0)}
                    >
                      No packages yet — click <strong>New package</strong> to create the first
                      tier.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Per-business overrides</CardTitle>
          <p className="text-xs text-muted-foreground">
            Overrides take precedence over the assigned package. Leave a row at &quot;Inherit&quot;
            to use the package default. For custom pricing and agreement tracking, open the
            business detail page.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <Select value={activeBizId} onValueChange={setActiveBizId}>
            <SelectTrigger className="w-full sm:max-w-sm">
              <SelectValue placeholder="Pick a business…" />
            </SelectTrigger>
            <SelectContent>
              {(businessesQ.data ?? []).map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {activeBiz && (
            <div className="rounded-lg border divide-y">
              {(featuresQ.data ?? []).map((f) => {
                const overrides = activeBiz.feature_overrides ?? {};
                const hasOverride = f.key in overrides;
                const value = hasOverride ? Boolean(overrides[f.key]) : "inherit";
                return (
                  <div key={f.key} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{f.label}</div>
                      <div className="text-xs text-muted-foreground">{f.description}</div>
                    </div>
                    <Select
                      value={String(value)}
                      onValueChange={(v) => {
                        if (v === "inherit") toggleBusinessOverride(f.key, null);
                        else toggleBusinessOverride(f.key, v === "true");
                      }}
                    >
                      <SelectTrigger className="w-[140px] h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inherit">Inherit</SelectItem>
                        <SelectItem value="true">Enabled</SelectItem>
                        <SelectItem value="false">Disabled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <PackageEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        pkg={editing}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["packages-list-full"] });
          qc.invalidateQueries({ queryKey: ["packages-list"] });
        }}
      />
    </div>
  );
}

function PackageEditorDialog({
  open,
  onOpenChange,
  pkg,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  pkg: PackageRow | null;
  onSaved: () => void;
}) {
  const isEdit = !!pkg;
  const [name, setName] = useState(pkg?.name ?? "");
  const [slug, setSlug] = useState(pkg?.slug ?? "");
  const [description, setDescription] = useState(pkg?.description ?? "");
  const [monthly, setMonthly] = useState(String(pkg?.price_monthly ?? 0));
  const [annual, setAnnual] = useState(String(pkg?.price_annual ?? 0));
  const [sortOrder, setSortOrder] = useState(String(pkg?.sort_order ?? 100));
  const [saving, setSaving] = useState(false);

  // Reset form when opening
  useMemo(() => {
    if (open) {
      setName(pkg?.name ?? "");
      setSlug(pkg?.slug ?? "");
      setDescription(pkg?.description ?? "");
      setMonthly(String(pkg?.price_monthly ?? 0));
      setAnnual(String(pkg?.price_annual ?? 0));
      setSortOrder(String(pkg?.sort_order ?? 100));
    }
  }, [open, pkg]);

  const save = async () => {
    if (!name.trim()) return toast.error("Name is required");
    const finalSlug = slug.trim() || slugify(name);
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        slug: finalSlug,
        description: description.trim() || null,
        price_monthly: Number(monthly) || 0,
        price_annual: Number(annual) || 0,
        sort_order: Number(sortOrder) || 100,
      };
      if (isEdit && pkg) {
        const { error } = await supabase
          .from("platform_packages")
          .update(payload as never)
          .eq("id", pkg.id);
        if (error) throw error;
        toast.success("Package updated");
      } else {
        const { error } = await supabase.from("platform_packages").insert(payload as never);
        if (error) throw error;
        toast.success("Package created");
      }
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit package" : "New package"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Starter" />
          </div>
          <div className="grid gap-1.5">
            <Label>Slug</Label>
            <Input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="auto-generated from name"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Description</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short marketing description"
              rows={2}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <Label>Monthly price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={monthly}
                onChange={(e) => setMonthly(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Annual price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={annual}
                onChange={(e) => setAnnual(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Sort order</Label>
            <Input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : isEdit ? "Save changes" : "Create package"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Preserve tree-shakeable import used elsewhere.
export { DialogTrigger };
