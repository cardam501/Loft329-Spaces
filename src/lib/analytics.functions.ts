// Server-side analytics handlers. All reads assert the "analytics" module
// is enabled for the caller's business, so bypassing the client-side
// <ModuleGuard /> still yields a 403 (ModuleDisabledError) — and the
// block is written to admin_audit_log.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertModuleEnabled } from "@/lib/module-access";

const optionalBiz = z.object({ business_id: z.string().uuid().optional().nullable() });

export const getAnalyticsDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => optionalBiz.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const businessId = await assertModuleEnabled(
      context.supabase,
      context.userId,
      "analytics",
      data.business_id ?? null,
      { path: "analytics.dashboard" },
    );
    const sb = context.supabase;
    const [g, f, u, t, r, s] = await Promise.all([
      sb.from("analytics_user_growth").select("*"),
      sb.from("analytics_membership_flow").select("*").eq("business_id", businessId),
      sb.from("analytics_space_utilization").select("*"),
      sb.from("analytics_ticket_velocity").select("*"),
      sb.from("analytics_revenue_streams").select("*").eq("business_id", businessId),
      sb.from("analytics_staff_performance").select("*"),
    ]);
    return {
      business_id: businessId,
      growth: g.data ?? [],
      flow: f.data ?? [],
      util: u.data ?? [],
      tickets: t.data ?? [],
      revenue: r.data ?? [],
      staff: s.data ?? [],
    };
  });

export const getStaffAnalyticsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({
      business_id: z.string().uuid().optional().nullable(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
    }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const businessId = await assertModuleEnabled(
      context.supabase,
      context.userId,
      "analytics",
      data.business_id ?? null,
      { path: "analytics.staff" },
    );
    const sb = context.supabase;
    let shiftsQ = sb.from("staff_shifts").select("*").eq("business_id", businessId);
    let assignsQ = sb.from("staff_event_assignments").select("*").eq("business_id", businessId);
    if (data.from) {
      shiftsQ = shiftsQ.gte("start_at", data.from);
      assignsQ = assignsQ.gte("created_at", data.from);
    }
    if (data.to) {
      shiftsQ = shiftsQ.lte("start_at", data.to);
      assignsQ = assignsQ.lte("created_at", data.to);
    }
    const [shifts, assigns, members] = await Promise.all([
      shiftsQ,
      assignsQ,
      sb.from("staff_members").select("*").eq("business_id", businessId),
    ]);
    return {
      business_id: businessId,
      shifts: shifts.data ?? [],
      assignments: assigns.data ?? [],
      members: members.data ?? [],
    };
  });
