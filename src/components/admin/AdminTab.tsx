import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/lib/tenant-context";

import {
  BarChart3,
  Users,
  DollarSign,
  Calendar,
  TrendingUp,
  ArrowUp,
  ArrowDown,
  ClipboardEdit,
  Building2,
  History,
  Webhook,
  CheckCircle2,
  Lock,
  Tag,
  Clock,
  FileDown,
} from "lucide-react";
import { ManageBookingsTab, SpacesAdminTab, AuditLogTab, BookingApprovalsTab, BlockRulesTab, PricingTab, MemberHoursTab } from "./AdminControls";
import { Link } from "@tanstack/react-router";
import { UserCog } from "lucide-react";
import { EventAccessLogTab } from "./EventAccessLogTab";

import { WebhooksTab } from "./WebhooksTab";
import { AdminEventsTab } from "./AdminEventsTab";
import { MembersTab } from "@/components/members/MembersTab";
import { MemberWisePricing } from "./MemberWisePricing";
import { Shield, Grid3x3, Eye, Palette, CreditCard } from "lucide-react";
import { BrandingTab } from "./BrandingTab";
import { BillingTab } from "./BillingTab";
import { ModuleBlocksTab } from "./ModuleBlocksTab";
import { RolesTab } from "./RolesTab";
import { CustomRolesTab } from "./CustomRolesTab";
import { ShieldAlert, ShieldCheck, KeyRound } from "lucide-react";
import { useModuleEnabled, type ModuleKey } from "@/hooks/use-module-enabled";
import { useCustomPermissions } from "@/hooks/use-custom-permissions";
import type { PermissionModuleKey } from "@/lib/custom-permissions";


type SubTab = "overview" | "members" | "membership" | "revenue" | "bookings" | "manage" | "approvals" | "spaces" | "blocks" | "pricing" | "memberwise" | "hours" | "events" | "event-access" | "audit" | "module-blocks" | "webhooks" | "staff" | "branding" | "billing" | "roles" | "custom-roles";

type MemberRow = { id: string; status: string; created_at: string; membership_type_id: string | null };
type MTypeRow = { id: string; name: string; monthly_fee: number };
type BillingRow = { id: string; amount: number; created_at: string; status: string; type: string; booking_id: string | null };
type BookingRow = { id: string; space_id: string; start_time: string; end_time: string; status: string; total_amount: number; created_at: string };
type SpaceRow = { id: string; name: string; color: string | null };

const fmtUSD = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const SPACE_DOTS: Record<string, string> = {
  "office-a": "bg-blue-500",
  "office-b": "bg-violet-500",
  "studio-a": "bg-orange-500",
  "studio-b": "bg-emerald-500",
};

export function AdminTab() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [tab, setTab] = useState<SubTab>("overview");
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [mtypes, setMtypes] = useState<MTypeRow[]>([]);
  const [billing, setBilling] = useState<BillingRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const [mem, mt, bill, book, sp] = await Promise.all([
        supabase.from("members").select("id,status,created_at,membership_type_id").eq("business_id", tenantId),
        supabase.from("membership_types").select("id,name,monthly_fee").eq("business_id", tenantId),
        supabase.from("billing").select("id,amount,created_at,status,type,booking_id").eq("business_id", tenantId),
        supabase.from("bookings").select("id,space_id,start_time,end_time,status,total_amount,created_at").eq("business_id", tenantId),
        supabase.from("spaces").select("id,name,color").eq("business_id", tenantId).order("display_order"),
      ]);
      if (cancelled) return;
      setMembers((mem.data as MemberRow[]) ?? []);
      setMtypes((mt.data as MTypeRow[]) ?? []);
      setBilling((bill.data as BillingRow[]) ?? []);
      setBookings((book.data as BookingRow[]) ?? []);
      setSpaces((sp.data as SpaceRow[]) ?? []);
      setLoading(false);
    }
    void load();
    return () => { cancelled = true; };
  }, [tenantId, reloadKey]);


  // ---- derived metrics ----
  // Timezone-safe month bucketing: derive a YYYY-MM key in a single, fixed
  // timezone (the browser's local zone) for every date we compare. Using
  // Intl.DateTimeFormat avoids the off-by-one shifts that happen when a UTC
  // ISO string is compared against a local-constructed Date boundary near
  // midnight.
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const monthKeyFmt = useMemo(
    () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit" }),
    [TZ]
  );
  const monthKey = (d: Date | string) => {
    const date = typeof d === "string" ? new Date(d) : d;
    // en-CA returns "YYYY-MM"
    return monthKeyFmt.format(date);
  };
  const shiftMonthKey = (base: Date, delta: number) => {
    const d = new Date(base.getFullYear(), base.getMonth() + delta, 1);
    return monthKey(d);
  };

  const now = new Date();
  const thisMonthKey = monthKey(now);
  const lastMonthKey = shiftMonthKey(now, -1);

  const totalMembers = members.length;
  const newThisMonth = members.filter((m) => monthKey(m.created_at) === thisMonthKey).length;
  const newLastMonth = members.filter((m) => monthKey(m.created_at) === lastMonthKey).length;
  const memberGrowth = pctChange(newThisMonth, newLastMonth);

  // Unified revenue: confirmed bookings (by total_amount) + completed billing rows
  // not tied to one of those bookings (memberships, events, etc). Dedup by booking_id.
  const revenueItems = useMemo(() => {
    const items: { amount: number; monthKey: string; type: string }[] = [];
    const bookingIds = new Set<string>();
    for (const b of bookings) {
      if (b.status === "confirmed" && Number(b.total_amount) > 0) {
        items.push({ amount: Number(b.total_amount), monthKey: monthKey(b.created_at), type: "booking" });
        bookingIds.add(b.id);
      }
    }
    for (const b of billing) {
      if (b.status !== "completed") continue;
      if (b.booking_id && bookingIds.has(b.booking_id)) continue;
      items.push({ amount: Number(b.amount || 0), monthKey: monthKey(b.created_at), type: b.type });
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookings, billing, TZ]);

  const monthlyRevenue = revenueItems
    .filter((r) => r.monthKey === thisMonthKey)
    .reduce((s, r) => s + r.amount, 0);
  const lastMonthRevenue = revenueItems
    .filter((r) => r.monthKey === lastMonthKey)
    .reduce((s, r) => s + r.amount, 0);
  const revenueGrowth = pctChange(monthlyRevenue, lastMonthRevenue);

  const bookingsThisMonth = bookings.filter((b) => monthKey(b.start_time) === thisMonthKey).length;
  const bookingsLastMonth = bookings.filter((b) => monthKey(b.start_time) === lastMonthKey).length;
  const bookingGrowth = pctChange(bookingsThisMonth, bookingsLastMonth);

  // Space utilization: hours booked this month / available hours (12h * days * spaces)
  const daysSoFar = now.getDate();
  const availableHours = Math.max(1, daysSoFar * 12 * Math.max(1, spaces.length));
  const bookedHours = bookings
    .filter((b) => monthKey(b.start_time) === thisMonthKey && b.status === "confirmed")
    .reduce((s, b) => s + (new Date(b.end_time).getTime() - new Date(b.start_time).getTime()) / 3600000, 0);
  const utilization = Math.min(100, (bookedHours / availableHours) * 100);

  // Revenue trend (last 6 months) — same TZ-stable bucketing.
  const revenueTrend = useMemo(() => {
    const months: { label: string; total: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = monthKey(d);
      const total = revenueItems
        .filter((r) => r.monthKey === key)
        .reduce((s, r) => s + r.amount, 0);
      months.push({
        label: d.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
        total,
      });
    }
    return months;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revenueItems]);
  const trendMax = Math.max(1, ...revenueTrend.map((m) => m.total));

  // Bookings by space
  const bookingsBySpace = useMemo(() => {
    return spaces.map((s) => ({
      ...s,
      count: bookings.filter((b) => b.space_id === s.id).length,
    }));
  }, [spaces, bookings]);
  const maxSpaceCount = Math.max(1, ...bookingsBySpace.map((s) => s.count));

  return (
    <div className="p-4 sm:p-6 md:p-8">
      <div className="mb-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-foreground">Admin Dashboard</h2>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">Manage your community space and track performance</p>
        </div>
        <a
          href="/admin-user-manual.pdf"
          download="Loft29-Admin-User-Manual.pdf"
          className="inline-flex items-center gap-2 self-start rounded-lg border border-border/60 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-foreground hover:bg-[#fff7ed] hover:border-[#ea580c]/40 hover:text-[#ea580c] transition-colors shrink-0"
          title="Download the full admin panel user manual (PDF)"
        >
          <FileDown className="h-4 w-4" />
          User Manual (PDF)
        </a>
      </div>

      {/* sub tabs — filtered by the licensed modules for this business */}
      <AdminSubTabs tab={tab} setTab={setTab} />


      {loading ? (
        <div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>
      ) : tab === "overview" ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              title="Total Members"
              value={totalMembers.toString()}
              change={memberGrowth}
              changeLabel="this month"
              Icon={Users}
              iconBg="bg-[#ede9fe]"
              iconColor="text-[#7c3aed]"
            />
            <StatCard
              title="Monthly Revenue"
              value={fmtUSD(monthlyRevenue)}
              change={revenueGrowth}
              changeLabel="vs last month"
              Icon={DollarSign}
              iconBg="bg-[#e6f7ee]"
              iconColor="text-[#16a34a]"
            />
            <StatCard
              title="Total Bookings"
              value={bookingsThisMonth.toString()}
              change={bookingGrowth}
              changeLabel="this month"
              Icon={Calendar}
              iconBg="bg-[#fff1e6]"
              iconColor="text-[#ea580c]"
            />
            <StatCard
              title="Space Utilization"
              value={`${utilization.toFixed(0)}%`}
              change={pctChange(utilization, 0)}
              changeLabel="vs last month"
              Icon={TrendingUp}
              iconBg="bg-[#ede9fe]"
              iconColor="text-[#7c3aed]"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-5">
            <div className="border border-border/60 rounded-xl p-5 bg-white">
              <div className="text-base font-semibold mb-4">Revenue Trend</div>
              <div className="space-y-3">
                {revenueTrend.map((m) => (
                  <div key={m.label} className="grid grid-cols-[100px_1fr_60px] items-center gap-3 text-sm">
                    <span className="text-muted-foreground">{m.label}</span>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-[#0d9488] transition-all"
                        style={{ width: `${(m.total / trendMax) * 100}%` }}
                      />
                    </div>
                    <span className="text-right font-medium">{fmtUSD(m.total)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-border/60 rounded-xl p-5 bg-white">
              <div className="text-base font-semibold mb-4">Bookings by Space</div>
              {bookingsBySpace.length === 0 ? (
                <div className="text-sm text-muted-foreground py-8 text-center">No spaces configured</div>
              ) : (
                <div className="space-y-3">
                  {bookingsBySpace.map((s) => (
                    <div key={s.id} className="grid grid-cols-[140px_1fr_50px] items-center gap-3 text-sm">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${SPACE_DOTS[s.id] ?? "bg-gray-400"}`} />
                        <span className="text-muted-foreground truncate">{s.name}</span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full bg-[#7c3aed] transition-all"
                          style={{ width: `${(s.count / maxSpaceCount) * 100}%` }}
                        />
                      </div>
                      <span className="text-right font-medium">{s.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : tab === "membership" ? (
        <div className="space-y-6">
          <MembershipTypesManager tenantId={tenantId} onChanged={() => setReloadKey((k) => k + 1)} />
          <MembershipBreakdown members={members} mtypes={mtypes} />
        </div>
      ) : tab === "revenue" ? (
        <div className="space-y-5">
          <RevenueBreakdown billing={billing} bookings={bookings} />
          <RevenueLedger />
        </div>
      ) : tab === "manage" ? (
        <ManageBookingsTab />
      ) : tab === "approvals" ? (
        <BookingApprovalsTab />
      ) : tab === "members" ? (
        <MembersTab />
      ) : tab === "spaces" ? (
        <SpacesAdminTab />
      ) : tab === "blocks" ? (
        <BlockRulesTab />
      ) : tab === "pricing" ? (
        <PricingTab />
      ) : tab === "memberwise" ? (
        <MemberWisePricing />
      ) : tab === "hours" ? (
        <MemberHoursTab />
      ) : tab === "events" ? (
        <AdminEventsTab />
      ) : tab === "event-access" ? (
        <EventAccessLogTab />

      ) : tab === "audit" ? (
        <AuditLogTab />
      ) : tab === "module-blocks" ? (
        <ModuleBlocksTab />
      ) : tab === "roles" ? (
        <RolesTab />
      ) : tab === "custom-roles" ? (
        <CustomRolesTab />
      ) : tab === "webhooks" ? (
        <WebhooksTab />
      ) : tab === "staff" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Link
            to="/staff-availability"
            className="border rounded-lg p-6 hover:border-primary/60 hover:bg-muted/40 transition-colors"
          >
            <div className="flex items-center gap-2 font-semibold mb-1">
              <UserCog className="h-4 w-4" /> Staff Availability
            </div>
            <p className="text-sm text-muted-foreground">
              Set weekly working hours and manage time-off for each staff member.
            </p>
          </Link>
          <Link
            to="/staff"
            className="border rounded-lg p-6 hover:border-primary/60 hover:bg-muted/40 transition-colors"
          >
            <div className="flex items-center gap-2 font-semibold mb-1">
              <Clock className="h-4 w-4" /> Staff Schedule
            </div>
            <p className="text-sm text-muted-foreground">
              Assign shifts and view upcoming event assignments per staff member.
            </p>
          </Link>
          <Link
            to="/staff-analytics"
            className="border rounded-lg p-6 hover:border-primary/60 hover:bg-muted/40 transition-colors"
          >
            <div className="flex items-center gap-2 font-semibold mb-1">
              <UserCog className="h-4 w-4" /> Staff Analytics
            </div>
            <p className="text-sm text-muted-foreground">
              Per-staff hours worked, shifts covered, and events hosted for a selected date range.
            </p>
          </Link>
        </div>

      ) : tab === "branding" ? (
        <BrandingTab />

      ) : tab === "billing" ? (
        <BillingTab />

      ) : (
        <BookingsBreakdown bookings={bookings} spaces={spaces} />
      )}
    </div>
  );
}

// Renders admin sub-tabs and hides any tab whose backing module is disabled
// for this business. Kept as a subcomponent so it can call module hooks.
function AdminSubTabs({ tab, setTab }: { tab: SubTab; setTab: (t: SubTab) => void }) {
  const bookingsOn = useModuleEnabled("bookings");
  const eventsOn = useModuleEnabled("events");
  const staffOn = useModuleEnabled("staff");
  const membershipsOn = useModuleEnabled("memberships");
  const perms = useCustomPermissions();
  // Custom-role users (non-Owner/Admin) see only what their matrix allows.
  const restricted = !perms.isAdmin && !!perms.role;

  const ALL: {
    id: SubTab;
    label: string;
    Icon: typeof BarChart3;
    module?: ModuleKey;
    perm?: PermissionModuleKey;
    ownerOnly?: boolean;
  }[] = [
    { id: "overview", label: "Overview", Icon: BarChart3, perm: "analytics" },
    { id: "approvals", label: "Approvals", Icon: CheckCircle2, module: "bookings", perm: "bookings" },
    { id: "members", label: "Members & Roles", Icon: Shield, perm: "members" },
    { id: "roles", label: "Role Management", Icon: ShieldCheck, ownerOnly: true },
    { id: "custom-roles", label: "Custom Roles", Icon: KeyRound, ownerOnly: true },
    { id: "manage", label: "Manage Bookings", Icon: ClipboardEdit, module: "bookings", perm: "bookings" },
    { id: "spaces", label: "Spaces", Icon: Building2, module: "bookings", perm: "spaces" },
    { id: "blocks", label: "Block Rules", Icon: Lock, module: "bookings", perm: "bookings" },
    { id: "pricing", label: "Pricing", Icon: Tag, module: "bookings", ownerOnly: true },
    { id: "memberwise", label: "MemberWisePriceing", Icon: Grid3x3, module: "bookings", ownerOnly: true },
    { id: "hours", label: "Member Hours", Icon: Clock, module: "memberships", perm: "memberships" },
    { id: "events", label: "Events", Icon: Calendar, module: "events", perm: "events" },
    { id: "event-access", label: "Event Access Log", Icon: Eye, module: "events", perm: "events" },
    { id: "staff", label: "Staff / Employees", Icon: UserCog, module: "staff", perm: "staff" },
    { id: "branding", label: "Branding", Icon: Palette, ownerOnly: true },
    { id: "billing", label: "Billing & Invoices", Icon: CreditCard, ownerOnly: true },
    { id: "membership", label: "Membership", Icon: Users, module: "memberships", perm: "memberships" },
    { id: "revenue", label: "Revenue", Icon: DollarSign, perm: "analytics" },
    { id: "bookings", label: "Bookings", Icon: Calendar, module: "bookings", perm: "bookings" },
    { id: "audit", label: "Audit Log", Icon: History, ownerOnly: true },
    { id: "module-blocks", label: "Module Blocks", Icon: ShieldAlert, ownerOnly: true },
    { id: "webhooks", label: "Webhooks", Icon: Webhook, ownerOnly: true },
  ];

  const moduleOn: Record<string, boolean> = {
    bookings: bookingsOn, events: eventsOn, staff: staffOn, memberships: membershipsOn,
  };
  const visible = ALL.filter((t) => {
    if (t.module && moduleOn[t.module] === false) return false;
    if (restricted) {
      if (t.ownerOnly) return false;
      if (t.perm && !perms.can(t.perm, "view")) return false;
    }
    return true;
  });

  // If the current tab was hidden by permissions, jump back to the first
  // available one so custom-role users never see a blank pane.
  useEffect(() => {
    if (!visible.some((v) => v.id === tab) && visible.length > 0) {
      setTab(visible[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible.map((v) => v.id).join(",")]);

  return (
    <div className="flex items-center gap-4 sm:gap-6 border-b border-border/60 mb-6 overflow-x-auto whitespace-nowrap -mx-4 px-4 sm:mx-0 sm:px-0 scrollbar-thin">
      {visible.map((t) => {
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 pb-2.5 -mb-px text-sm border-b-2 transition-colors shrink-0 ${
              active ? "border-[#ea580c] text-[#ea580c] font-medium" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <t.Icon className="h-4 w-4" />
            {t.label}
          </button>
        );
      })}
    </div>
  );
}


function pctChange(curr: number, prev: number): number {
  if (prev === 0) return curr > 0 ? 100 : 0;
  return ((curr - prev) / prev) * 100;
}

function StatCard({
  title, value, change, changeLabel, Icon, iconBg, iconColor,
}: {
  title: string;
  value: string;
  change: number;
  changeLabel: string;
  Icon: typeof Users;
  iconBg: string;
  iconColor: string;
}) {
  const up = change >= 0;
  return (
    <div className="border border-border/60 rounded-xl p-5 bg-white">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-sm text-muted-foreground">{title}</div>
          <div className="text-2xl font-bold mt-2">{value}</div>
        </div>
        <div className={`h-10 w-10 rounded-lg ${iconBg} flex items-center justify-center`}>
          <Icon className={`h-5 w-5 ${iconColor}`} />
        </div>
      </div>
      <div className={`flex items-center gap-1 mt-3 text-xs ${up ? "text-[#16a34a]" : "text-[#dc2626]"}`}>
        {up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
        <span>{Math.abs(change).toFixed(1)}% {changeLabel}</span>
      </div>
    </div>
  );
}

function MembershipBreakdown({ members, mtypes }: { members: MemberRow[]; mtypes: MTypeRow[] }) {
  const byStatus = members.reduce<Record<string, number>>((acc, m) => {
    acc[m.status] = (acc[m.status] ?? 0) + 1;
    return acc;
  }, {});

  const byType = mtypes.map((t) => ({
    ...t,
    count: members.filter((m) => m.membership_type_id === t.id).length,
  }));
  const maxCount = Math.max(1, ...byType.map((t) => t.count));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="border border-border/60 rounded-xl p-5 bg-white">
        <div className="text-base font-semibold mb-4">By Status</div>
        <div className="space-y-3">
          {Object.entries(byStatus).map(([status, count]) => (
            <div key={status} className="flex items-center justify-between text-sm">
              <span className="capitalize text-muted-foreground">{status}</span>
              <span className="font-semibold">{count}</span>
            </div>
          ))}
          {Object.keys(byStatus).length === 0 && (
            <div className="text-sm text-muted-foreground">No members yet</div>
          )}
        </div>
      </div>
      <div className="border border-border/60 rounded-xl p-5 bg-white">
        <div className="text-base font-semibold mb-4">By Membership Type</div>
        <div className="space-y-3">
          {byType.map((t) => (
            <div key={t.id} className="grid grid-cols-[160px_1fr_40px] items-center gap-3 text-sm">
              <span className="text-muted-foreground truncate">{t.name}</span>
              <div className="h-2 rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-[#7c3aed]" style={{ width: `${(t.count / maxCount) * 100}%` }} />
              </div>
              <span className="text-right font-medium">{t.count}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type MTypeManageRow = {
  id: string;
  name: string;
  description: string | null;
  monthly_fee: number;
  hours_included: number;
  overage_rate: number;
  is_active: boolean;
};

function MembershipTypesManager({ tenantId, onChanged }: { tenantId: string | null; onChanged: () => void }) {
  const [rows, setRows] = useState<MTypeManageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ name: "", description: "", monthly_fee: 0, hours_included: 0, overage_rate: 0 });

  const load = async () => {
    if (!tenantId) { setRows([]); setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase
      .from("membership_types")
      .select("id,name,description,monthly_fee,hours_included,overage_rate,is_active")
      .eq("business_id", tenantId)
      .order("display_order");
    if (error) {
      const { toast } = await import("sonner");
      showWriteError(error);
    }
    setRows((data as MTypeManageRow[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { void load(); }, [tenantId]);

  const notify = async (kind: "success" | "error", msg: string) => {
    const { toast } = await import("sonner");
    if (kind === "success") toast.success(msg); else toast.error(msg);
  };

  const addRow = async () => {
    if (!tenantId) return;
    const name = draft.name.trim();
    if (!name) { void notify("error", "Name is required"); return; }
    setBusy(true);
    const { error } = await supabase.from("membership_types").insert({
      business_id: tenantId,
      name,
      description: draft.description.trim() || null,
      monthly_fee: Number(draft.monthly_fee) || 0,
      hours_included: Number(draft.hours_included) || 0,
      overage_rate: Number(draft.overage_rate) || 0,
      display_order: rows.length + 1,
      is_active: true,
    } as never);
    setBusy(false);
    if (error) { void notify("error", error.message); return; }
    void notify("success", `Added ${name}`);
    setDraft({ name: "", description: "", monthly_fee: 0, hours_included: 0, overage_rate: 0 });
    await load();
    onChanged();
  };

  const saveRow = async (r: MTypeManageRow) => {
    if (!tenantId) return;
    const name = r.name.trim();
    if (!name) { void notify("error", "Name is required"); return; }
    const { error } = await supabase.from("membership_types").update({
      name,
      description: (r.description ?? "").trim() || null,
      monthly_fee: Number(r.monthly_fee) || 0,
      hours_included: Number(r.hours_included) || 0,
      overage_rate: Number(r.overage_rate) || 0,
      is_active: r.is_active,
    } as never).eq("id", r.id).eq("business_id", tenantId);
    if (error) { void notify("error", error.message); return; }
    void notify("success", `Updated ${name}`);
    onChanged();
  };

  const deleteRow = async (r: MTypeManageRow) => {
    if (!tenantId) return;
    if (!confirm(`Delete membership type "${r.name}"? This cannot be undone.`)) return;
    const { error } = await supabase.from("membership_types").delete().eq("id", r.id).eq("business_id", tenantId);
    if (error) { void notify("error", error.message); return; }
    void notify("success", `Deleted ${r.name}`);
    await load();
    onChanged();
  };

  return (
    <div className="border border-border/60 rounded-xl bg-white">
      <div className="px-5 py-4 border-b border-border/60 font-semibold">Membership types</div>
      {loading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="text-left p-3">Name</th>
                <th className="text-left p-3">Description</th>
                <th className="text-left p-3">Monthly fee ($)</th>
                <th className="text-left p-3">Hours</th>
                <th className="text-left p-3">Overage ($/hr)</th>
                <th className="text-left p-3">Active</th>
                <th className="text-right p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="border-t border-border/60">
                  <td className="p-3"><input type="text" className="border rounded px-2 py-1 w-40 font-medium" value={r.name} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></td>
                  <td className="p-3"><input type="text" className="border rounded px-2 py-1 w-56" placeholder="Optional" value={r.description ?? ""} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-28" value={r.monthly_fee} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, monthly_fee: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-24" value={r.hours_included} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, hours_included: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-24" value={r.overage_rate} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, overage_rate: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="checkbox" checked={r.is_active} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, is_active: e.target.checked } : x))} /></td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <button className="px-3 py-1 rounded bg-[#ea580c] text-white text-xs mr-2" onClick={() => saveRow(r)}>Save</button>
                    <button className="px-3 py-1 rounded border border-red-300 text-red-600 text-xs hover:bg-red-50" onClick={() => deleteRow(r)}>Delete</button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-sm text-muted-foreground">No membership types yet — add one below.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="px-5 py-4 border-t border-border/60 bg-muted/20">
        <div className="font-semibold text-sm mb-3">Add new membership type</div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
          <label className="text-xs">
            <div className="text-muted-foreground mb-1">Name *</div>
            <input type="text" className="border rounded px-2 py-1 w-full" placeholder="e.g. Standard" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="text-xs">
            <div className="text-muted-foreground mb-1">Monthly fee ($)</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={draft.monthly_fee} onChange={(e) => setDraft({ ...draft, monthly_fee: Number(e.target.value) })} />
          </label>
          <label className="text-xs">
            <div className="text-muted-foreground mb-1">Hours included</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={draft.hours_included} onChange={(e) => setDraft({ ...draft, hours_included: Number(e.target.value) })} />
          </label>
          <label className="text-xs">
            <div className="text-muted-foreground mb-1">Overage rate ($/hr)</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={draft.overage_rate} onChange={(e) => setDraft({ ...draft, overage_rate: Number(e.target.value) })} />
          </label>
          <button className="px-3 py-2 rounded bg-[#ea580c] text-white text-xs disabled:opacity-50" disabled={busy || !tenantId || !draft.name.trim()} onClick={addRow}>
            {busy ? "Adding…" : "Add membership"}
          </button>
        </div>
        <label className="text-xs block mt-2">
          <div className="text-muted-foreground mb-1">Description (optional)</div>
          <input type="text" className="border rounded px-2 py-1 w-full" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </label>
      </div>
    </div>
  );
}

function RevenueBreakdown({ billing, bookings }: { billing: BillingRow[]; bookings: BookingRow[] }) {
  const byType: Record<string, number> = {};
  const bookingIds = new Set<string>();
  for (const b of bookings) {
    if (b.status === "confirmed" && Number(b.total_amount) > 0) {
      byType.booking = (byType.booking ?? 0) + Number(b.total_amount);
      bookingIds.add(b.id);
    }
  }
  for (const b of billing) {
    if (b.status !== "completed") continue;
    if (b.booking_id && bookingIds.has(b.booking_id)) continue;
    byType[b.type] = (byType[b.type] ?? 0) + Number(b.amount || 0);
  }
  const total = Object.values(byType).reduce((s, v) => s + v, 0);
  const max = Math.max(1, ...Object.values(byType));

  return (
    <div className="border border-border/60 rounded-xl p-5 bg-white">
      <div className="flex items-center justify-between mb-4">
        <div className="text-base font-semibold">Revenue by Type</div>
        <div className="text-sm text-muted-foreground">Total: <span className="font-semibold text-foreground">{fmtUSD(total)}</span></div>
      </div>
      {Object.keys(byType).length === 0 ? (
        <div className="text-sm text-muted-foreground py-8 text-center">No revenue yet</div>
      ) : (
        <div className="space-y-3">
          {Object.entries(byType).map(([type, amount]) => (
            <div key={type} className="grid grid-cols-[160px_1fr_80px] items-center gap-3 text-sm">
              <span className="capitalize text-muted-foreground">{type}</span>
              <div className="h-2 rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-[#16a34a]" style={{ width: `${(amount / max) * 100}%` }} />
              </div>
              <span className="text-right font-medium">{fmtUSD(amount)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BookingsBreakdown({ bookings, spaces }: { bookings: BookingRow[]; spaces: SpaceRow[] }) {
  const byStatus = bookings.reduce<Record<string, number>>((acc, b) => {
    acc[b.status] = (acc[b.status] ?? 0) + 1;
    return acc;
  }, {});
  const bySpace = spaces.map((s) => ({
    ...s,
    count: bookings.filter((b) => b.space_id === s.id).length,
  }));
  const max = Math.max(1, ...bySpace.map((s) => s.count));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="border border-border/60 rounded-xl p-5 bg-white">
        <div className="text-base font-semibold mb-4">By Status</div>
        <div className="space-y-3">
          {Object.entries(byStatus).map(([status, count]) => (
            <div key={status} className="flex items-center justify-between text-sm">
              <span className="capitalize text-muted-foreground">{status}</span>
              <span className="font-semibold">{count}</span>
            </div>
          ))}
          {Object.keys(byStatus).length === 0 && (
            <div className="text-sm text-muted-foreground">No bookings yet</div>
          )}
        </div>
      </div>
      <div className="border border-border/60 rounded-xl p-5 bg-white">
        <div className="text-base font-semibold mb-4">By Space</div>
        <div className="space-y-3">
          {bySpace.map((s) => (
            <div key={s.id} className="grid grid-cols-[140px_1fr_40px] items-center gap-3 text-sm">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${SPACE_DOTS[s.id] ?? "bg-gray-400"}`} />
                <span className="text-muted-foreground truncate">{s.name}</span>
              </div>
              <div className="h-2 rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-[#ea580c]" style={{ width: `${(s.count / max) * 100}%` }} />
              </div>
              <span className="text-right font-medium">{s.count}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Revenue Ledger (audit-style per-transaction table) ----------

type LedgerRow = {
  id: string;
  date: string;
  customer: string;
  customerEmail: string;
  type: "booking" | "membership" | "event" | "ticket" | "overage" | "refund" | "other";
  detail: string; // space name or plan name or event title
  amount: number;
  fee: number;
  net: number;
  status: string;
  paymentId: string;
  related: string;
};

const fmtUSDc = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Stripe standard pricing for US online card payments. Used as a best-effort
// estimate when Stripe didn't report an exact fee. Cash/admin records (no
// stripe_session_id) are treated as fee = 0.
function estimateStripeFee(amount: number, hasStripe: boolean): number {
  if (!hasStripe || amount <= 0) return 0;
  return Math.round((amount * 0.029 + 0.3) * 100) / 100;
}

function RevenueLedger() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [spaceFilter, setSpaceFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [billRes, bookRes, profRes, spaceRes, mtRes, evRes, ticketRes] = await Promise.all([
          supabase
            .from("billing")
            .select("id,user_id,amount,type,status,description,event_id,booking_id,created_at,stripe_session_id")
            .eq("business_id", tenantId)
            .order("created_at", { ascending: false }),
          supabase.from("bookings").select("id,space_id,user_id,title,total_amount,start_time").eq("business_id", tenantId),
          supabase.from("profiles").select("id,first_name,last_name,email").eq("business_id", tenantId),
          supabase.from("spaces").select("id,name").eq("business_id", tenantId),
          supabase.from("membership_types").select("id,name").eq("business_id", tenantId),
          supabase.from("events").select("id,title").eq("business_id", tenantId),
          supabase
            .from("event_tickets")
            .select("id,event_id,user_id,amount_paid,status,stripe_session_id,stripe_payment_intent_id,purchased_at,quantity")
            .eq("business_id", tenantId)
            .order("purchased_at", { ascending: false }),
        ]);

        if (cancelled) return;

        const profById = new Map<string, { name: string; email: string }>();
        for (const p of (profRes.data as Array<{ id: string; first_name: string | null; last_name: string | null; email: string | null }>) ?? []) {
          const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || (p.email ?? "Unknown");
          profById.set(p.id, { name, email: p.email ?? "" });
        }
        const spaceById = new Map<string, string>(
          ((spaceRes.data as Array<{ id: string; name: string }>) ?? []).map((s) => [s.id, s.name])
        );
        const mtById = new Map<string, string>(
          ((mtRes.data as Array<{ id: string; name: string }>) ?? []).map((m) => [m.id, m.name])
        );
        const evById = new Map<string, string>(
          ((evRes.data as Array<{ id: string; title: string }>) ?? []).map((e) => [e.id, e.title])
        );
        const bookById = new Map<string, { space_id: string; title: string | null; user_id: string }>();
        for (const b of (bookRes.data as Array<{ id: string; space_id: string; user_id: string; title: string | null }>) ?? []) {
          bookById.set(b.id, { space_id: b.space_id, title: b.title, user_id: b.user_id });
        }

        const out: LedgerRow[] = [];

        for (const b of (billRes.data as Array<{
          id: string; user_id: string; amount: number; type: string; status: string;
          description: string; event_id: string | null; booking_id: string | null;
          created_at: string; stripe_session_id: string | null;
        }>) ?? []) {
          const prof = profById.get(b.user_id);
          const amount = Number(b.amount || 0);
          const signed = b.type === "refund" ? -Math.abs(amount) : amount;
          const fee = b.status === "completed" ? estimateStripeFee(Math.abs(signed), Boolean(b.stripe_session_id)) : 0;
          let detail = "—";
          let related = "—";
          if (b.booking_id) {
            const bk = bookById.get(b.booking_id);
            detail = bk ? spaceById.get(bk.space_id) ?? "Space" : "Booking";
            related = bk?.title || `Booking ${b.booking_id.slice(0, 8)}`;
          } else if (b.event_id) {
            detail = evById.get(b.event_id) ?? "Event";
            related = detail;
          } else if (b.type === "membership") {
            // description often "Membership: Plan Name" — try to parse, else show description
            const m = /membership[: ]+(.*)/i.exec(b.description ?? "");
            detail = m?.[1]?.trim() || b.description || "Membership";
            related = detail;
          } else {
            detail = b.description || b.type;
            related = b.description || "—";
          }
          out.push({
            id: `bill_${b.id}`,
            date: b.created_at,
            customer: prof?.name ?? "Unknown",
            customerEmail: prof?.email ?? "",
            type: (b.type as LedgerRow["type"]) ?? "other",
            detail,
            amount: signed,
            fee,
            net: signed - fee,
            status: b.status ?? "pending",
            paymentId: b.stripe_session_id ?? b.id.slice(0, 12),
            related,
          });
        }

        // Event tickets — independent revenue stream (paid tickets only)
        for (const t of (ticketRes.data as Array<{
          id: string; event_id: string; user_id: string; amount_paid: number;
          status: string; stripe_session_id: string | null; stripe_payment_intent_id: string | null;
          purchased_at: string; quantity: number;
        }>) ?? []) {
          const amt = Number(t.amount_paid || 0);
          if (amt <= 0 && t.status !== "refunded") continue; // skip free tickets
          const prof = profById.get(t.user_id);
          const title = evById.get(t.event_id) ?? "Event";
          const fee = t.status === "confirmed" ? estimateStripeFee(amt, Boolean(t.stripe_session_id || t.stripe_payment_intent_id)) : 0;
          const signed = t.status === "refunded" ? -Math.abs(amt) : amt;
          out.push({
            id: `tkt_${t.id}`,
            date: t.purchased_at,
            customer: prof?.name ?? "Unknown",
            customerEmail: prof?.email ?? "",
            type: "ticket",
            detail: `${title}${t.quantity > 1 ? ` × ${t.quantity}` : ""}`,
            amount: signed,
            fee,
            net: signed - fee,
            status: t.status,
            paymentId: t.stripe_payment_intent_id ?? t.stripe_session_id ?? t.id.slice(0, 12),
            related: title,
          });
        }

        out.sort((a, b) => (a.date < b.date ? 1 : -1));
        setRows(out);
      } catch (e) {
        console.error("[revenue_ledger_load_fail]", e);
        setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tenantId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const fromTs = from ? new Date(from).getTime() : null;
    const toTs = to ? new Date(to).getTime() + 86_400_000 : null;
    return rows.filter((r) => {
      if (typeFilter !== "all" && r.type !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (spaceFilter !== "all" && r.detail !== spaceFilter) return false;
      const ts = new Date(r.date).getTime();
      if (fromTs && ts < fromTs) return false;
      if (toTs && ts >= toTs) return false;
      if (q) {
        const hay = `${r.customer} ${r.customerEmail} ${r.detail} ${r.related} ${r.paymentId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, typeFilter, statusFilter, spaceFilter, query, from, to]);

  const totals = useMemo(() => {
    const gross = filtered.reduce((s, r) => s + r.amount, 0);
    const fee = filtered.reduce((s, r) => s + r.fee, 0);
    const net = filtered.reduce((s, r) => s + r.net, 0);
    return { gross, fee, net };
  }, [filtered]);

  function exportCSV() {
    const headers = ["Date", "Customer", "Email", "Type", "Space/Plan/Event", "Amount", "Stripe Fee", "Net", "Status", "Payment ID", "Related"];
    const lines = [headers.join(",")];
    for (const r of filtered) {
      const cells = [
        new Date(r.date).toISOString(),
        r.customer, r.customerEmail, r.type, r.detail,
        r.amount.toFixed(2), r.fee.toFixed(2), r.net.toFixed(2),
        r.status, r.paymentId, r.related,
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
      lines.push(cells.join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `revenue-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const typeBadge: Record<string, string> = {
    booking: "bg-[#fff1e6] text-[#ea580c]",
    membership: "bg-[#ede9fe] text-[#7c3aed]",
    event: "bg-[#e0f2fe] text-[#0369a1]",
    ticket: "bg-[#dcfce7] text-[#15803d]",
    overage: "bg-[#fef3c7] text-[#a16207]",
    refund: "bg-[#fee2e2] text-[#b91c1c]",
    other: "bg-muted text-muted-foreground",
  };
  const statusBadge: Record<string, string> = {
    completed: "bg-[#dcfce7] text-[#15803d]",
    confirmed: "bg-[#dcfce7] text-[#15803d]",
    pending: "bg-[#fef3c7] text-[#a16207]",
    failed: "bg-[#fee2e2] text-[#b91c1c]",
    refunded: "bg-[#fee2e2] text-[#b91c1c]",
  };

  return (
    <div className="border border-border/60 rounded-xl bg-white">
      <div className="p-5 border-b border-border/60 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-base font-semibold">Revenue Ledger</div>
          <div className="text-xs text-muted-foreground mt-0.5">Trace every dollar back to its customer, payment, and source.</div>
        </div>
        <button
          onClick={exportCSV}
          className="inline-flex items-center gap-2 self-start rounded-lg border border-border/60 bg-white px-3 py-2 text-xs font-medium hover:bg-muted transition-colors"
        >
          <FileDown className="h-4 w-4" /> Export CSV
        </button>
      </div>

      <div className="p-5 border-b border-border/60 flex flex-wrap items-end gap-3 text-xs">
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">Search</label>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Customer, payment id…"
            className="h-9 w-56 rounded-md border border-border/60 px-3 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">Type</label>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-9 rounded-md border border-border/60 px-2 text-sm">
            {["all", "booking", "membership", "event", "ticket", "overage", "refund", "other"].map((t) => (
              <option key={t} value={t}>{t === "all" ? "All types" : t}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">Status</label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 rounded-md border border-border/60 px-2 text-sm">
            {["all", "completed", "confirmed", "pending", "failed", "refunded"].map((t) => (
              <option key={t} value={t}>{t === "all" ? "All statuses" : t}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">Space / Plan</label>
          <select value={spaceFilter} onChange={(e) => setSpaceFilter(e.target.value)} className="h-9 w-48 rounded-md border border-border/60 px-2 text-sm">
            <option value="all">All spaces / plans</option>
            {Array.from(new Set(rows.map((r) => r.detail).filter(Boolean))).sort().map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 rounded-md border border-border/60 px-2 text-sm" />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-muted-foreground">To</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 rounded-md border border-border/60 px-2 text-sm" />
        </div>
        <div className="ml-auto flex gap-4 text-xs">
          <div><span className="text-muted-foreground">Gross:</span> <span className="font-semibold">{fmtUSDc(totals.gross)}</span></div>
          <div><span className="text-muted-foreground">Fees:</span> <span className="font-semibold">{fmtUSDc(totals.fee)}</span></div>
          <div><span className="text-muted-foreground">Net:</span> <span className="font-semibold text-[#15803d]">{fmtUSDc(totals.net)}</span></div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Date</th>
              <th className="text-left px-4 py-3 font-medium">Customer</th>
              <th className="text-left px-4 py-3 font-medium">Type</th>
              <th className="text-left px-4 py-3 font-medium">Space / Plan / Event</th>
              <th className="text-right px-4 py-3 font-medium">Amount</th>
              <th className="text-right px-4 py-3 font-medium">Stripe Fee</th>
              <th className="text-right px-4 py-3 font-medium">Net</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
              <th className="text-left px-4 py-3 font-medium">Payment ID</th>
              <th className="text-left px-4 py-3 font-medium">Related</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">Loading ledger…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">No revenue records match these filters.</td></tr>
            ) : filtered.map((r) => (
              <tr key={r.id} className="border-t border-border/40 hover:bg-muted/20">
                <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                  {new Date(r.date).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-foreground">{r.customer}</div>
                  {r.customerEmail && <div className="text-xs text-muted-foreground">{r.customerEmail}</div>}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ${typeBadge[r.type] ?? typeBadge.other}`}>{r.type}</span>
                </td>
                <td className="px-4 py-3">{r.detail}</td>
                <td className={`px-4 py-3 text-right font-medium tabular-nums ${r.amount < 0 ? "text-[#b91c1c]" : ""}`}>{fmtUSDc(r.amount)}</td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{fmtUSDc(r.fee)}</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#15803d]">{fmtUSDc(r.net)}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ${statusBadge[r.status] ?? "bg-muted text-muted-foreground"}`}>{r.status}</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{r.paymentId.length > 20 ? `${r.paymentId.slice(0, 20)}…` : r.paymentId}</td>
                <td className="px-4 py-3 text-muted-foreground">{r.related}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

