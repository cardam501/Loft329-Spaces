// Callable server function used by <ModuleGuard /> to double-check module
// access on the server. Even if a user bypasses the client UI, this will
// respond with { allowed: false } and any protected server fn they call
// will throw ModuleDisabledError.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertModuleEnabled, ModuleDisabledError, type ModuleKey } from "@/lib/module-access";

const MODULE_KEYS = [
  "messaging",
  "events",
  "bookings",
  "analytics",
  "staff",
  "notifications",
  "live_chat",
  "memberships",
  "calendar",
] as const;


const schema = z.object({
  module: z.enum(MODULE_KEYS),
  business_id: z.string().uuid().optional().nullable(),
});

export const checkModuleAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => schema.parse(d))
  .handler(async ({ data, context }) => {
    try {
      const businessId = await assertModuleEnabled(
        context.supabase,
        context.userId,
        data.module as ModuleKey,
        data.business_id ?? undefined,
      );
      return { allowed: true as const, business_id: businessId };
    } catch (err) {
      if (err instanceof ModuleDisabledError) {
        return { allowed: false as const, reason: err.message, module: err.module };
      }
      throw err;
    }
  });
