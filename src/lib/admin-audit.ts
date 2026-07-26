import { logAdminAuditServer } from "@/utils/admin-audit.functions";

type AuditPayload = {
  action: string;
  target_table?: string | null;
  target_id?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Safe client-side wrapper around the server-side audit log writer.
 * Never throws — failures are logged with the [audit_log_fail] tag so
 * they surface in Vercel logs without breaking the parent operation
 * (booking save, approval, upgrade, etc.).
 */
export async function logAdminAuditSafe(payload: AuditPayload): Promise<void> {
  try {
    await logAdminAuditServer({ data: payload });
  } catch (error) {
    console.error("[audit_log_fail]", error, payload);
  }
}
