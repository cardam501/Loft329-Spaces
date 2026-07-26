import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Hash, Calendar, Users, Send, Smile, ChevronDown, ChevronRight, MessageCircle } from "lucide-react";
import { toast } from "sonner";

type ChatMessage = {
  id: string;
  user_id: string;
  user_name: string;
  message: string;
  channel: string;
  created_at: string;
};

type EventRow = {
  id: string;
  title: string;
  start_time: string;
  category: string | null;
  host_id: string | null;
  created_by: string;
};

type EventMessage = {
  id: string;
  event_id: string;
  author_id: string;
  body: string;
  created_at: string;
};

const STATIC_CHANNELS = [
  { id: "general", label: "General", desc: "Community chat", icon: Hash, adminOnly: false },
  { id: "events", label: "Events", desc: "Event discussions", icon: Calendar, adminOnly: false },
  { id: "admin", label: "Private Admin", desc: "Photographer & Admin only", icon: Users, adminOnly: true },
];

const EMOJIS = ["👍", "❤️", "😂", "🎉", "🙌", "🔥", "👏", "✨", "🙏", "😍", "😎", "💯"];

function gradientFor(seed: string) {
  const palettes = [
    "from-orange-400 to-amber-500",
    "from-teal-400 to-emerald-500",
    "from-blue-400 to-indigo-500",
    "from-pink-400 to-rose-500",
    "from-violet-400 to-purple-500",
    "from-yellow-400 to-orange-500",
  ];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return palettes[h % palettes.length];
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function ChatTab({ userId, userName, isAdmin }: { userId: string; userName: string; isAdmin: boolean }) {
  const [channel, setChannel] = useState("general");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventsExpanded, setEventsExpanded] = useState(true);
  const [events, setEvents] = useState<EventRow[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [eventMessages, setEventMessages] = useState<EventMessage[]>([]);
  const [authorNames, setAuthorNames] = useState<Record<string, string>>({});

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [showEmoji, setShowEmoji] = useState(false);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);

  const visibleChannels = useMemo(
    () => STATIC_CHANNELS.filter((c) => !c.adminOnly || isAdmin),
    [isAdmin]
  );

  const inEventThread = channel === "events" && !!selectedEventId;
  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? null,
    [events, selectedEventId]
  );

  // Load events list — only events the user can chat in
  // (host, creator, admin, or confirmed/checked-in ticket holder)
  useEffect(() => {
    (async () => {
      // Hosted / created by me
      const hostedPromise = supabase
        .from("events")
        .select("id, title, start_time, category, host_id, created_by")
        .neq("event_status", "cancelled")
        .or(`host_id.eq.${userId},created_by.eq.${userId}`);

      // Events I have a ticket for (any active status — confirmed, checked-in, or pending payment)
      const ticketsPromise = supabase
        .from("event_tickets")
        .select("event_id")
        .eq("user_id", userId)
        .in("status", ["confirmed", "checked_in", "pending"]);

      const [{ data: hosted }, { data: tickets }] = await Promise.all([
        hostedPromise,
        ticketsPromise,
      ]);

      const ticketEventIds = Array.from(
        new Set((tickets ?? []).map((t: any) => t.event_id).filter(Boolean))
      );

      let ticketEvents: EventRow[] = [];
      if (ticketEventIds.length) {
        const { data } = await supabase
          .from("events")
          .select("id, title, start_time, category, host_id, created_by")
          .neq("event_status", "cancelled")
          .in("id", ticketEventIds);
        ticketEvents = (data as EventRow[]) ?? [];
      }

      let adminEvents: EventRow[] = [];
      if (isAdmin) {
        const { data } = await supabase
          .from("events")
          .select("id, title, start_time, category, host_id, created_by")
          .neq("event_status", "cancelled")
          .order("start_time", { ascending: false })
          .limit(50);
        adminEvents = (data as EventRow[]) ?? [];
      }

      const merged = new Map<string, EventRow>();
      [...((hosted as EventRow[]) ?? []), ...ticketEvents, ...adminEvents].forEach(
        (e) => merged.set(e.id, e)
      );
      const list = Array.from(merged.values()).sort(
        (a, b) => +new Date(b.start_time) - +new Date(a.start_time)
      );
      setEvents(list);
    })();
  }, [userId, isAdmin]);

  // Load messages for current channel / event
  useEffect(() => {
    setLoading(true);
    if (inEventThread && selectedEventId) {
      supabase
        .from("event_messages")
        .select("*")
        .eq("event_id", selectedEventId)
        .order("created_at", { ascending: true })
        .limit(200)
        .then(async ({ data, error }) => {
          if (error) showWriteError(error);
          const rows = (data as EventMessage[]) ?? [];
          setEventMessages(rows);
          setLoading(false);

          // Try to resolve author names (own + admin-visible)
          const ids = Array.from(new Set(rows.map((r) => r.author_id)));
          if (ids.length) {
            const { data: profs } = await supabase
              .from("profiles")
              .select("id, first_name, last_name")
              .in("id", ids);
            const map: Record<string, string> = {};
            (profs ?? []).forEach((p: any) => {
              const n = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
              if (n) map[p.id] = n;
            });
            setAuthorNames(map);
          }
        });
      return;
    }

    if (channel === "events" && !selectedEventId) {
      setLoading(false);
      return;
    }

    supabase
      .from("chat_messages")
      .select("*")
      .eq("channel", channel)
      .order("created_at", { ascending: true })
      .limit(200)
      .then(({ data, error }) => {
        if (error) showWriteError(error);
        setMessages((data as ChatMessage[]) ?? []);
        setLoading(false);
      });
  }, [channel, selectedEventId, inEventThread]);

  // Realtime subscription
  useEffect(() => {
    if (inEventThread && selectedEventId) {
      const ch = supabase
        .channel(`event-msg-${selectedEventId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "event_messages", filter: `event_id=eq.${selectedEventId}` },
          (payload) => {
            setEventMessages((prev) => {
              const m = payload.new as EventMessage;
              if (prev.some((x) => x.id === m.id)) return prev;
              return [...prev, m];
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "event_messages", filter: `event_id=eq.${selectedEventId}` },
          (payload) => {
            setEventMessages((prev) => prev.filter((m) => m.id !== (payload.old as EventMessage).id));
          }
        )
        .subscribe();
      return () => {
        supabase.removeChannel(ch);
      };
    }
    if (channel === "events" && !selectedEventId) return;
    const ch = supabase
      .channel(`chat-${channel}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "chat_messages", filter: `channel=eq.${channel}` },
        (payload) => {
          setMessages((prev) => {
            const m = payload.new as ChatMessage;
            if (prev.some((x) => x.id === m.id)) return prev;
            return [...prev, m];
          });
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "chat_messages", filter: `channel=eq.${channel}` },
        (payload) => {
          setMessages((prev) => prev.filter((m) => m.id !== (payload.old as ChatMessage).id));
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [channel, selectedEventId, inEventThread]);

  // Auto-scroll on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, eventMessages]);

  // Close emoji picker on outside click
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (emojiRef.current && !emojiRef.current.contains(e.target as Node)) setShowEmoji(false);
    }
    if (showEmoji) document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [showEmoji]);

  async function send() {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);

    if (inEventThread && selectedEventId) {
      const { error } = await supabase.from("event_messages").insert({
        event_id: selectedEventId,
        author_id: userId,
        body: text,
      });
      setSending(false);
      if (error) {
        const msg = (error.message || "").toLowerCase();
        if (msg.includes("row-level security") || msg.includes("violates") || (error as any).code === "42501") {
          return toast.error("Only the event host and confirmed attendees can post in this event chat.");
        }
        return showWriteError(error);
      }
      setInput("");
      return;
    }

    const { error } = await supabase.from("chat_messages").insert({
      user_id: userId,
      user_name: userName || "Member",
      message: text,
      channel,
    });
    setSending(false);
    if (error) return showWriteError(error);
    setInput("");
  }

  async function deleteMessage(id: string, kind: "chat" | "event") {
    if (kind === "event") {
      const msg = eventMessages.find((m) => m.id === id);
      if (!msg) return;
      if (!isAdmin && msg.author_id !== userId) return;
      const { error } = await supabase.from("event_messages").delete().eq("id", id);
      if (error) showWriteError(error);
      return;
    }
    if (!isAdmin) return;
    const { error } = await supabase.from("chat_messages").delete().eq("id", id);
    if (error) showWriteError(error);
  }

  const currentChannel = visibleChannels.find((c) => c.id === channel) ?? visibleChannels[0];

  const headerTitle = inEventThread && selectedEvent
    ? `🎟 ${selectedEvent.title}`
    : `#${currentChannel?.id}`;
  const headerSub = inEventThread && selectedEvent
    ? `Event chat · ${fmtDate(selectedEvent.start_time)}${selectedEvent.category ? ` · ${selectedEvent.category}` : ""}`
    : `${(inEventThread ? eventMessages : messages).length} message${(inEventThread ? eventMessages : messages).length === 1 ? "" : "s"}`;

  const renderMessages = inEventThread ? eventMessages : messages;

  return (
    <div className="p-4 md:p-6">
      <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4 border border-slate-200 rounded-2xl bg-white overflow-hidden">
        {/* Sidebar */}
        <aside className="border-r border-slate-200 bg-white p-4 md:p-5">
          <div>
            <div className="font-semibold text-[#0f172a]">Community Chat</div>
            <div className="text-xs text-slate-500 mt-1">Stay connected with your creative family</div>
          </div>
          <div className="my-5 border-t border-slate-100" />
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">Channels</div>
          <div className="space-y-1">
            {visibleChannels.map((c) => {
              const Icon = c.icon;
              const active = c.id === channel && !(c.id === "events" && selectedEventId);
              const isEvents = c.id === "events";
              return (
                <div key={c.id}>
                  <button
                    onClick={() => {
                      setChannel(c.id);
                      if (isEvents) {
                        setEventsExpanded((v) => !v || channel !== "events");
                        setSelectedEventId(null);
                      } else {
                        setSelectedEventId(null);
                      }
                    }}
                    className={`w-full flex items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      active ? "bg-orange-50" : "hover:bg-slate-50"
                    }`}
                  >
                    <Icon className={`h-4 w-4 mt-0.5 ${active ? "text-orange-600" : "text-slate-500"}`} />
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm font-medium ${active ? "text-orange-700" : "text-[#0f172a]"}`}>{c.label}</div>
                      <div className="text-xs text-slate-500 truncate">{c.desc}</div>
                    </div>
                    {isEvents && (
                      eventsExpanded && channel === "events"
                        ? <ChevronDown className="h-4 w-4 text-slate-400 mt-1" />
                        : <ChevronRight className="h-4 w-4 text-slate-400 mt-1" />
                    )}
                  </button>

                  {isEvents && eventsExpanded && channel === "events" && (
                    <div className="ml-6 mt-1 space-y-0.5 border-l border-slate-100 pl-2 max-h-72 overflow-y-auto">
                      {events.length === 0 ? (
                        <div className="text-xs text-slate-400 px-2 py-2">No events yet</div>
                      ) : (
                        events.map((ev) => {
                          const evActive = ev.id === selectedEventId;
                          return (
                            <button
                              key={ev.id}
                              onClick={() => setSelectedEventId(ev.id)}
                              className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                                evActive ? "bg-orange-50" : "hover:bg-slate-50"
                              }`}
                            >
                              <MessageCircle className={`h-3.5 w-3.5 shrink-0 ${evActive ? "text-orange-600" : "text-slate-400"}`} />
                              <div className="min-w-0 flex-1">
                                <div className={`text-xs font-medium truncate ${evActive ? "text-orange-700" : "text-[#0f172a]"}`}>
                                  {ev.title}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">{fmtDate(ev.start_time)}</div>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Chat area */}
        <section className="flex flex-col min-h-[560px] max-h-[70vh]">
          {/* Channel header */}
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-orange-50 flex items-center justify-center">
              {inEventThread ? <Calendar className="h-4 w-4 text-orange-600" /> : <Hash className="h-4 w-4 text-orange-600" />}
            </div>
            <div>
              <div className="font-semibold text-[#0f172a]">{headerTitle}</div>
              <div className="text-xs text-slate-500">{headerSub}</div>
            </div>
          </div>

          {/* Messages or events landing */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {channel === "events" && !selectedEventId ? (
              <div className="space-y-2">
                <div className="text-sm text-slate-600 mb-3">Select an event to open its chat and updates thread:</div>
                {events.length === 0 ? (
                  <div className="text-center text-sm text-slate-400 py-10">No events available</div>
                ) : (
                  events.map((ev) => (
                    <button
                      key={ev.id}
                      onClick={() => setSelectedEventId(ev.id)}
                      className="w-full flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <div className="h-9 w-9 rounded-lg bg-violet-50 flex items-center justify-center">
                        <Calendar className="h-4 w-4 text-violet-600" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-[#0f172a] truncate">{ev.title}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {fmtDate(ev.start_time)}{ev.category ? ` · ${ev.category}` : ""}
                        </div>
                      </div>
                      <MessageCircle className="h-4 w-4 text-slate-400" />
                    </button>
                  ))
                )}
              </div>
            ) : loading ? (
              <div className="text-center text-sm text-slate-400 py-10">Loading messages…</div>
            ) : renderMessages.length === 0 ? (
              <div className="text-center text-sm text-slate-400 py-10">
                {inEventThread ? "No updates yet. Be the first to post." : "No messages yet. Say hello 👋"}
              </div>
            ) : (
              renderMessages.map((m) => {
                const isEvt = inEventThread;
                const authorId = isEvt ? (m as EventMessage).author_id : (m as ChatMessage).user_id;
                const own = authorId === userId;
                const name = isEvt
                  ? (own ? (userName || "You") : (authorNames[authorId] ?? "Member"))
                  : ((m as ChatMessage).user_name || "Member");
                const body = isEvt ? (m as EventMessage).body : (m as ChatMessage).message;
                const initial = (name || "M").trim()[0]?.toUpperCase() ?? "M";
                const grad = gradientFor(authorId);
                const canDelete = isEvt ? (isAdmin || own) : isAdmin;
                return (
                  <div key={m.id} className={`flex items-start gap-2.5 ${own ? "flex-row-reverse" : ""}`}>
                    <div
                      className={`h-9 w-9 rounded-full flex items-center justify-center text-white text-sm font-semibold shrink-0 bg-gradient-to-br ${grad}`}
                    >
                      {initial}
                    </div>
                    <div className={`max-w-[75%] ${own ? "items-end" : "items-start"} flex flex-col`}>
                      <div className={`flex items-center gap-2 mb-1 ${own ? "flex-row-reverse" : ""}`}>
                        <span className="text-sm font-semibold text-[#0f172a]">{name}</span>
                        <span className="text-[11px] text-slate-400">{fmtTime(m.created_at)}</span>
                      </div>
                      <div className="group relative">
                        <div
                          className={`px-3.5 py-2 rounded-2xl text-sm break-words whitespace-pre-wrap ${
                            own
                              ? "bg-gradient-to-br from-orange-400 to-amber-500 text-white rounded-tr-sm"
                              : "bg-slate-100 text-[#0f172a] rounded-tl-sm"
                          }`}
                        >
                          {body}
                        </div>
                        {canDelete && (
                          <button
                            onClick={() => deleteMessage(m.id, isEvt ? "event" : "chat")}
                            className="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 text-[10px] bg-white border border-slate-200 rounded-full px-1.5 py-0.5 text-rose-600 shadow-sm"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Composer */}
          {!(channel === "events" && !selectedEventId) && (
            <div className="border-t border-slate-200 p-3 md:p-4">
              <div className="relative flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        send();
                      }
                    }}
                    placeholder={inEventThread ? "Post an update to this event..." : "Message the community..."}
                    className="w-full pl-4 pr-11 py-2.5 text-sm rounded-full border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-orange-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEmoji((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Emoji"
                  >
                    <Smile className="h-4 w-4" />
                  </button>
                  {showEmoji && (
                    <div
                      ref={emojiRef}
                      className="absolute bottom-12 right-0 bg-white border border-slate-200 rounded-xl shadow-lg p-2 grid grid-cols-6 gap-1 z-10"
                    >
                      {EMOJIS.map((e) => (
                        <button
                          key={e}
                          type="button"
                          onClick={() => {
                            setInput((v) => v + e);
                            setShowEmoji(false);
                          }}
                          className="h-8 w-8 hover:bg-slate-100 rounded-md text-lg"
                        >
                          {e}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  onClick={send}
                  disabled={!input.trim() || sending}
                  className="h-10 w-10 rounded-full bg-gradient-to-br from-orange-400 to-amber-500 text-white flex items-center justify-center shadow-sm disabled:opacity-50"
                  aria-label="Send"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
