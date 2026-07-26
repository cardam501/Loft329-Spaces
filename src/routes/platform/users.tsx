import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Users, Search } from "lucide-react";

export const Route = createFileRoute("/platform/users")({
  component: UsersPage,
  head: () => ({
    meta: [
      { title: "Users & Rosters — Super Admin" },
      { name: "description", content: "Platform-wide users, business admins, and staff rosters." },
    ],
  }),
});

interface Row {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  business_id: string | null;
  business_name: string | null;
  roles: string[];
}

const ROLE_TABS = ["all", "platform_admin", "super_admin", "admin", "staff", "member", "user"] as const;
type RoleTab = (typeof ROLE_TABS)[number];

function UsersPage() {
  const [q, setQ] = useState("");
  const [role, setRole] = useState<RoleTab>("all");
  const [businessId, setBusinessId] = useState<string>("all");

  const bizQ = useQuery({
    queryKey: ["platform-users-businesses"],
    queryFn: async () => {
      const { data, error } = await supabase.from("businesses").select("id,name").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const rowsQ = useQuery({
    queryKey: ["platform-users"],
    queryFn: async (): Promise<Row[]> => {
      const [{ data: profiles, error: pe }, { data: roles, error: re }, { data: biz, error: be }] =
        await Promise.all([
          supabase.from("profiles").select("id,email,first_name,last_name,business_id"),
          supabase.from("app_roles").select("user_id,role,business_id"),
          supabase.from("businesses").select("id,name"),
        ]);
      if (pe) throw pe;
      if (re) throw re;
      if (be) throw be;
      const bizMap = new Map((biz ?? []).map((b) => [b.id, b.name]));
      const rolesByUser = new Map<string, string[]>();
      for (const r of roles ?? []) {
        const list = rolesByUser.get(r.user_id) ?? [];
        if (!list.includes(r.role)) list.push(r.role);
        rolesByUser.set(r.user_id, list);
      }
      return (profiles ?? []).map((p) => ({
        id: p.id,
        email: p.email,
        first_name: p.first_name,
        last_name: p.last_name,
        business_id: p.business_id,
        business_name: p.business_id ? bizMap.get(p.business_id) ?? null : null,
        roles: rolesByUser.get(p.id) ?? [],
      }));
    },
  });

  const filtered = useMemo(() => {
    const list = rowsQ.data ?? [];
    return list.filter((r) => {
      if (role !== "all" && !r.roles.includes(role)) return false;
      if (businessId !== "all" && r.business_id !== businessId) return false;
      if (!q.trim()) return true;
      const term = q.toLowerCase();
      return (
        (r.email ?? "").toLowerCase().includes(term) ||
        (r.first_name ?? "").toLowerCase().includes(term) ||
        (r.last_name ?? "").toLowerCase().includes(term) ||
        (r.business_name ?? "").toLowerCase().includes(term)
      );
    });
  }, [rowsQ.data, q, role, businessId]);

  const counts = useMemo(() => {
    const list = rowsQ.data ?? [];
    const c: Record<string, number> = { all: list.length };
    for (const r of list) for (const rl of r.roles) c[rl] = (c[rl] ?? 0) + 1;
    return c;
  }, [rowsQ.data]);

  return (
    <div className="p-4 md:p-8 space-y-6">
      <header>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Users className="h-5 w-5" /> Users & Rosters
        </h1>
        <p className="text-sm text-muted-foreground">
          Platform-wide directory of users, business admins, and staff.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {ROLE_TABS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRole(r)}
            className={`px-3 py-1.5 rounded-md text-xs border transition ${
              role === r ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"
            }`}
          >
            {r.replace("_", " ")} <span className="opacity-60 ml-1">{counts[r] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, business…" className="pl-9" />
        </div>
        <Select value={businessId} onValueChange={setBusinessId}>
          <SelectTrigger className="w-56"><SelectValue placeholder="All businesses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All businesses</SelectItem>
            {(bizQ.data ?? []).map((b) => (
              <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Name</th>
                  <th className="px-4 py-3 text-left">Email</th>
                  <th className="px-4 py-3 text-left">Business</th>
                  <th className="px-4 py-3 text-left">Roles</th>
                </tr>
              </thead>
              <tbody>
                {rowsQ.isLoading ? (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">No users match.</td></tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="px-4 py-3 font-medium">
                        {(r.first_name || r.last_name)
                          ? `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim()
                          : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{r.email ?? "—"}</td>
                      <td className="px-4 py-3">{r.business_name ?? <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {r.roles.length === 0
                            ? <span className="text-muted-foreground text-xs">no role</span>
                            : r.roles.map((rl) => (
                                <Badge key={rl} variant={rl.includes("admin") ? "default" : "secondary"}>
                                  {rl.replace("_", " ")}
                                </Badge>
                              ))}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
