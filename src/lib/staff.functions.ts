// Staff scheduling server functions (Phase 5 Part 5).
// Admins manage staff_members, staff_shifts, and staff_event_assignments.
// Staff users may read their own roster.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertModuleEnabled } from "@/lib/module-access";

const idSchema = z.object({ id: z.string().uuid() });
const tenantSchema = z.object({ business_id: z.string().uuid() });

// ---------- READ ----------

export const listStaffMembers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => tenantSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await assertModuleEnabled(supabase, context.userId, "staff", data.business_id);
    const { data: rows, error } = await supabase
      .from("staff_members")
      .select("id, user_id, business_id, role, active, notes, created_at, updated_at")
      .eq("business_id", data.business_id)
      .eq("active", true)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return rows ?? [];
  });

export const listStaffShifts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => tenantSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await assertModuleEnabled(supabase, context.userId, "staff", data.business_id);
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const { data: rows, error } = await supabase
      .from("staff_shifts")
      .select("id, business_id, user_id, space_id, start_time, end_time, role, status, notes")
      .eq("business_id", data.business_id)
      .gte("end_time", since)
      .order("start_time");
    if (error) throw error;
    return rows ?? [];
  });


export const listStaffEventAssignments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase } = context;
    await assertModuleEnabled(supabase, context.userId, "staff");
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const { data, error } = await supabase
      .from("staff_event_assignments")
      .select(
        "id, event_id, user_id, role, events!inner(title, event_status, start_time, end_time, space_id)",
      )
      .gte("events.end_time", since)
      .order("event_id");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      id: row.id,
      event_id: row.event_id,
      user_id: row.user_id,
      role: row.role,
      event_title: row.events?.title ?? "Event",
      event_status: row.events?.event_status ?? "published",
      start_time: row.events?.start_time,
      end_time: row.events?.end_time,
      space_id: row.events?.space_id ?? null,
    }));
  });

// ---------- WRITE (admin) ----------

const grantSchema = z.object({
  business_id: z.string().uuid(),
  user_id: z.string().uuid(),
  role: z.string().default("staff"),
  notes: z.string().optional().nullable(),
});

export const grantStaffMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => grantSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "staff", data.business_id);
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { error } = await context.supabase
      .from("staff_members")
      .upsert(
        { business_id: data.business_id, user_id: data.user_id, role: data.role, notes: data.notes, active: true },
        { onConflict: "business_id,user_id" },
      );
    if (error) throw error;
    return { ok: true };
  });

export const revokeStaffMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "staff");
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { error } = await context.supabase
      .from("staff_members").update({ active: false }).eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

const shiftSchema = z.object({
  business_id: z.string().uuid(),
  user_id: z.string().uuid(),
  space_id: z.string().nullable().optional(),
  start_time: z.string(),
  end_time: z.string(),
  role: z.string().default("staff"),
  notes: z.string().optional().nullable(),
}).refine((d) => new Date(d.end_time) > new Date(d.start_time), {
  message: "Shift end must be after start",
});

export const createStaffShift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => shiftSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "staff", data.business_id);
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    // Cross-check against existing busy windows for the staffer.
    const { data: busy, error: busyErr } = await context.supabase.rpc("staff_is_busy", {
      _user_id: data.user_id,
      _start: data.start_time,
      _end: data.end_time,
    });
    if (busyErr) throw busyErr;
    if (busy === true) {
      throw new Error("Staff member is already busy in that window");
    }

    const { data: row, error } = await context.supabase
      .from("staff_shifts").insert(data).select().single();
    if (error) throw error;
    return row;
  });

export const cancelStaffShift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "staff");
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { error } = await context.supabase
      .from("staff_shifts").update({ status: "cancelled" }).eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

const assignSchema = z.object({
  business_id: z.string().uuid(),
  event_id: z.string().uuid(),
  user_id: z.string().uuid(),
  role: z.enum(["host", "support", "cleanup"]).default("support"),
});

export const assignStaffToEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => assignSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "staff", data.business_id);
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    // Pull event window then check busy.
    const { data: evt, error: evtErr } = await context.supabase
      .from("events").select("start_time, end_time").eq("id", data.event_id).single();
    if (evtErr) throw evtErr;
    const { data: busy, error: busyErr } = await context.supabase.rpc("staff_is_busy", {
      _user_id: data.user_id,
      _start: evt.start_time,
      _end: evt.end_time,
      _exclude_event: data.event_id,
    });
    if (busyErr) throw busyErr;
    if (busy === true) {
      throw new Error("Staff member is busy during this event window");
    }

    const { error } = await context.supabase
      .from("staff_event_assignments")
      .upsert(data, { onConflict: "event_id,user_id,role" });
    if (error) throw error;
    return { ok: true };
  });

// ---------- PRICING ----------

export const getEffectiveEventPrice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ event_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: price, error } = await context.supabase.rpc("effective_event_price", {
      _event_id: data.event_id,
      _user_id: context.userId,
    });
    if (error) {
      // members_only event viewed by non-member surfaces as an exception.
      return { restricted: true, price: null, reason: error.message };
    }
    return { restricted: false, price: Number(price) };
  });
