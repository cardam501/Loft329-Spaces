import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";

type Participant = { thread_id: string; last_read_at: string | null };

export type UnreadState = {
  perThread: Record<string, number>;
  total: number;
  loading: boolean;
  refresh: () => void;
};

// Sentinel used when a participant has never read the thread. Any real
// message timestamp will be greater than this, so the count query returns
// every message not authored by the user — i.e. "fully unread".
const EPOCH = "1970-01-01T00:00:00Z";

/**
 * Tracks per-thread unread counts for the current user.
 *
 * Rule: a thread with `last_read_at = null` is treated as FULLY UNREAD
 * (every message from another sender counts). This matches user intuition
 * for freshly-created threads where the user has not opened the pane yet.
 *
 * Implementation notes:
 * - Counts are fetched per-thread via `head: true, count: 'exact'` so we
 *   never page through the entire message history. This keeps the badge
 *   correct regardless of how the message list paginates.
 * - Realtime: on any INSERT into `messages` we only refresh the affected
 *   thread (when we already participate in it). On UPDATEs to our
 *   participant row (e.g. markThreadRead) we recompute that one thread.
 *   A participant INSERT (newly added to a thread) triggers a full reload.
 */
export function useUnreadMessages(userId: string | null | undefined, enabled: boolean): UnreadState {
  const [perThread, setPerThread] = useState<Record<string, number>>({});
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);

  const countForThread = useCallback(
    async (threadId: string, lastReadAt: string | null): Promise<number> => {
      if (!userId) return 0;
      const since = lastReadAt ?? EPOCH;
      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("thread_id", threadId)
        .gt("created_at", since)
        .neq("sender_id", userId);
      return count ?? 0;
    },
    [userId],
  );

  const loadAll = useCallback(async () => {
    if (!userId || !enabled) {
      setPerThread({});
      setParticipants([]);
      setLoading(false);
      return;
    }
    const { data: parts } = await supabase
      .from("message_thread_participants")
      .select("thread_id,last_read_at")
      .eq("user_id", userId);
    const ps = (parts ?? []) as Participant[];
    setParticipants(ps);
    if (ps.length === 0) {
      setPerThread({});
      setLoading(false);
      return;
    }
    const entries = await Promise.all(
      ps.map(async (p) => [p.thread_id, await countForThread(p.thread_id, p.last_read_at)] as const),
    );
    setPerThread(Object.fromEntries(entries));
    setLoading(false);
  }, [userId, enabled, countForThread]);

  const refreshThread = useCallback(
    async (threadId: string) => {
      const p = participants.find((x) => x.thread_id === threadId);
      if (!p) return;
      const c = await countForThread(threadId, p.last_read_at);
      setPerThread((prev) => ({ ...prev, [threadId]: c }));
    },
    [participants, countForThread],
  );

  useEffect(() => { void loadAll(); }, [loadAll]);

  useEffect(() => {
    if (!userId || !enabled) return;
    const ch = supabase
      .channel(`unread-${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as { thread_id?: string; sender_id?: string | null };
          if (!row.thread_id) return;
          if (row.sender_id === userId) return;
          if (!participants.some((p) => p.thread_id === row.thread_id)) return;
          void refreshThread(row.thread_id);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "message_thread_participants", filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as { thread_id?: string; last_read_at?: string | null };
          if (!row.thread_id) return;
          // Update our local participant cache so subsequent refreshes use
          // the new last_read_at, then recount that thread.
          setParticipants((prev) => prev.map((p) =>
            p.thread_id === row.thread_id ? { ...p, last_read_at: row.last_read_at ?? null } : p,
          ));
          void countForThread(row.thread_id, row.last_read_at ?? null).then((c) => {
            setPerThread((prev) => ({ ...prev, [row.thread_id!]: c }));
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_thread_participants", filter: `user_id=eq.${userId}` },
        () => { void loadAll(); },
      )
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [userId, enabled, participants, refreshThread, countForThread, loadAll]);

  const total = Object.values(perThread).reduce((a, b) => a + b, 0);
  return { perThread, total, loading, refresh: loadAll };
}
