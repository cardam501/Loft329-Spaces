import { useEffect, useMemo, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";
import { useAuth } from "@/lib/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Search, ShieldCheck, Loader2, History, RefreshCw } from "lucide-react";
import { logAdminAuditSafe } from "@/lib/admin-audit";

// Roles a business admin can assign. Platform-level roles (super_admin,
// platform_admin) are intentionally excluded — only platform admins may
// grant those, and RLS on app_roles blocks it anyway.
const ASSIGNABLE_ROLES = [
  "admin",
  "member",
  "entrepreneur",
  "pianist",
  "philanthropic",
  "non_member",
] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

type Profile = {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
};

type AuditRow = {
  id: string;
  admin_id: string | null;
  action: string;
  target_id: string | null;
  metadata: {
    role?: string;
    business_id?: string | null;
    target_email?: string | null;
    target_name?: string | null;
  } | null;
  created_at: string;
};

export function RolesTab() {
  const { tenant } = useTenant();
  const { user, isAdmin } = useAuth();
  const tenantId = tenant.business_id;

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [rolesByUser, setRolesByUser] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditProfiles, setAuditProfiles] = useState<Record<string, Profile>>({});
  const [auditTick, setAuditTick] = useState(0);

  const load = async () => {
    setLoading(true);
    const [{ data: profs }, { data: roles }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id,email,first_name,last_name")
        .eq("business_id", tenantId),
      supabase
        .from("app_roles")
        .select("user_id,role")
        .eq("business_id", tenantId),
    ]);
    setProfiles((profs as Profile[]) ?? []);
    const map: Record<string, string[]> = {};
    for (const r of roles ?? []) {
      const list = map[r.user_id] ?? [];
      if (!list.includes(r.role as string)) list.push(r.role as string);
      map[r.user_id] = list;
    }
    setRolesByUser(map);
    setLoading(false);
  };

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const { data, error } = await supabase
        .from("admin_audit_log")
        .select("id,admin_id,action,target_id,metadata,created_at")
        .in("action", ["role_granted", "role_revoked"])
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      const all = (data ?? []) as unknown as AuditRow[];
      const scoped = all.filter((r) => (r.metadata?.business_id ?? null) === tenantId);
      setAudit(scoped);
      const ids = Array.from(
        new Set(
          scoped
            .flatMap((r) => [r.admin_id, r.target_id])
            .filter(Boolean) as string[],
        ),
      );
      if (ids.length) {
        const { data: pdata } = await supabase
          .from("profiles")
          .select("id,email,first_name,last_name")
          .in("id", ids);
        const map: Record<string, Profile> = {};
        for (const p of (pdata ?? []) as Profile[]) map[p.id] = p;
        setAuditProfiles(map);
      } else {
        setAuditProfiles({});
      }
    } catch (e) {
      console.error("[role_audit_load_fail]", e);
    } finally {
      setAuditLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit, auditTick]);

  const filtered = useMemo(() => {
    if (!q.trim()) return profiles;
    const term = q.toLowerCase();
    return profiles.filter(
      (p) =>
        (p.email ?? "").toLowerCase().includes(term) ||
        (p.first_name ?? "").toLowerCase().includes(term) ||
        (p.last_name ?? "").toLowerCase().includes(term),
    );
  }, [profiles, q]);

  const nameFor = (p?: Profile | null) => {
    if (!p) return "Unknown";
    const n = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
    return n || p.email || p.id.slice(0, 8);
  };

  const toggleRole = async (target: Profile, role: AssignableRole, has: boolean) => {
    if (!isAdmin) {
      toast.error("Only business admins can change roles");
      return;
    }
    const userId = target.id;
    if (userId === user?.id && role === "admin" && has) {
      const ok = window.confirm(
        "Remove your own admin role for this business? You may lose access.",
      );
      if (!ok) return;
    }
    setSaving(`${userId}:${role}`);
    try {
      if (has) {
        const { error } = await supabase
          .from("app_roles")
          .delete()
          .eq("user_id", userId)
          .eq("role", role)
          .eq("business_id", tenantId);
        if (error) throw error;
        setRolesByUser((m) => ({
          ...m,
          [userId]: (m[userId] ?? []).filter((r) => r !== role),
        }));
        toast.success(`Removed ${role.replace("_", " ")}`);
      } else {
        const { error } = await supabase
          .from("app_roles")
          .insert({ user_id: userId, role, business_id: tenantId });
        if (error) throw error;
        setRolesByUser((m) => ({
          ...m,
          [userId]: [...(m[userId] ?? []), role],
        }));
        toast.success(`Granted ${role.replace("_", " ")}`);
      }

      // Record an audit trail entry for this role change.
      const targetName = [target.first_name, target.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();
      await logAdminAuditSafe({
        action: has ? "role_revoked" : "role_granted",
        target_table: "app_roles",
        target_id: userId,
        reason: has ? `Revoked role: ${role}` : `Granted role: ${role}`,
        metadata: {
          role,
          business_id: tenantId,
          target_email: target.email,
          target_name: targetName || null,
        },
      });
      setAuditTick((n) => n + 1);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to update role";
      toast.error(msg);
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" /> Role Management
        </h2>
        <p className="text-sm text-muted-foreground">
          Assign or remove roles for users in this business. Platform-level roles
          (super&nbsp;admin, platform&nbsp;admin) are managed from the platform
          console.
        </p>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or email…"
          className="pl-9"
        />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">User</th>
                  <th className="px-4 py-3 text-left">Current roles</th>
                  <th className="px-4 py-3 text-left">Assign / Revoke</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                      <Loader2 className="inline h-4 w-4 animate-spin mr-2" />
                      Loading users…
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                      No users in this business yet.
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => {
                    const userRoles = rolesByUser[p.id] ?? [];
                    const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
                    return (
                      <tr key={p.id} className="border-t align-top">
                        <td className="px-4 py-3">
                          <div className="font-medium">{name || <span className="text-muted-foreground">—</span>}</div>
                          <div className="text-xs text-muted-foreground">{p.email ?? "—"}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {userRoles.length === 0 ? (
                              <span className="text-xs text-muted-foreground">no role</span>
                            ) : (
                              userRoles.map((r) => (
                                <Badge
                                  key={r}
                                  variant={r.includes("admin") ? "default" : "secondary"}
                                >
                                  {r.replace("_", " ")}
                                </Badge>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {ASSIGNABLE_ROLES.map((role) => {
                              const has = userRoles.includes(role);
                              const key = `${p.id}:${role}`;
                              const busy = saving === key;
                              return (
                                <Button
                                  key={role}
                                  size="sm"
                                  variant={has ? "default" : "outline"}
                                  disabled={busy}
                                  onClick={() => toggleRole(p, role, has)}
                                  className="h-7 text-xs"
                                >
                                  {busy && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                                  {has ? "✓ " : "+ "}
                                  {role.replace("_", " ")}
                                </Button>
                              );
                            })}
                          </div>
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

      <div>
        <div className="flex items-end justify-between gap-3 mb-3">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <History className="h-4 w-4" /> Role Change History
            </h3>
            <p className="text-xs text-muted-foreground">
              Who granted or revoked which role, for whom, and when — scoped to this business.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setAuditTick((n) => n + 1)}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
          </Button>
        </div>

        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">When</th>
                    <th className="px-4 py-3 text-left">Action</th>
                    <th className="px-4 py-3 text-left">Role</th>
                    <th className="px-4 py-3 text-left">Target user</th>
                    <th className="px-4 py-3 text-left">Changed by</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLoading ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                        <Loader2 className="inline h-4 w-4 animate-spin mr-2" />
                        Loading history…
                      </td>
                    </tr>
                  ) : audit.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                        No role changes recorded yet.
                      </td>
                    </tr>
                  ) : (
                    audit.map((r) => {
                      const role = r.metadata?.role ?? "—";
                      const granted = r.action === "role_granted";
                      const targetProfile = r.target_id ? auditProfiles[r.target_id] : null;
                      const targetFallback: Profile | null = r.target_id
                        ? {
                            id: r.target_id,
                            email: r.metadata?.target_email ?? null,
                            first_name: null,
                            last_name: r.metadata?.target_name ?? null,
                          }
                        : null;
                      const target = targetProfile ?? targetFallback;
                      const admin = r.admin_id ? auditProfiles[r.admin_id] : null;
                      return (
                        <tr key={r.id} className="border-t align-top">
                          <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                            {new Date(r.created_at).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={granted ? "default" : "secondary"}>
                              {granted ? "Granted" : "Revoked"}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline">{role.replace("_", " ")}</Badge>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium">{nameFor(target)}</div>
                            {target?.email && (
                              <div className="text-xs text-muted-foreground">{target.email}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium">{nameFor(admin)}</div>
                            {admin?.email && (
                              <div className="text-xs text-muted-foreground">{admin.email}</div>
                            )}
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
      </div>
    </div>
  );
}
