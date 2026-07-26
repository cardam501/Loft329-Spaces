import { showWriteError } from "@/lib/rls-error";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Loader2, Plus, Trash2, Pencil, Users2, ShieldCheck, Info } from "lucide-react";
import {
  PERMISSION_MODULES,
  type PermissionMap,
  type PermissionLevel,
  type PermissionModuleKey,
} from "@/lib/custom-permissions";
import {
  createCustomRole,
  updateCustomRole,
  deleteCustomRole,
  assignCustomRole,
} from "@/lib/custom-permissions.functions";

type CustomRoleRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: PermissionMap;
  created_at: string;
};

type ProfileRow = {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
};

type AssignmentRow = {
  user_id: string;
  custom_role_id: string;
};

const LEVEL_LABEL: Record<PermissionLevel, string> = {
  none: "No access",
  view: "View only",
  manage: "Full management",
};

const LEVEL_VARIANT: Record<PermissionLevel, "outline" | "secondary" | "default"> = {
  none: "outline",
  view: "secondary",
  manage: "default",
};

export function CustomRolesTab() {
  const { tenant } = useTenant();
  const { isAdmin } = useAuth();
  const tenantId = tenant.business_id;

  const createFn = useServerFn(createCustomRole);
  const updateFn = useServerFn(updateCustomRole);
  const deleteFn = useServerFn(deleteCustomRole);
  const assignFn = useServerFn(assignCustomRole);

  const [roles, setRoles] = useState<CustomRoleRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [editing, setEditing] = useState<CustomRoleRow | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: r }, { data: p }, { data: a }] = await Promise.all([
      supabase.from("custom_roles").select("id,name,description,permissions,created_at")
        .eq("business_id", tenantId).order("created_at", { ascending: true }),
      supabase.from("profiles").select("id,email,first_name,last_name").eq("business_id", tenantId),
      supabase.from("user_custom_roles").select("user_id,custom_role_id").eq("business_id", tenantId),
    ]);
    setRoles(((r ?? []) as unknown) as CustomRoleRow[]);
    setProfiles((p ?? []) as ProfileRow[]);
    const map: Record<string, string> = {};
    for (const row of (a ?? []) as AssignmentRow[]) map[row.user_id] = row.custom_role_id;
    setAssignments(map);
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void load(); }, [load]);

  const handleSave = async (form: {
    id?: string;
    name: string;
    description: string;
    permissions: PermissionMap;
  }) => {
    if (!isAdmin) { toast.error("Only admins can manage custom roles"); return; }
    if (!form.name.trim()) { toast.error("Role name is required"); return; }
    setBusy("save");
    try {
      if (form.id) {
        await updateFn({ data: {
          id: form.id, name: form.name.trim(),
          description: form.description.trim() || null,
          permissions: form.permissions,
        }});
        toast.success("Role updated");
      } else {
        await createFn({ data: {
          business_id: tenantId,
          name: form.name.trim(),
          description: form.description.trim() || null,
          permissions: form.permissions,
        }});
        toast.success("Role created");
      }
      setEditing(null);
      setCreating(false);
      await load();
    } catch (e) {
      showWriteError(e, "Failed to save role");
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (row: CustomRoleRow) => {
    if (!window.confirm(`Delete role "${row.name}"? Users assigned to it will lose the extra access.`)) return;
    setBusy(row.id);
    try {
      await deleteFn({ data: { id: row.id } });
      toast.success("Role deleted");
      await load();
    } catch (e) {
      showWriteError(e, "Failed to delete");
    } finally {
      setBusy(null);
    }
  };

  const handleAssign = async (userId: string, roleId: string | null) => {
    setBusy(`a:${userId}`);
    try {
      await assignFn({ data: { business_id: tenantId, user_id: userId, custom_role_id: roleId } });
      setAssignments((m) => {
        const next = { ...m };
        if (roleId) next[userId] = roleId;
        else delete next[userId];
        return next;
      });
      toast.success(roleId ? "Role assigned" : "Role removed");
    } catch (e) {
      showWriteError(e, "Failed to assign role");
    } finally {
      setBusy(null);
    }
  };

  const nameFor = (p: ProfileRow) => {
    const n = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
    return n || p.email || p.id.slice(0, 8);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" /> Custom Roles & Permissions
        </h2>
        <p className="text-sm text-muted-foreground">
          Create job-specific roles (Manager, Front Desk, Scheduler…) and grant
          per-module access. Owners and Admins always keep full access;
          sensitive areas like Billing and Branding stay off-limits for custom
          roles by design.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200/60 bg-amber-50/40 px-4 py-3 text-sm text-amber-900 flex items-start gap-2">
        <Info className="h-4 w-4 mt-0.5 shrink-0" />
        <span>
          Custom roles are additive — the user keeps their base role (member,
          staff, etc.) and gains the module access listed here.
        </span>
      </div>

      <div className="flex justify-end">
        <Button onClick={() => setCreating(true)} disabled={!isAdmin}>
          <Plus className="h-4 w-4 mr-1.5" /> New custom role
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Defined roles</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground">
              <Loader2 className="inline h-4 w-4 animate-spin mr-2" /> Loading…
            </div>
          ) : roles.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-sm">
              No custom roles yet. Click "New custom role" to create one.
            </div>
          ) : (
            <div className="divide-y">
              {roles.map((r) => {
                const assignedCount = Object.values(assignments).filter((id) => id === r.id).length;
                return (
                  <div key={r.id} className="p-4 flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="font-semibold">{r.name}</div>
                        <Badge variant="outline" className="text-xs">
                          <Users2 className="h-3 w-3 mr-1" /> {assignedCount} assigned
                        </Badge>
                      </div>
                      {r.description && (
                        <div className="text-sm text-muted-foreground mt-0.5">{r.description}</div>
                      )}
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {PERMISSION_MODULES.map((m) => {
                          const lvl = (r.permissions?.[m.key] ?? "none") as PermissionLevel;
                          if (lvl === "none") return null;
                          return (
                            <Badge key={m.key} variant={LEVEL_VARIANT[lvl]} className="text-xs">
                              {m.label}: {LEVEL_LABEL[lvl]}
                            </Badge>
                          );
                        })}
                        {Object.values(r.permissions ?? {}).every((v) => !v || v === "none") && (
                          <span className="text-xs text-muted-foreground">No modules granted</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)} disabled={!isAdmin}>
                        <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                      </Button>
                      <Button
                        size="sm" variant="outline"
                        onClick={() => handleDelete(r)}
                        disabled={!isAdmin || busy === r.id}
                        className="text-destructive hover:text-destructive"
                      >
                        {busy === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Assign to users</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">User</th>
                  <th className="px-4 py-3 text-left">Custom role</th>
                </tr>
              </thead>
              <tbody>
                {profiles.length === 0 ? (
                  <tr><td colSpan={2} className="px-4 py-8 text-center text-muted-foreground">No users yet.</td></tr>
                ) : profiles.map((p) => {
                  const current = assignments[p.id] ?? "";
                  return (
                    <tr key={p.id} className="border-t">
                      <td className="px-4 py-3">
                        <div className="font-medium">{nameFor(p)}</div>
                        <div className="text-xs text-muted-foreground">{p.email ?? "—"}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Select
                            value={current || "__none"}
                            onValueChange={(v) => handleAssign(p.id, v === "__none" ? null : v)}
                            disabled={!isAdmin || busy === `a:${p.id}` || roles.length === 0}
                          >
                            <SelectTrigger className="w-64 h-9">
                              <SelectValue placeholder="No custom role" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none">No custom role</SelectItem>
                              {roles.map((r) => (
                                <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {busy === `a:${p.id}` && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <RoleEditorDialog
        open={creating || !!editing}
        role={editing}
        busy={busy === "save"}
        onClose={() => { setEditing(null); setCreating(false); }}
        onSave={handleSave}
      />
    </div>
  );
}

function RoleEditorDialog({
  open, role, busy, onClose, onSave,
}: {
  open: boolean;
  role: CustomRoleRow | null;
  busy: boolean;
  onClose: () => void;
  onSave: (form: { id?: string; name: string; description: string; permissions: PermissionMap }) => void | Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [perms, setPerms] = useState<PermissionMap>({});

  useEffect(() => {
    if (open) {
      setName(role?.name ?? "");
      setDescription(role?.description ?? "");
      setPerms(role?.permissions ?? {});
    }
  }, [open, role]);

  const setLevel = (key: PermissionModuleKey, level: PermissionLevel) => {
    setPerms((prev) => {
      const next: PermissionMap = { ...prev };
      if (level === "none") delete next[key];
      else next[key] = level;
      return next;
    });
  };

  const grantedCount = useMemo(
    () => Object.values(perms).filter((v) => v && v !== "none").length,
    [perms],
  );

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{role ? "Edit custom role" : "New custom role"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="cr-name">Role name</Label>
            <Input
              id="cr-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Front Desk"
              maxLength={60}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cr-desc">Description (optional)</Label>
            <Textarea
              id="cr-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this role is responsible for…"
              rows={2}
              maxLength={300}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Permissions per module</Label>
              <span className="text-xs text-muted-foreground">{grantedCount} granted</span>
            </div>
            <div className="border rounded-md divide-y">
              {PERMISSION_MODULES.map((m) => {
                const lvl = (perms[m.key] ?? "none") as PermissionLevel;
                return (
                  <div key={m.key} className="p-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{m.label}</div>
                      <div className="text-xs text-muted-foreground truncate">{m.description}</div>
                    </div>
                    <Select value={lvl} onValueChange={(v) => setLevel(m.key, v as PermissionLevel)}>
                      <SelectTrigger className="w-44 h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No access</SelectItem>
                        <SelectItem value="view">View only</SelectItem>
                        <SelectItem value="manage">Full management</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Owner-level areas (Billing, Branding, Role Management, Webhooks, Audit)
              are never available to custom roles.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            onClick={() => onSave({ id: role?.id, name, description, permissions: perms })}
            disabled={busy || !name.trim()}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
            {role ? "Save changes" : "Create role"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
