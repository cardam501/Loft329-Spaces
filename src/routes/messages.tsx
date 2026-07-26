import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import type { Thread, Message } from "@/lib/messaging";
import {
  listMyThreadsFn,
  getThreadMessagesFn,
  sendMessageFn,
  markThreadReadFn,
} from "@/lib/messaging.functions";
import { ContextChip } from "@/components/messaging/ContextChip";
import { ModuleGuard } from "@/components/guardrails/ModuleGuard";
import { useUnreadMessages } from "@/hooks/use-unread-messages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Send, MessageSquare } from "lucide-react";
import { toast } from "sonner";


export const Route = createFileRoute("/messages")({
  head: () => ({ meta: [{ title: "Messages — Spaces" },
    { name: "description", content: "Contextual messaging tied to events, bookings, and announcements." }] }),
  component: MessagesPage,
});

function MessagesPage() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/auth" />;
  return (
    <ModuleGuard module="messaging" label="Messaging">
      <MessagesInner userId={user.id} />
    </ModuleGuard>
  );
}

function MessagesInner({ userId }: { userId: string }) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [active, setActive] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const { perThread: unread, refresh: refreshUnread } = useUnreadMessages(userId, true);

  useEffect(() => {
    let cancel = false;
    void listMyThreadsFn().then((t) => {
      if (!cancel) { setThreads((t ?? []) as Thread[]); setLoading(false); }
    });
    return () => { cancel = true; };
  }, [userId]);

  useEffect(() => {
    if (!active) { setMessages([]); return; }
    let cancel = false;
    void getThreadMessagesFn({ data: { thread_id: active.id } }).then((m) => {
      if (!cancel) setMessages((m ?? []) as Message[]);
    });
    void markThreadReadFn({ data: { thread_id: active.id } }).then(() => refreshUnread());
    const ch = supabase.channel(`thread-${active.id}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `thread_id=eq.${active.id}` },
        (payload) => { setMessages((prev) => [...prev, payload.new as Message]); })
      .subscribe();
    return () => { cancel = true; void supabase.removeChannel(ch); };
  }, [active, userId]);

  async function send() {
    if (!active || !draft.trim()) return;
    const res = await sendMessageFn({ data: { thread_id: active.id, body: draft } });
    if (!res.ok) { toast.error(res.error ?? "Could not send"); return; }
    setDraft("");
  }


  return (
    <div className="container-editorial py-6">
      <div className="grid grid-cols-1 md:grid-cols-[320px_1fr] gap-4 min-h-[70vh]">
        <aside className="rounded-lg border border-border bg-white overflow-hidden">
          <div className="p-3 border-b font-semibold flex items-center gap-2">
            <MessageSquare className="h-4 w-4" /> Conversations
          </div>
          <ul className="divide-y max-h-[70vh] overflow-y-auto">
            {loading ? (
              <li className="p-4 text-sm text-muted-foreground">Loading…</li>
            ) : threads.length === 0 ? (
              <li className="p-4 text-sm text-muted-foreground">
                No conversations yet. Threads are auto-created when you book a space or get a ticket.
              </li>
            ) : threads.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => setActive(t)}
                  className={`w-full text-left p-3 hover:bg-muted/40 ${active?.id === t.id ? "bg-muted/60" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <ContextChip thread={t} />
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(t.last_message_at).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-medium truncate">{t.subject ?? "(no subject)"}</div>
                    {(unread[t.id] ?? 0) > 0 && active?.id !== t.id && (
                      <span
                        aria-label={`${unread[t.id]} unread`}
                        className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-accent-foreground text-[10px] font-semibold shrink-0"
                      >
                        {unread[t.id]! > 99 ? "99+" : unread[t.id]}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="rounded-lg border border-border bg-white flex flex-col">
          {!active ? (
            <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground p-8 text-center">
              Pick a conversation. Every thread is bound to an event, booking, business, or support case —
              messages cannot exist without a context pointer.
            </div>
          ) : (
            <>
              <header className="p-3 border-b flex items-center justify-between">
                <div>
                  <div className="font-semibold">{active.subject ?? "Conversation"}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Context: <ContextChip thread={active} />
                  </div>
                </div>
              </header>
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {messages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No messages yet.</p>
                ) : messages.map((m) => (
                  <div key={m.id} className={`max-w-[80%] rounded-lg p-2 text-sm ${
                    m.system ? "bg-amber-50 text-amber-900 italic mx-auto text-center" :
                    m.sender_id === userId ? "bg-primary text-primary-foreground ml-auto" : "bg-muted"
                  }`}>
                    <div>{m.body}</div>
                    {m.context_ref ? (
                      <div className="text-[10px] opacity-70 mt-1">
                        ref: {Object.entries(m.context_ref).map(([k, v]) => `${k}=${String(v).slice(0, 8)}`).join(" · ")}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              <form className="p-3 border-t flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write a message…" />
                <Button type="submit" size="icon" disabled={!draft.trim()}><Send className="h-4 w-4" /></Button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
