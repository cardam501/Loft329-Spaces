import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Bell, Calendar, MessageCircle, CreditCard, AlertCircle, Check, Trash2, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { EmailTemplateMap } from "./EmailTemplateMap";
import { useTenant } from "@/lib/tenant-context";

type Notification = {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
  action_url: string | null;
  event_id: string | null;
  created_at: string;
  metadata: Record<string, unknown> | null;
};

type Filter = "all" | "unread" | "events" | "bookings" | "payments";

function metaKind(n: { metadata: Record<string, unknown> | null }): string | undefined {
  const k = n.metadata?.kind;
  return typeof k === "string" ? k : undefined;
}
function isBooking(n: Notification) {
  const k = metaKind(n);
  return Boolean(n.metadata && "booking_id" in n.metadata) || (k?.startsWith("booking_") ?? false);
}
function isPayment(n: Notification) {
  const k = metaKind(n);
  return n.type === "payment" || k === "booking_paid";
}

const TYPE_META: Record<string, { icon: React.ComponentType<{ className?: string }>; bg: string; color: string }> = {
  event: { icon: Calendar, bg: "bg-[var(--business-bg)]", color: "text-[var(--business-secondary-ink)]" },
  message: { icon: MessageCircle, bg: "bg-[var(--business-bg)]", color: "text-[var(--business-primary-ink)]" },
  payment: { icon: CreditCard, bg: "bg-[#e6f7ee]", color: "text-[#16a34a]" },
  alert: { icon: AlertCircle, bg: "bg-[#fee2e2]", color: "text-[#dc2626]" },
  info: { icon: Bell, bg: "bg-[#f1f5f9]", color: "text-[#475569]" },
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationsTab({ userId }: { userId: string }) {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [items, setItems] = useState<Notification[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", userId)
      .eq("business_id", tenantId)
      .order("created_at", { ascending: false });
    if (error) showWriteError(error);
    setItems((data as Notification[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    const ch = supabase
      .channel(`notifications-${userId}-${tenantId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `business_id=eq.${tenantId}` },
        (payload) => {
          const row = (payload.new ?? payload.old) as { user_id?: string; business_id?: string } | null;
          if (!row) return;
          if (row.user_id !== userId) return;
          if (row.business_id !== tenantId) return;
          void load();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, tenantId]);

  const filtered = useMemo(() => {
    if (filter === "unread") return items.filter((n) => !n.is_read);
    if (filter === "events") return items.filter((n) => n.type === "event" || n.event_id);
    if (filter === "bookings") return items.filter(isBooking);
    if (filter === "payments") return items.filter(isPayment);
    return items;
  }, [items, filter]);

  const unreadCount = items.filter((n) => !n.is_read).length;

  async function markRead(id: string) {
    const { error } = await supabase.from("notifications").update({ is_read: true }).eq("id", id);
    if (error) return showWriteError(error);
    setItems((p) => p.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  }

  async function markAllRead() {
    if (unreadCount === 0) return;
    const { error } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("user_id", userId)
      .eq("business_id", tenantId)
      .eq("is_read", false);
    if (error) return showWriteError(error);
    setItems((p) => p.map((n) => ({ ...n, is_read: true })));
    toast.success("All notifications marked as read");
  }

  async function remove(id: string) {
    const prev = items;
    setItems((p) => p.filter((n) => n.id !== id));
    const { error } = await supabase.from("notifications").delete().eq("id", id);
    if (error) {
      setItems(prev);
      showWriteError(error);
    }
  }

  return (
    <div className="p-6 md:p-8 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6">
      <div>
      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Notifications</h2>
          <p className="text-sm text-muted-foreground mt-1">Stay updated with community activities</p>
        </div>
        <div className="flex items-center gap-3">
          {unreadCount > 0 && (
            <button
              onClick={markAllRead}
              className="flex items-center gap-1.5 text-xs text-[var(--business-secondary-ink-on-white)] hover:opacity-80 font-medium"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          )}
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Bell className="h-4 w-4" />
            <span>{unreadCount} unread</span>
          </div>
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex items-center gap-6 border-b border-border/60 mb-6">
        {([
          { id: "all", label: "All", count: items.length },
          { id: "unread", label: "Unread", count: unreadCount },
          { id: "events", label: "Events", count: items.filter((n) => n.type === "event" || n.event_id).length },
          { id: "bookings", label: "Bookings", count: items.filter(isBooking).length },
          { id: "payments", label: "Payments", count: items.filter(isPayment).length },
        ] as { id: Filter; label: string; count: number }[]).map((t) => {
          const active = filter === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setFilter(t.id)}
              className={`pb-2.5 text-sm transition-colors border-b-2 -mb-px ${
                active
                  ? "border-[var(--business-secondary)] text-[var(--business-secondary-ink-on-white)] font-medium"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
              {t.count > 0 && (
                <span className={`ml-1.5 text-xs ${active ? "text-[var(--business-secondary-ink-on-white)]" : "text-muted-foreground"}`}>
                  ({t.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* List */}
      {loading ? (
        <div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center text-center">
          <div className="h-14 w-14 rounded-full bg-muted/40 flex items-center justify-center mb-4">
            <Bell className="h-7 w-7 text-muted-foreground" />
          </div>
          <p className="text-sm text-muted-foreground">No notifications yet</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((n) => {
            const meta = TYPE_META[n.type] ?? TYPE_META.info;
            const Icon = meta.icon;
            return (
              <div
                key={n.id}
                className={`group flex gap-4 p-4 rounded-xl border transition-colors ${
                  n.is_read
                    ? "border-border/60 bg-white"
                    : "border-[var(--business-bg)] bg-[var(--business-bg)]"
                }`}
              >
                <div className={`h-10 w-10 rounded-full ${meta.bg} flex items-center justify-center flex-shrink-0`}>
                  <Icon className={`h-5 w-5 ${meta.color}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className={`text-sm ${n.is_read ? "font-medium text-foreground" : "font-semibold text-foreground"}`}>
                          {n.title}
                        </h3>
                        {!n.is_read && <span className="h-2 w-2 rounded-full bg-[var(--business-secondary)]" />}
                      </div>
                      <p className="text-sm text-muted-foreground mt-0.5">{n.message}</p>
                      <div className="text-xs text-muted-foreground mt-2">{timeAgo(n.created_at)}</div>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {!n.is_read && (
                        <button
                          onClick={() => markRead(n.id)}
                          title="Mark as read"
                          className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        onClick={() => remove(n.id)}
                        title="Delete"
                        className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {n.action_url && (
                    <a
                      href={n.action_url}
                      className="inline-block mt-2 text-xs text-[var(--business-secondary-ink-on-white)] hover:opacity-80 font-medium"
                    >
                      View details →
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </div>
      <aside className="hidden lg:block"><EmailTemplateMap /></aside>
    </div>
  );
}
