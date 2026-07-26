// Translate Supabase/Postgres RLS denials into a friendly, consistent message
// so users hitting a locked-down module see "Insufficient permissions" instead
// of a raw "new row violates row-level security policy" string.

import { toast } from "sonner";

type AnyErr = unknown;

const RLS_MESSAGE = "Insufficient permissions — your role doesn't allow this action. Ask an admin for Full access.";

export function isRlsError(err: AnyErr): boolean {
  if (!err) return false;
  const anyErr = err as { message?: string; code?: string };
  const code = anyErr.code ?? "";
  const msg = (anyErr.message ?? "").toLowerCase();
  return (
    code === "42501" ||
    code === "PGRST301" ||
    msg.includes("row-level security") ||
    msg.includes("row level security") ||
    msg.includes("permission denied") ||
    msg.includes("insufficient_privilege")
  );
}

export function describeWriteError(err: AnyErr, fallback = "Something went wrong"): string {
  if (isRlsError(err)) return RLS_MESSAGE;
  if (err instanceof Error) return err.message || fallback;
  const m = (err as { message?: string } | null | undefined)?.message;
  return m || fallback;
}

/** Show a toast for a Supabase/thrown write error, mapping RLS → friendly copy. */
export function showWriteError(err: AnyErr, fallback = "Something went wrong"): void {
  toast.error(describeWriteError(err, fallback));
}
