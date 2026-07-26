import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";

import {
  Users,
  Settings,
  RefreshCw,
  Search,
  Shield,
  Zap,
  Camera,
  Heart,
  Music,
  ChevronDown,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { cancelMemberSubscription } from "@/utils/payments.functions";
import { getStripeEnvironment } from "@/lib/stripe";


type Profile = { id: string; first_name: string; last_name: string; email: string };
type MembershipType = { id: string; name: string; monthly_fee: number; hours_included: number };

type Member = {
  id: string;
  user_id: string;
  membership_type_id: string | null;
  status: "pending" | "active" | "inactive" | "approved" | string;
};
type Role = { user_id: string; role: string };

type Row = {
  member: Member | null;
  profile: Profile | null;
  membership: MembershipType | null;
  isAdmin: boolean;
  displayType: string; // "Admin" or membership name
};

const TYPE_STYLES: Record<string, { icon: typeof Shield; pill: string; iconColor: string }> = {
  admin:         { icon: Shield, pill: "bg-slate-100 text-slate-700 border-slate-200", iconColor: "text-slate-600" },
  entrepreneur:  { icon: Zap,    pill: "bg-blue-50 text-blue-700 border-blue-200",     iconColor: "text-blue-600" },
  "non-member":  { icon: Camera, pill: "bg-slate-100 text-slate-700 border-slate-200", iconColor: "text-slate-500" },
  philanthropic: { icon: Heart,  pill: "bg-teal-50 text-teal-700 border-teal-200",     iconColor: "text-teal-600" },
  pianist:       { icon: Music,  pill: "bg-amber-50 text-amber-700 border-amber-200",  iconColor: "text-amber-600" },
};

function styleFor(name: string) {
  const k = name.toLowerCase();
  return (
    TYPE_STYLES[k] ??
    Object.entries(TYPE_STYLES).find(([key]) => k.includes(key))?.[1] ??
    TYPE_STYLES["non-member"]
  );
}

function statusBadge(status: string) {
  const s = status.toLowerCase();
  if (s === "active") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (s === "approved") return "bg-blue-50 text-blue-700 border-blue-200";
  if (s === "pending") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-slate-100 text-slate-600 border-slate-200";
}

export function MembersTab() {
  const cancelSub = useServerFn(cancelMemberSubscription);
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [types, setTypes] = useState<MembershipType[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [cap, setCap] = useState<number>(100);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [showCap, setShowCap] = useState(false);
  const [capDraft, setCapDraft] = useState<string>("100");

  async function loadAll() {
    setRefreshing(true);
    const [p, m, t, r, c] = await Promise.all([
      supabase.from("profiles").select("id,first_name,last_name,email").eq("business_id", tenantId),
      supabase.from("members").select("id,user_id,membership_type_id,status").eq("business_id", tenantId),
      supabase.from("membership_types").select("id,name,monthly_fee,hours_included").eq("business_id", tenantId).order("display_order"),

      supabase.from("app_roles").select("user_id,role").eq("business_id", tenantId),
      supabase.from("member_cap_settings").select("cap_limit").eq("business_id", tenantId).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (p.error) toast.error(p.error.message);

    setProfiles((p.data as Profile[]) ?? []);
    setMembers((m.data as Member[]) ?? []);
    setTypes((t.data as MembershipType[]) ?? []);
    setRoles((r.data as Role[]) ?? []);
    const capValue = (c.data as { cap_limit: number } | null)?.cap_limit ?? 100;
    setCap(capValue);
    setCapDraft(String(capValue));
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { loadAll(); }, [tenantId]);

  const rows: Row[] = useMemo(() => {
    const memberByUser = new Map(members.map((m) => [m.user_id, m]));
    const typeById = new Map(types.map((t) => [t.id, t]));
    const adminUsers = new Set(roles.filter((r) => r.role === "admin").map((r) => r.user_id));

    return profiles.map((p) => {
      const member = memberByUser.get(p.id) ?? null;
      const membership = member?.membership_type_id ? typeById.get(member.membership_type_id) ?? null : null;
      const isAdmin = adminUsers.has(p.id);
      const displayType = isAdmin ? "Admin" : membership?.name ?? "Non-Member";
      return { member, profile: p, membership, isAdmin, displayType };
    });
  }, [profiles, members, types, roles]);

  const urlSearch = useSearch({ from: "/dashboard" });
  const selectedUserId = urlSearch.member || null;
  const selectedRow = selectedUserId ? rows.find((r) => r.profile?.id === selectedUserId) : undefined;


  // Counts for chips
  const typeChips = useMemo(() => {
    const labels = ["Admin", ...types.map((t) => t.name)];
    return labels.map((label) => ({
      label,
      count: rows.filter((r) => r.displayType === label).length,
    }));
  }, [rows, types]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (statusFilter === "active" && r.member?.status !== "active") return false;
      if (statusFilter === "inactive" && r.member?.status === "active") return false;
      if (typeFilter && r.displayType !== typeFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const name = `${r.profile?.first_name ?? ""} ${r.profile?.last_name ?? ""}`.toLowerCase();
        if (!name.includes(q) && !(r.profile?.email ?? "").toLowerCase().includes(q) && !r.displayType.toLowerCase().includes(q))
          return false;
      }
      return true;
    });
  }, [rows, search, statusFilter, typeFilter]);

  const totalCount = rows.length;
  const activeCount = rows.filter(
    (r) =>
      r.member?.status === "active" &&
      (r.membership?.name ?? "").toLowerCase() === "philanthropic",
  ).length;

  async function toggleStatus(row: Row) {
    if (!row.member) return;
    const next = row.member.status === "active" ? "inactive" : "active";
    const { error } = await supabase.from("members").update({ status: next }).eq("id", row.member.id);
    if (error) return showWriteError(error);
    toast.success(`Member ${next === "active" ? "activated" : "deactivated"}`);
    loadAll();
  }

  async function changeMembership(row: Row, newTypeId: string) {
    if (!row.member) return;
    const newType = types.find((t) => t.id === newTypeId);
    const prevType = row.membership;
    const newName = (newType?.name ?? "").toLowerCase();
    const prevName = (prevType?.name ?? "").toLowerCase();
    const isDowngradeToNonMember =
      newName.includes("non-member") || newName === "non_member" || newName === "nonmember";
    const isLeavingPaidPlan =
      !!prevName &&
      prevName !== newName &&
      (prevName.includes("philanthropic") ||
        prevName.includes("entrepreneur") ||
        prevName.includes("pianist"));

    if (newType?.name.toLowerCase() === "pianist" && row.member.status === "active") {
      const currentPianist = rows.find(
        (r) =>
          r.member?.status === "active" &&
          r.membership?.name.toLowerCase() === "pianist" &&
          r.profile?.id !== row.profile?.id,
      );
      if (currentPianist) {
        const name = `${currentPianist.profile?.first_name ?? ""} ${currentPianist.profile?.last_name ?? ""}`.trim() || currentPianist.profile?.email || "the existing Pianist";
        if (!window.confirm(`Only one active Pianist is allowed. Assigning this user will deactivate ${name}. Continue?`)) {
          return;
        }
      }
    }

    if (isDowngradeToNonMember && isLeavingPaidPlan) {
      const ok = window.confirm(
        "Downgrading this member to Non-Member will:\n\n" +
          "• Cancel their active membership subscription (if any)\n" +
          "• Remove their paid membership role\n" +
          "• Expire any approved Philanthropic application (a new application + approval will be required to rejoin)\n\n" +
          "Continue?",
      );
      if (!ok) return;
    }

    const { error } = await supabase
      .from("members")
      .update({ membership_type_id: newTypeId })
      .eq("id", row.member.id);
    if (error) return showWriteError(error);

    if (isDowngradeToNonMember && isLeavingPaidPlan && row.profile) {
      const userId = row.profile.id;
      const email = row.profile.email;

      const { error: roleErr } = await supabase
        .from("app_roles")
        .delete()
        .eq("user_id", userId)
        .in("role", ["philanthropic", "entrepreneur", "pianist", "member"]);
      if (roleErr) console.error("[downgrade] role removal failed", roleErr);

      if (email) {
        const { error: appErr } = await supabase
          .from("applications")
          .update({ status: "expired" })
          .eq("email", email)
          .in("status", ["approved", "pending"]);
        if (appErr) console.error("[downgrade] application expire failed", appErr);
      }

      try {
        const result = await cancelSub({
          data: { targetUserId: userId, environment: getStripeEnvironment() },
        });
        if (result?.hadSubscription) {
          toast.success(
            result.cancelled
              ? "Downgraded · subscription cancelled · prior approval expired"
              : "Downgraded · subscription cleared locally (Stripe cancel failed — review manually)",
          );
        } else {
          toast.success("Downgraded to Non-Member · prior approval expired");
        }
      } catch (err) {
        console.error("[downgrade] cancel subscription failed", err);
        toast.success("Downgraded to Non-Member · prior approval expired");
        toast.error("Could not cancel Stripe subscription — please cancel it manually.");
      }
    } else {
      toast.success("Membership updated");
    }
    loadAll();
  }

  async function toggleAdmin(row: Row) {
    if (!row.profile) return;
    if (row.isAdmin) {
      if (!window.confirm("Revoke admin role from this user?")) return;
      const { error } = await supabase
        .from("app_roles")
        .delete()
        .eq("user_id", row.profile.id)
        .eq("role", "admin");
      if (error) return showWriteError(error);
      toast.success("Admin role revoked");
    } else {
      if (!window.confirm("Grant admin role to this user? They will gain full access, and any active membership subscription will be cancelled so they are no longer billed.")) return;
      const { error } = await supabase
        .from("app_roles")
        .insert({ user_id: row.profile.id, role: "admin" });
      if (error) return showWriteError(error);
      // Cancel any active membership subscription so the new admin isn't billed.
      try {
        const result = await cancelSub({
          data: { targetUserId: row.profile.id, environment: getStripeEnvironment() },
        });
        if (result?.hadSubscription) {
          toast.success(result.cancelled
            ? "Admin granted · membership subscription cancelled"
            : "Admin granted · subscription cleared locally (Stripe cancel failed — review manually)");
        } else {
          toast.success("Admin role granted");
        }
      } catch (err) {
        console.error("cancelMemberSubscription failed", err);
        toast.success("Admin role granted");
        toast.error("Could not cancel Stripe subscription — please cancel it manually.");
      }
    }
    loadAll();
  }

  async function saveCap() {
    const n = parseInt(capDraft, 10);
    if (!Number.isFinite(n) || n < 1) return toast.error("Enter a valid cap");
    const { error } = await supabase.from("member_cap_settings").insert({ cap_limit: n, business_id: tenantId });
    if (error) return showWriteError(error);
    toast.success("Cap updated");
    setShowCap(false);
    loadAll();
  }

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading members…</div>;

  if (selectedRow) {
    return <MemberProfilePanel row={selectedRow} />;
  }


  const capPct = Math.min(100, Math.round((activeCount / Math.max(cap, 1)) * 100));

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl bg-gradient-to-br from-[#f59e5c] to-[#14b8a6] flex items-center justify-center text-white shrink-0">
            <Users className="h-5 w-5 sm:h-6 sm:w-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold text-[#0f172a] leading-tight truncate">Member Management</h2>
            <p className="text-xs sm:text-sm text-slate-500">{totalCount} total · {activeCount} active Philanthropic</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowCap((v) => !v)}
            className="flex items-center gap-2 text-sm border border-slate-200 rounded-lg px-3 py-1.5 hover:bg-slate-50"
          >
            <Settings className="h-4 w-4" /> Cap Settings
          </button>
          <button
            onClick={loadAll}
            className="flex items-center gap-2 text-sm border border-slate-200 rounded-lg px-3 py-1.5 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Cap settings modal */}
      {showCap && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowCap(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-[#fff1e6] flex items-center justify-center">
                  <Settings className="h-5 w-5 text-[#f59e5c]" />
                </div>
                <h3 className="text-lg font-semibold text-[#0f172a]">Member Cap</h3>
              </div>
              <button
                onClick={() => setShowCap(false)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-slate-500 mb-5">
              Set the maximum active Philanthropic members allowed. Other membership types and admins do not count toward this cap. Currently{" "}
              <span className="font-semibold text-[#0f172a]">{activeCount}</span> active Philanthropic member{activeCount === 1 ? "" : "s"}.
            </p>
            <label className="block text-sm font-medium text-[#0f172a] mb-2">Cap Limit</label>
            <input
              type="number"
              min={1}
              value={capDraft}
              onChange={(e) => setCapDraft(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm mb-6 focus:outline-none focus:ring-2 focus:ring-[var(--business-primary)]/30"
            />
            <div className="flex items-center gap-3">
              <button
                onClick={() => setShowCap(false)}
                className="flex-1 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-[#0f172a] hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={saveCap}
                className="flex-1 py-2.5 rounded-lg bg-[var(--business-primary)] hover:opacity-90 text-[var(--business-primary-foreground)] text-sm font-medium"
              >
                Save Cap
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Search + status filter */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, or type..."
            className="w-full pl-9 pr-4 py-2.5 text-sm border border-slate-200 rounded-full bg-white focus:outline-none focus:ring-2 focus:ring-[var(--business-primary)]/20"
          />
        </div>
        <div className="flex items-center bg-slate-100 rounded-lg p-1 self-start sm:self-auto overflow-x-auto">
          {(["all", "active", "inactive"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-sm rounded-md capitalize transition-colors whitespace-nowrap ${
                statusFilter === s ? "bg-[var(--business-primary)] text-[var(--business-primary-foreground)]" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Type chips */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {typeChips.map(({ label, count }) => {
          const st = styleFor(label);
          const Icon = st.icon;
          const active = typeFilter === label;
          return (
            <button
              key={label}
              onClick={() => setTypeFilter(active ? null : label)}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-medium ${st.pill} ${
                active ? "ring-2 ring-offset-1 ring-[var(--business-primary)]" : ""
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${st.iconColor}`} />
              {label} <span className="ml-1 font-semibold">{count}</span>
            </button>
          );
        })}
        {typeFilter && (
          <button onClick={() => setTypeFilter(null)} className="text-xs text-slate-500 hover:text-slate-700 underline">
            Clear
          </button>
        )}
      </div>

      {/* Table */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="hidden md:grid grid-cols-12 px-4 py-3 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          <div className="col-span-4">Member</div>
          <div className="col-span-4">Membership</div>
          <div className="col-span-2">Status</div>
          <div className="col-span-2 text-right">Actions</div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No members match your filters.</div>
        ) : (
          filteredRows.map((row) => {
            const st = styleFor(row.displayType);
            const Icon = st.icon;
            const name = `${row.profile?.first_name ?? ""} ${row.profile?.last_name ?? ""}`.trim();
            const fee = row.membership?.monthly_fee ?? 0;
            return (
              <div
                key={row.profile?.id}
                className="flex flex-col gap-3 px-4 py-4 border-t border-slate-100 md:grid md:grid-cols-12 md:gap-2 md:items-center"
              >
                <div className="md:col-span-4 min-w-0">
                  <div className="text-sm font-semibold text-[#0f172a] truncate">{name || "—"}</div>
                  <div className="text-xs text-slate-500 truncate">{row.profile?.email || "No email on record"}</div>
                </div>
                <div className="md:col-span-4 flex flex-wrap items-center gap-2">
                  {row.isAdmin ? (
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs ${st.pill}`}>
                      <Icon className={`h-3.5 w-3.5 ${st.iconColor}`} />
                      Admin
                      <ChevronDown className="h-3 w-3 opacity-50" />
                    </span>
                  ) : (
                    <div className={`inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 rounded-full border text-xs ${st.pill}`}>
                      <Icon className={`h-3.5 w-3.5 ${st.iconColor}`} />
                      <select
                        value={row.member?.membership_type_id ?? ""}
                        onChange={(e) => changeMembership(row, e.target.value)}
                        className="bg-transparent text-xs font-medium pr-1 outline-none cursor-pointer max-w-[140px]"
                      >
                        {types.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}{t.monthly_fee > 0 ? ` $${t.monthly_fee}/mo` : ""}
                          </option>
                        ))}
                      </select>
                      {fee > 0 && <span className="text-xs whitespace-nowrap">${fee}/mo</span>}
                    </div>
                  )}
                </div>
                <div className="md:col-span-2">
                  <span className={`inline-block px-2.5 py-0.5 rounded-full border text-xs capitalize ${statusBadge(row.member?.status ?? "pending")}`}>
                    {row.member?.status ?? "pending"}
                  </span>
                </div>
                <div className="md:col-span-2 md:text-right">
                  <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
                    {row.member && (
                      <button
                        onClick={() => toggleStatus(row)}
                        className={`text-xs font-medium px-3 py-1 rounded-md border transition-colors ${
                          row.member.status === "active"
                            ? "border-rose-200 text-rose-600 hover:bg-rose-50"
                            : "border-emerald-200 text-emerald-600 hover:bg-emerald-50"
                        }`}
                      >
                        {row.member.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    )}
                    <button
                      onClick={() => toggleAdmin(row)}
                      className={`text-xs font-medium px-3 py-1 rounded-md border transition-colors ${
                        row.isAdmin
                          ? "border-slate-300 text-slate-700 hover:bg-slate-50"
                          : "border-blue-200 text-blue-600 hover:bg-blue-50"
                      }`}
                      title={row.isAdmin ? "Revoke admin role" : "Grant admin role"}
                    >
                      {row.isAdmin ? "Revoke Admin" : "Make Admin"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

type BookingHistory = {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  space_id: string;
  status: string;
  payment_status: string | null;
  total_amount: number | null;
};

type BillingHistory = {
  id: string;
  type: string;
  amount: number;
  status: string;
  created_at: string;
  booking_id: string | null;
};

type MemberHours = {
  hours_used_this_month: number | null;
  hours_remaining_this_month: number | null;
  hours_period_start: string | null;
};

function MemberProfilePanel({ row }: { row: Row }) {
  const [bookings, setBookings] = useState<BookingHistory[]>([]);
  const [billing, setBilling] = useState<BillingHistory[]>([]);
  const [hours, setHours] = useState<MemberHours | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!row.profile) return;
    setLoading(true);
    Promise.all([
      supabase
        .from("bookings")
        .select("id,title,start_time,end_time,space_id,status,payment_status,total_amount")
        .eq("user_id", row.profile.id)
        .order("start_time", { ascending: false })
        .limit(50),
      supabase
        .from("billing")
        .select("id,type,amount,status,created_at,booking_id")
        .eq("user_id", row.profile.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("members")
        .select("hours_used_this_month,hours_remaining_this_month,hours_period_start")
        .eq("user_id", row.profile.id)
        .maybeSingle(),
    ]).then(([bRes, billRes, hRes]) => {
      setBookings((bRes.data as BookingHistory[]) ?? []);
      setBilling((billRes.data as BillingHistory[]) ?? []);
      setHours((hRes.data as MemberHours | null) ?? null);
      setLoading(false);
    });
  }, [row.profile?.id]);

  const profile = row.profile;
  const member = row.member;
  const membership = row.membership;
  const name = `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim() || profile?.email || "—";
  const style = styleFor(row.displayType);
  const Icon = style.icon;

  return (
    <div className="p-4 sm:p-6 md:p-8">
      <Link
        to="/dashboard"
        search={{ tab: "members" }}
        className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 mb-4"
      >
        ← Back to members
      </Link>

      <div className="border border-slate-200 rounded-xl bg-white p-6 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-6">
          <div className="h-14 w-14 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600">
            <Icon className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-slate-900 truncate">{name}</h2>
            <p className="text-sm text-slate-500 truncate">{profile?.email || "No email on record"}</p>
          </div>
          <div className="sm:ml-auto flex flex-wrap gap-2">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-sm font-medium ${style.pill}`}>
              <Icon className={`h-4 w-4 ${style.iconColor}`} />
              {row.displayType}
            </span>
            {member && (
              <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full border text-sm font-medium capitalize ${statusBadge(member.status)}`}>
                {member.status}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-sm">
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-slate-500 text-xs mb-1">Hours used</div>
            <div className="font-semibold text-slate-900">{Number(hours?.hours_used_this_month ?? 0).toFixed(1)}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-slate-500 text-xs mb-1">Hours remaining</div>
            <div className="font-semibold text-slate-900">{Number(hours?.hours_remaining_this_month ?? 0).toFixed(1)}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-slate-500 text-xs mb-1">Hours included</div>
            <div className="font-semibold text-slate-900">{membership?.hours_included ?? "—"}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-slate-500 text-xs mb-1">Period start</div>
            <div className="font-semibold text-slate-900">
              {hours?.hours_period_start ? new Date(hours.hours_period_start).toLocaleDateString() : "—"}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 rounded-xl bg-white p-5">
          <h3 className="text-base font-semibold text-slate-900 mb-3">Booking history</h3>
          {loading ? (
            <div className="text-sm text-slate-500 py-6 text-center">Loading…</div>
          ) : bookings.length === 0 ? (
            <div className="text-sm text-slate-500 py-6 text-center">No bookings found.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {bookings.map((b) => (
                <div key={b.id} className="py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 truncate">{b.title || "Untitled booking"}</span>
                    <span className="text-xs text-slate-500 shrink-0">{b.space_id}</span>
                  </div>
                  <div className="text-slate-500 text-xs mt-0.5">
                    {new Date(b.start_time).toLocaleString()} → {new Date(b.end_time).toLocaleString()}
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs">
                    <span className="capitalize text-slate-600">{b.status}</span>
                    <span className="text-slate-300">·</span>
                    <span className="capitalize text-slate-600">{b.payment_status || "pending"}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-900">${Number(b.total_amount ?? 0).toFixed(2)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border border-slate-200 rounded-xl bg-white p-5">
          <h3 className="text-base font-semibold text-slate-900 mb-3">Payment history</h3>
          {loading ? (
            <div className="text-sm text-slate-500 py-6 text-center">Loading…</div>
          ) : billing.length === 0 ? (
            <div className="text-sm text-slate-500 py-6 text-center">No payments found.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {billing.map((p) => (
                <div key={p.id} className="py-3 text-sm flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 capitalize">{p.type}</div>
                    <div className="text-xs text-slate-500">{new Date(p.created_at).toLocaleString()}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-semibold text-slate-900">${Number(p.amount).toFixed(2)}</div>
                    <div className="text-xs capitalize text-slate-500">{p.status}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

