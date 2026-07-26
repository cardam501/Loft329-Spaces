import { useEffect, useState, type ReactNode } from "react";
import { useTenant } from "@/lib/tenant-context";
import { supabase } from "@/integrations/supabase/client";
import { BusinessLockedScreen } from "./BusinessLockedScreen";

/**
 * Wrap admin-area children so a 'suspended' or 'payment_required' business
 * shows an interceptor card instead of the underlying admin UI. The status
 * is read directly from the businesses table (not cached tenant state) so
 * a Super Admin flip via BusinessStatusTab takes effect immediately.
 */
export function BusinessStatusGuard({ children }: { children: ReactNode }) {
  const { tenant } = useTenant();
  const [status, setStatus] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const { data } = await supabase
        .from("businesses")
        .select("status,status_message")
        .eq("id", tenant.business_id)
        .maybeSingle();
      if (cancel) return;
      const row = data as { status?: string; status_message?: string | null } | null;
      setStatus(row?.status ?? null);
      setMessage(row?.status_message ?? null);
    })();
    return () => { cancel = true; };
  }, [tenant.business_id]);

  if (status === "suspended" || status === "payment_required") {
    return <BusinessLockedScreen status={status} message={message} />;
  }
  return <>{children}</>;
}
