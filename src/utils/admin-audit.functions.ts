import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type AuditInput = {
  action: string;
  target_table?: string | null;
  target_id?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Server-side audit log writer. Uses the service-role admin client to
 * bypass RLS/grants so audit rows are guaranteed to land regardless of
 * the caller's environment, as long as the caller is an authenticated
 * admin. Wrapped at call sites in try/catch so log failures never block
 * the parent operation.
 */
export const logAdminAuditServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: AuditInput) => {
    if (!input || typeof input.action !== "string" || !input.action.trim()) {
      throw new Error("logAdminAuditServer: 'action' is required");
    }
    return {
      action: input.action,
      target_table: input.target_table ?? null,
      target_id: input.target_id ?? null,
      reason: input.reason ?? null,
      metadata: input.metadata ?? {},
    };
  })
  .handler(async ({ data, context }) => {
    const { userId } = context as { userId: string };

    // Use the service-role admin client for BOTH the role check and the
    // insert so we don't depend on RLS / GRANTs that may differ across
    // environments (Lovable preview vs Vercel production).
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    try {
      // Verify caller is an admin via the SECURITY DEFINER has_role RPC.
      // This bypasses RLS on app_roles and works regardless of grants.
      const { data: isAdmin, error: roleErr } = await supabaseAdmin.rpc(
        "has_role",
        { _user_id: userId, _role: "admin" }
      );
      if (roleErr) {
        console.error("[audit_log_fail] has_role error", roleErr, { userId });
        throw new Error(roleErr.message);
      }
      if (!isAdmin) {
        console.error("[audit_log_fail] caller is not admin", { userId });
        throw new Error("Admin access required");
      }

      const { error } = await supabaseAdmin.from("admin_audit_log").insert({
        admin_id: userId,
        action: data.action,
        target_table: data.target_table,
        target_id: data.target_id,
        reason: data.reason,
        metadata: data.metadata,
      } as never);

      if (error) {
        console.error("[audit_log_fail] insert error", error, {
          userId,
          action: data.action,
        });
        throw new Error(error.message);
      }

      return { ok: true };
    } catch (err) {
      console.error("[audit_log_fail] handler exception", err, {
        userId,
        action: data.action,
      });
      throw err;
    }
  });

