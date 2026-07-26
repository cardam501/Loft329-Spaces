// Server-side custom permission enforcement.
// Companion to src/lib/module-access.ts — call assertCustomPermission()
// from any server function that a non-admin custom role might reach.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  PERMISSION_LEVELS,
  type PermissionLevel,
  type PermissionModuleKey,
  type PermissionMap,
} from "@/lib/custom-permissions";

export class PermissionDeniedError extends Error {
  code = "permission_denied" as const;
  status = 403;
  constructor(public module: PermissionModuleKey, public required: PermissionLevel) {
    super(`Missing "${required}" permission for module "${module}".`);
  }
}

export async function assertCustomPermission(
  supabase: SupabaseClient<Database>,
  userId: string,
  businessId: string,
  moduleKey: PermissionModuleKey,
  minLevel: Exclude<PermissionLevel, "none"> = "view",
): Promise<void> {
  const { data, error } = await supabase.rpc("has_custom_permission", {
    _user_id: userId,
    _business_id: businessId,
    _module: moduleKey,
    _min_level: minLevel,
  });
  if (error) throw error;
  if (data !== true) throw new PermissionDeniedError(moduleKey, minLevel);
}

// ---------- Client-facing server fns ----------

const MODULE_KEYS = [
  "bookings","events","staff","messaging","live_chat","notifications",
  "analytics","members","applications","spaces","memberships",
] as const satisfies readonly PermissionModuleKey[];

const permissionsSchema = z.record(
  z.enum(MODULE_KEYS),
  z.enum(PERMISSION_LEVELS),
);

const createSchema = z.object({
  business_id: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).optional().nullable(),
  permissions: permissionsSchema.default({}),
});

const updateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).optional().nullable(),
  permissions: permissionsSchema.default({}),
});

const assignSchema = z.object({
  business_id: z.string().uuid(),
  user_id: z.string().uuid(),
  custom_role_id: z.string().uuid().nullable(),
});

async function assertBusinessAdmin(
  supabase: SupabaseClient<Database>,
  userId: string,
  businessId: string,
): Promise<void> {
  const { data: isPlatform } = await supabase.rpc("is_platform_admin");
  if (isPlatform) return;
  const { data: isAdmin } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (isAdmin === true) {
    // Also ensure they belong to this business.
    const { data: prof } = await supabase.from("profiles").select("business_id").eq("id", userId).maybeSingle();
    if (prof?.business_id === businessId) return;
  }
  throw new Error("Forbidden: only business admins can manage custom roles");
}

export const createCustomRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => createSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertBusinessAdmin(context.supabase, context.userId, data.business_id);
    const { data: row, error } = await context.supabase
      .from("custom_roles")
      .insert({
        business_id: data.business_id,
        name: data.name,
        description: data.description ?? null,
        permissions: data.permissions as PermissionMap,
        created_by: context.userId,
      } as never)
      .select("id")
      .single();
    if (error) throw error;
    return { id: (row as { id: string }).id };
  });

export const updateCustomRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => updateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { data: existing, error: e0 } = await context.supabase
      .from("custom_roles").select("business_id").eq("id", data.id).maybeSingle();
    if (e0) throw e0;
    if (!existing) throw new Error("Role not found");
    await assertBusinessAdmin(context.supabase, context.userId, existing.business_id as string);
    const { error } = await context.supabase
      .from("custom_roles")
      .update({
        name: data.name,
        description: data.description ?? null,
        permissions: data.permissions as PermissionMap,
      } as never)
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true as const };
  });

export const deleteCustomRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: existing } = await context.supabase
      .from("custom_roles").select("business_id").eq("id", data.id).maybeSingle();
    if (!existing) return { ok: true as const };
    await assertBusinessAdmin(context.supabase, context.userId, existing.business_id as string);
    const { error } = await context.supabase.from("custom_roles").delete().eq("id", data.id);
    if (error) throw error;
    return { ok: true as const };
  });

export const assignCustomRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => assignSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertBusinessAdmin(context.supabase, context.userId, data.business_id);

    if (data.custom_role_id === null) {
      const { error } = await context.supabase
        .from("user_custom_roles")
        .delete()
        .eq("user_id", data.user_id)
        .eq("business_id", data.business_id);
      if (error) throw error;
      return { ok: true as const };
    }

    const { error } = await context.supabase
      .from("user_custom_roles")
      .upsert(
        {
          user_id: data.user_id,
          business_id: data.business_id,
          custom_role_id: data.custom_role_id,
          assigned_by: context.userId,
        } as never,
        { onConflict: "user_id,business_id" },
      );
    if (error) throw error;
    return { ok: true as const };
  });

export const getMyPermissions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ business_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{
    isAdmin: boolean;
    role: { id: string; name: string } | null;
    permissions: PermissionMap;
  }> => {
    const { data: isPlatform } = await context.supabase.rpc("is_platform_admin");
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (isPlatform === true || isAdmin === true) {
      return { isAdmin: true, role: null, permissions: {} };
    }
    const { data: assignment } = await context.supabase
      .from("user_custom_roles")
      .select("custom_role_id, custom_roles!inner(id,name,permissions)")
      .eq("user_id", context.userId)
      .eq("business_id", data.business_id)
      .maybeSingle();
    if (!assignment) return { isAdmin: false, role: null, permissions: {} };
    const role = (assignment as unknown as {
      custom_roles: { id: string; name: string; permissions: PermissionMap };
    }).custom_roles;
    return {
      isAdmin: false,
      role: { id: role.id, name: role.name },
      permissions: role.permissions ?? {},
    };
  });
