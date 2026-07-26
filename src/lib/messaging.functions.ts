// Server-side messaging handlers. Every read and write asserts the
// "messaging" module is enabled for the caller's business, so a user
// who bypasses the client-side <ModuleGuard /> still gets a 403 (via
// ModuleDisabledError) — and the block is audit-logged.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertModuleEnabled } from "@/lib/module-access";

const threadIdSchema = z.object({ thread_id: z.string().uuid() });

export const listMyThreadsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "messaging", null, {
      path: "messaging.listMyThreads",
    });
    const { data: parts } = await context.supabase
      .from("message_thread_participants")
      .select("thread_id")
      .eq("user_id", context.userId);
    const ids = (parts ?? []).map((p: { thread_id: string }) => p.thread_id);
    if (ids.length === 0) return [];
    const { data } = await context.supabase
      .from("message_threads")
      .select("*")
      .in("id", ids)
      .order("last_message_at", { ascending: false });
    return data ?? [];
  });

export const getThreadMessagesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => threadIdSchema.extend({ limit: z.number().int().min(1).max(500).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "messaging", null, {
      path: "messaging.getThreadMessages",
    });
    const { data: rows } = await context.supabase
      .from("messages")
      .select("*")
      .eq("thread_id", data.thread_id)
      .order("created_at", { ascending: true })
      .limit(data.limit ?? 100);
    return rows ?? [];
  });

export const sendMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    threadIdSchema.extend({ body: z.string().min(1).max(4000) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "messaging", null, {
      path: "messaging.sendMessage",
    });
    const trimmed = data.body.trim();
    if (!trimmed) return { ok: false as const, error: "empty" };
    const { error } = await context.supabase
      .from("messages")
      .insert({
        thread_id: data.thread_id,
        sender_id: context.userId,
        body: trimmed,
      } as never);
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  });

export const markThreadReadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => threadIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertModuleEnabled(context.supabase, context.userId, "messaging", null, {
      path: "messaging.markThreadRead",
    });
    await context.supabase
      .from("message_thread_participants")
      .update({ last_read_at: new Date().toISOString() } as never)
      .eq("thread_id", data.thread_id)
      .eq("user_id", context.userId);
    return { ok: true as const };
  });

export const broadcastAnnouncementFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({
      business_id: z.string().uuid(),
      subject: z.string().min(1).max(200),
      body: z.string().min(1).max(4000),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const businessId = await assertModuleEnabled(
      context.supabase,
      context.userId,
      "messaging",
      data.business_id,
      { path: "messaging.broadcastAnnouncement" },
    );
    const { data: thread, error } = await context.supabase
      .from("message_threads")
      .insert({
        kind: "business_announcement",
        business_id: businessId,
        subject: data.subject,
        created_by: context.userId,
      } as never)
      .select("id")
      .single();
    if (error || !thread) return { ok: false as const, error: error?.message ?? "insert failed" };
    const threadId = (thread as { id: string }).id;

    const { data: members } = await context.supabase
      .from("members")
      .select("user_id")
      .eq("business_id", businessId)
      .eq("status", "active");
    const userIds = Array.from(new Set([context.userId, ...((members ?? []).map((m: { user_id: string }) => m.user_id))]));
    await context.supabase.from("message_thread_participants").insert(
      userIds.map((uid) => ({
        thread_id: threadId,
        user_id: uid,
        role: uid === context.userId ? "admin" : "member",
      })) as never,
    );
    await context.supabase.from("messages").insert({
      thread_id: threadId,
      sender_id: context.userId,
      body: data.body,
      system: false,
    } as never);
    return { ok: true as const, thread_id: threadId };
  });
