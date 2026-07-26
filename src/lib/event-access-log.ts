import { logEventAccessServer } from "@/lib/event-access-log.functions";

type Payload = {
  eventId: string;
  action: string;
  viewerRole?: string | null;
  effectivePrice?: number | null;
  currency?: string | null;
  source?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Fire-and-forget client wrapper. Never throws so it can't break the
 * surrounding UI/render path. Failures are logged with [event_access_log_fail].
 */
export async function logEventAccessSafe(payload: Payload): Promise<void> {
  try {
    await logEventAccessServer({ data: payload });
  } catch (err) {
    console.error("[event_access_log_fail]", err, payload);
  }
}

// In-tab dedupe so a render loop doesn't spam the log.
const seen = new Set<string>();
export function logEventAccessOnce(key: string, payload: Payload): void {
  if (seen.has(key)) return;
  seen.add(key);
  void logEventAccessSafe(payload);
}

/** Test-only: clears the in-tab dedupe cache between vitest cases. */
export function __resetSeenForTests(): void {
  seen.clear();
}
