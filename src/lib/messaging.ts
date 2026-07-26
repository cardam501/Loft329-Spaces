import { supabase } from "@/integrations/supabase/client";

export type ThreadKind = "event" | "booking" | "business_announcement" | "support";

export type Thread = {
  id: string;
  kind: ThreadKind;
  event_id: string | null;
  booking_id: string | null;
  business_id: string | null;
  subject: string | null;
  last_message_at: string;
  created_at: string;
};

export type Message = {
  id: string;
  thread_id: string;
  sender_id: string | null;
  body: string;
  system: boolean;
  context_ref: Record<string, unknown> | null;
  created_at: string;
};

/**
 * Lists threads the current user participates in. RLS limits results to
 * threads where the user has a row in message_thread_participants.
 */
export async function listMyThreads(userId: string): Promise<Thread[]> {
  const { data: parts } = await supabase
    .from("message_thread_participants")
    .select("thread_id")
    .eq("user_id", userId);
  const ids = (parts ?? []).map((p: { thread_id: string }) => p.thread_id);
  if (ids.length === 0) return [];
  const { data } = await supabase
    .from("message_threads")
    .select("*")
    .in("id", ids)
    .order("last_message_at", { ascending: false });
  return (data ?? []) as Thread[];
}

export async function getThreadMessages(threadId: string, limit = 100): Promise<Message[]> {
  const { data } = await supabase
    .from("messages")
    .select("*")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(limit);
  return (data ?? []) as Message[];
}

export async function sendMessage(
  threadId: string, senderId: string, body: string,
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = body.trim();
  if (!trimmed) return { ok: false, error: "empty" };
  const { error } = await supabase
    .from("messages")
    .insert({ thread_id: threadId, sender_id: senderId, body: trimmed } as never);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markThreadRead(threadId: string, userId: string) {
  await supabase
    .from("message_thread_participants")
    .update({ last_read_at: new Date().toISOString() } as never)
    .eq("thread_id", threadId)
    .eq("user_id", userId);
}

/**
 * Admin broadcast: creates a business_announcement thread and adds every
 * active member of the business as a participant.
 */
export async function broadcastAnnouncement(
  businessId: string, adminId: string, subject: string, body: string,
): Promise<{ ok: boolean; threadId?: string; error?: string }> {
  const { data: thread, error } = await supabase
    .from("message_threads")
    .insert({
      kind: "business_announcement",
      business_id: businessId,
      subject,
      created_by: adminId,
    } as never)
    .select("id")
    .single();
  if (error || !thread) return { ok: false, error: error?.message };
  const threadId = (thread as { id: string }).id;

  const { data: members } = await supabase
    .from("members")
    .select("user_id")
    .eq("business_id", businessId)
    .eq("status", "active");

  const userIds = Array.from(new Set([adminId, ...((members ?? []).map((m: { user_id: string }) => m.user_id))]));
  await supabase.from("message_thread_participants").insert(
    userIds.map((uid) => ({ thread_id: threadId, user_id: uid, role: uid === adminId ? "admin" : "member" })) as never,
  );
  await supabase.from("messages").insert({
    thread_id: threadId, sender_id: adminId, body, system: false,
  } as never);
  return { ok: true, threadId };
}
