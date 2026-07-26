/* eslint-disable @typescript-eslint/no-explicit-any */
import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useTenant } from "@/lib/tenant-context";
import { toast } from "sonner";
import { Pencil, Trash2, Plus, X, ShieldAlert, Search, ArrowUp, ArrowDown, ChevronLeft, ChevronRight, Check, AlertTriangle, Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useServerFn } from "@tanstack/react-start";
import { resyncStripePrices } from "@/utils/admin-pricing-sync.functions";
import { logAdminAuditSafe } from "@/lib/admin-audit";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";


// ---------------- Types ----------------
type SpaceRow = {
  id: string;
  name: string;
  description: string | null;
  capacity: number;
  is_active: boolean;
  is_bookable: boolean;
  type: string;
  base_hourly_rate: number;
  allows_collaborative: boolean;
  display_order: number;
  parent_space_id: string | null;
  is_container: boolean;
};

type BookingRow = {
  id: string;
  user_id: string;
  space_id: string;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  status: string;
  privacy_mode: string;
  attendees: number;
  booking_type_id: string | null;
  admin_override: boolean;
  payment_status: string | null;
  total_amount: number | null;
  overage_charge: number | null;
};

type BookingTypeRow = { id: string; name: string; description: string | null; business_id?: string | null };
type BookingTypeBlock = { booking_type_id: string; space_id: string };
type ProfileLite = { id: string; first_name: string; last_name: string; email: string };
type AuditRow = {
  id: string;
  created_at: string;
  admin_id: string | null;
  action: string;
  target_table: string | null;
  target_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const tzOff = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOff).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => new Date(v).toISOString();

// ===================================================================
// Manage Bookings
// ===================================================================
export function ManageBookingsTab() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);
  const [types, setTypes] = useState<BookingTypeRow[]>([]);
  const [blocks, setBlocks] = useState<BookingTypeBlock[]>([]);
  const [profiles, setProfiles] = useState<ProfileLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<BookingRow> | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [filterSpace, setFilterSpace] = useState<string>("all");
  const [filterUser, setFilterUser] = useState<string>("all");
  const [filterType, setFilterType] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<"start_time" | "title" | "status" | "user">("start_time");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  async function loadAll() {
    setLoading(true);
    const [b, s, t, bk, p] = await Promise.all([
      supabase.from("bookings").select("*").eq("business_id", tenantId).order("start_time", { ascending: false }).limit(500),
      supabase.from("spaces").select("*").eq("business_id", tenantId).order("display_order"),
      supabase.from("booking_types").select("*"),
      supabase.from("booking_type_blocks").select("booking_type_id,space_id"),
      supabase.from("profiles").select("id,first_name,last_name,email").eq("business_id", tenantId),
    ]);
    setBookings((b.data as BookingRow[]) ?? []);
    setSpaces((s.data as SpaceRow[]) ?? []);
    setTypes((t.data as BookingTypeRow[]) ?? []);
    setBlocks((bk.data as BookingTypeBlock[]) ?? []);
    setProfiles((p.data as ProfileLite[]) ?? []);
    setLoading(false);
  }
  useEffect(() => { void loadAll(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tenantId]);


  const profileById = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p])),
    [profiles],
  );
  const spaceById = useMemo(
    () => Object.fromEntries(spaces.map((s) => [s.id, s])),
    [spaces],
  );
  const blocksByType = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const b of blocks) (m[b.booking_type_id] ||= []).push(b.space_id);
    return m;
  }, [blocks]);

  const filtered = useMemo(() => {
    const rows = bookings.filter((b) => {
      if (filterSpace !== "all" && b.space_id !== filterSpace) return false;
      if (filterUser !== "all" && b.user_id !== filterUser) return false;
      if (filterType !== "all" && b.booking_type_id !== filterType) return false;
      if (search) {
        const q = search.toLowerCase();
        const p = profileById[b.user_id];
        const name = `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.toLowerCase();
        if (!b.title.toLowerCase().includes(q) && !name.includes(q) && !(p?.email ?? "").toLowerCase().includes(q)) return false;
      }
      return true;
    });
    const getKey = (b: BookingRow): string => {
      if (sortKey === "user") {
        const p = profileById[b.user_id];
        return `${p?.first_name ?? ""} ${p?.last_name ?? ""} ${p?.email ?? ""}`.toLowerCase();
      }
      return String(b[sortKey] ?? "").toLowerCase();
    };
    return [...rows].sort((a, b) => {
      const av = getKey(a), bv = getKey(b);
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [bookings, filterSpace, filterUser, filterType, search, profileById, sortKey, sortDir]);

  useEffect(() => { setPage(1); }, [filterSpace, filterUser, filterType, search, sortKey, sortDir]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  function toggleSort(k: typeof sortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(k === "title" || k === "user" ? "asc" : "desc"); }
  }

  async function logAudit(action: string, targetId: string | null, reason: string, metadata: Record<string, unknown>) {
    if (!user) return;
    await logAdminAuditSafe({
      action,
      target_table: "bookings",
      target_id: targetId,
      reason,
      metadata,
    });
  }

  async function saveBooking(payload: Partial<BookingRow>, useOverride: boolean, reason: string) {
    const body = { ...payload, admin_override: useOverride };
    if (useOverride && !reason.trim()) {
      toast.error("Override requires a reason");
      return;
    }
    let id = payload.id ?? null;
    if (payload.id) {
      const { error } = await (supabase.from("bookings") as any).update(body).eq("id", payload.id);
      if (error) return showWriteError(error);
    } else {
      const { data, error } = await (supabase.from("bookings") as any).insert(body).select("id").single();
      if (error) return showWriteError(error);
      id = data?.id ?? null;
    }
    if (useOverride) {
      await logAudit(payload.id ? "booking.update.override" : "booking.create.override", id, reason, { booking: body });
    } else if (payload.id) {
      await logAudit("booking.update", id, "", { booking: body });
    } else {
      await logAudit("booking.create", id, "", { booking: body });
    }
    toast.success("Booking saved");
    setEditing(null);
    setOverrideReason("");
    void loadAll();
  }

  const [cancelTarget, setCancelTarget] = useState<BookingRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  const [recordRefund, setRecordRefund] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BookingRow | null>(null);
  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  function bookingIsPaid(b: BookingRow): boolean {
    return b.payment_status === "completed" || b.payment_status === "paid";
  }
  function bookingTotal(b: BookingRow): number {
    return Number(b.total_amount ?? 0) + Number(b.overage_charge ?? 0);
  }

  function cancelBooking(b: BookingRow) {
    setCancelReason("");
    setRecordRefund(bookingIsPaid(b));
    setCancelTarget(b);
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const { error, data } = await supabase
        .from("bookings")
        .update({ status: "cancelled", cancellation_reason: cancelReason })
        .eq("id", cancelTarget.id)
        .select("id");
      if (error) {
        console.error("cancelBooking error", error);
        showWriteError(error, "Failed to cancel booking");
        return;
      }
      if (!data || data.length === 0) {
        toast.error("No booking was updated (permission denied?)");
        return;
      }

      // Record a booking-credit ledger entry when the booking had money attached.
      // This is in-account credit, NOT a card refund — the customer can use
      // it toward a future booking.
      if (recordRefund && bookingIsPaid(cancelTarget) && bookingTotal(cancelTarget) > 0) {
        const refundAmount = -bookingTotal(cancelTarget);
        const { error: billErr } = await (supabase.from("billing") as any).insert({
          user_id: cancelTarget.user_id,
          booking_id: cancelTarget.id,
          type: "refund",
          amount: refundAmount,
          status: "completed",
          description: `Booking credit from cancelled booking: ${cancelTarget.title}`,
        });
        if (billErr) {
          console.warn("Failed to write booking-credit billing row", billErr);
          toast.warning("Booking cancelled, but credit ledger entry failed: " + billErr.message);
        } else {
          toast.success(`Booking cancelled · $${Math.abs(refundAmount).toFixed(2)} credit issued to member`);
        }
      } else {
        toast.success("Booking cancelled");
      }

      await logAudit("booking.cancel", cancelTarget.id, cancelReason, {
        booking: cancelTarget,
        refund_recorded: recordRefund && bookingIsPaid(cancelTarget),
      });
      setCancelTarget(null);
      setCancelReason("");
      setRecordRefund(false);
      void loadAll();
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message ?? "Unexpected error");
    } finally {
      setCancelBusy(false);
    }
  }

  function deleteBooking(b: BookingRow) {
    setDeleteAcknowledged(false);
    setDeleteTarget(b);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    if (bookingIsPaid(deleteTarget) && !deleteAcknowledged) {
      toast.error("Acknowledge external refund handling before deleting a paid booking.");
      return;
    }
    setDeleteBusy(true);
    const { error } = await supabase.from("bookings").delete().eq("id", deleteTarget.id);
    setDeleteBusy(false);
    if (error) {
      showWriteError(error);
      return;
    }
    await logAudit("booking.delete", deleteTarget.id, "", { booking: deleteTarget, was_paid: bookingIsPaid(deleteTarget) });
    toast.success("Booking deleted");
    setDeleteTarget(null);
    void loadAll();
  }

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading bookings…</div>;

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 mb-4">
        <div className="relative flex-1 sm:min-w-[220px] w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, member name, email…"
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
          <select value={filterSpace} onChange={(e) => setFilterSpace(e.target.value)} className="text-sm border border-slate-200 rounded-lg px-3 py-2 min-w-0">
            <option value="all">All spaces</option>
            {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={filterUser} onChange={(e) => setFilterUser(e.target.value)} className="text-sm border border-slate-200 rounded-lg px-3 py-2 min-w-0">
            <option value="all">All users</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{`${p.first_name} ${p.last_name}`.trim() || p.email}</option>)}
          </select>
          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="text-sm border border-slate-200 rounded-lg px-3 py-2 min-w-0 col-span-2 sm:col-span-1">
            <option value="all">All types</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <select
          value={`${sortKey}:${sortDir}`}
          onChange={(e) => { const [k, d] = e.target.value.split(":"); setSortKey(k as typeof sortKey); setSortDir(d as "asc" | "desc"); }}
          className="text-sm border border-slate-200 rounded-lg px-3 py-2 sm:hidden"
        >
          <option value="start_time:desc">Newest first</option>
          <option value="start_time:asc">Oldest first</option>
          <option value="title:asc">Title A→Z</option>
          <option value="user:asc">User A→Z</option>
          <option value="status:asc">Status</option>
        </select>
        <button
          onClick={() => setEditing({ status: "confirmed", privacy_mode: "shared", attendees: 1 })}
          className="sm:ml-auto inline-flex items-center justify-center gap-1.5 text-sm bg-[#ea580c] text-white rounded-lg px-3 py-2 hover:bg-[#c2410c]"
        >
          <Plus className="h-4 w-4" /> New booking
        </button>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="hidden md:grid grid-cols-12 px-4 py-3 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          <SortHeader className="col-span-3" label="User · Title" k="title" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
          <div className="col-span-2">Space</div>
          <div className="col-span-2">Type / Blocks</div>
          <SortHeader className="col-span-2" label="When" k="start_time" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
          <SortHeader className="col-span-1" label="Status" k="status" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
          <div className="col-span-2 text-right">Actions</div>
        </div>
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No bookings match.</div>
        ) : (
          pageRows.map((b) => {
            const p = profileById[b.user_id];
            const sp = spaceById[b.space_id];
            const blockedSpaces = b.booking_type_id ? blocksByType[b.booking_type_id] ?? [] : [];
            const typeName = types.find((t) => t.id === b.booking_type_id)?.name;
            const userLabel = p ? `${p.first_name} ${p.last_name}`.trim() || p.email : b.user_id.slice(0, 8);
            const statusBadge = (
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] border ${
                b.status === "confirmed" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : b.status === "cancelled" ? "bg-rose-50 text-rose-700 border-rose-200"
                : "bg-slate-100 text-slate-600 border-slate-200"
              }`}>{b.status}</span>
            );
            const actions = (
              <>
                <button onClick={() => setEditing(b)} className="p-1.5 rounded-md hover:bg-slate-100" title="Edit"><Pencil className="h-4 w-4 text-slate-600" /></button>
                {b.status !== "cancelled" && (
                  <button onClick={() => cancelBooking(b)} className="text-xs px-2 py-1 rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50">Cancel</button>
                )}
                <button onClick={() => deleteBooking(b)} className="p-1.5 rounded-md hover:bg-rose-50" title="Delete"><Trash2 className="h-4 w-4 text-rose-600" /></button>
              </>
            );
            return (
              <div key={b.id} className="border-t border-slate-100">
                {/* Desktop row */}
                <div className="hidden md:grid grid-cols-12 px-4 py-3 items-center text-sm">
                  <div className="col-span-3">
                    <div className="font-semibold text-[#0f172a]">{b.title}</div>
                    <div className="text-xs text-slate-500 truncate">{userLabel}</div>
                  </div>
                  <div className="col-span-2 text-xs">{sp?.name ?? b.space_id}</div>
                  <div className="col-span-2 text-xs">
                    {typeName ?? <span className="text-slate-400">—</span>}
                    {blockedSpaces.length > 0 && (
                      <div className="text-[10px] text-slate-500">
                        blocks: {blockedSpaces.map((id) => spaceById[id]?.name ?? id).join(", ")}
                      </div>
                    )}
                  </div>
                  <div className="col-span-2 text-xs">
                    {fmt(b.start_time)}<br />
                    <span className="text-slate-500">→ {fmt(b.end_time)}</span>
                  </div>
                  <div className="col-span-1">
                    {statusBadge}
                    {b.admin_override && (
                      <span className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px]">
                        <ShieldAlert className="h-2.5 w-2.5" /> override
                      </span>
                    )}
                  </div>
                  <div className="col-span-2 flex items-center gap-1.5 justify-end">{actions}</div>
                </div>
                {/* Mobile card */}
                <div className="md:hidden p-3 text-sm space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0f172a] truncate">{b.title}</div>
                      <div className="text-xs text-slate-500 truncate">{userLabel}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {statusBadge}
                      {b.admin_override && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px]">
                          <ShieldAlert className="h-2.5 w-2.5" /> override
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                    <div><span className="text-slate-400">Space:</span> {sp?.name ?? b.space_id}</div>
                    <div><span className="text-slate-400">Type:</span> {typeName ?? "—"}</div>
                    <div className="col-span-2"><span className="text-slate-400">When:</span> {fmt(b.start_time)} → {fmt(b.end_time)}</div>
                    {blockedSpaces.length > 0 && (
                      <div className="col-span-2 text-[10px] text-slate-500">
                        blocks: {blockedSpaces.map((id) => spaceById[id]?.name ?? id).join(", ")}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 justify-end pt-1">{actions}</div>
                </div>
              </div>
            );
          })
        )}
        {filtered.length > 0 && (
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-100 text-xs text-slate-500">
            <div className="hidden sm:block">
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of {filtered.length}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="inline-flex items-center gap-1 border border-slate-200 rounded-md px-2 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <span>Page {page} / {totalPages}</span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="inline-flex items-center gap-1 border border-slate-200 rounded-md px-2 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {editing && (
        <BookingEditor
          initial={editing}
          spaces={spaces}
          types={types}
          profiles={profiles}
          overrideReason={overrideReason}
          setOverrideReason={setOverrideReason}
          onClose={() => { setEditing(null); setOverrideReason(""); }}
          onSave={saveBooking}
        />
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !cancelBusy && setCancelTarget(null)}>
          <div className="bg-card rounded-lg shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold mb-2">Cancel booking</h3>
            <p className="text-sm text-muted-foreground mb-3">{cancelTarget.title}</p>

            <div className="rounded-md border bg-muted/40 p-3 mb-3 text-xs space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">Status</span><span className="font-medium">{cancelTarget.status}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Payment</span><span className="font-medium">{cancelTarget.payment_status ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Amount</span><span className="font-medium">${bookingTotal(cancelTarget).toFixed(2)}</span></div>
              <div className="mt-1 text-muted-foreground">
                {cancelTarget.status === "confirmed"
                  ? "Membership hours will be restored automatically. If paid, the amount becomes in-account booking credit — no card refund is sent."
                  : "No hours were consumed — slot will be released."}
              </div>
            </div>

            {bookingIsPaid(cancelTarget) && bookingTotal(cancelTarget) > 0 && (
              <label className="flex items-start gap-2 text-sm mb-3 p-2 rounded-md border border-violet-200 bg-violet-50">
                <input
                  type="checkbox"
                  checked={recordRefund}
                  onChange={(e) => setRecordRefund(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium text-violet-900">Issue ${bookingTotal(cancelTarget).toFixed(2)} booking credit (no card refund)</span>
                  <span className="block text-xs text-violet-800">Logs an in-account credit the member can apply to a future booking. The original payment stays completed and no money is returned to their card.</span>
                </span>
              </label>
            )}

            <label className="text-xs text-muted-foreground">Reason (logged)</label>
            <textarea
              className="w-full mt-1 border rounded-md px-3 py-2 text-sm bg-background"
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              autoFocus
            />
            <div className="flex justify-end gap-2 mt-4">
              <button
                disabled={cancelBusy}
                onClick={() => setCancelTarget(null)}
                className="px-3 py-1.5 text-sm rounded-md border"
              >Keep booking</button>
              <button
                disabled={cancelBusy}
                onClick={() => void confirmCancel()}
                className="px-3 py-1.5 text-sm rounded-md bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
              >{cancelBusy ? "Cancelling…" : "Confirm cancel"}</button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !deleteBusy && setDeleteTarget(null)}>
          <div className="bg-card rounded-lg shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold mb-1 flex items-center gap-2 text-rose-700">
              <Trash2 className="h-4 w-4" /> Permanently delete booking?
            </h3>
            <p className="text-sm text-muted-foreground mb-3">{deleteTarget.title}</p>

            <div className="rounded-md border bg-muted/40 p-3 mb-3 text-xs space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">Status</span><span className="font-medium">{deleteTarget.status}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Payment</span><span className="font-medium">{deleteTarget.payment_status ?? "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Amount</span><span className="font-medium">${bookingTotal(deleteTarget).toFixed(2)}</span></div>
            </div>

            {bookingIsPaid(deleteTarget) && bookingTotal(deleteTarget) > 0 ? (
              <div className="space-y-2 mb-3">
                <div className="rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>This booking has a completed payment. Deleting removes all history and audit trail. <b>Cancel</b> instead to preserve the record and refund ledger.</span>
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={deleteAcknowledged}
                    onChange={(e) => setDeleteAcknowledged(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-rose-900">I have already refunded this payment externally and accept loss of history.</span>
                </label>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground mb-3">No payment recorded — safe to delete.</p>
            )}

            <div className="flex justify-end gap-2 mt-2">
              <button
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 text-sm rounded-md border"
              >Keep booking</button>
              <button
                disabled={deleteBusy || (bookingIsPaid(deleteTarget) && bookingTotal(deleteTarget) > 0 && !deleteAcknowledged)}
                onClick={() => void confirmDelete()}
                className="px-3 py-1.5 text-sm rounded-md bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
              >{deleteBusy ? "Deleting…" : "Permanently delete"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function BookingEditor({
  initial, spaces, types, profiles, overrideReason, setOverrideReason, onClose, onSave,
}: {
  initial: Partial<BookingRow>;
  spaces: SpaceRow[];
  types: BookingTypeRow[];
  profiles: ProfileLite[];
  overrideReason: string;
  setOverrideReason: (v: string) => void;
  onClose: () => void;
  onSave: (b: Partial<BookingRow>, useOverride: boolean, reason: string) => void;
}) {
  const [form, setForm] = useState<Partial<BookingRow>>({
    user_id: initial.user_id ?? profiles[0]?.id ?? "",
    space_id: initial.space_id ?? spaces[0]?.id ?? "",
    title: initial.title ?? "",
    description: initial.description ?? "",
    start_time: initial.start_time ?? new Date().toISOString(),
    end_time: initial.end_time ?? new Date(Date.now() + 3600000).toISOString(),
    status: initial.status ?? "confirmed",
    privacy_mode: initial.privacy_mode ?? "shared",
    attendees: initial.attendees ?? 1,
    booking_type_id: initial.booking_type_id ?? null,
    id: initial.id,
  });
  const [override, setOverride] = useState<boolean>(initial.admin_override ?? false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <h3 className="text-lg font-semibold">{form.id ? "Edit booking" : "New booking"}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <Field label="User">
            <select className="input" value={form.user_id} onChange={(e) => setForm({ ...form, user_id: e.target.value })}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{`${p.first_name} ${p.last_name}`.trim() || p.email}</option>)}
            </select>
          </Field>
          <Field label="Space">
            <select className="input" value={form.space_id} onChange={(e) => setForm({ ...form, space_id: e.target.value })}>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}{!s.is_bookable ? " (admin only)" : ""}</option>)}
            </select>
          </Field>
          <Field label="Title" full>
            <input className="input" value={form.title ?? ""} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <Field label="Start">
            <input type="datetime-local" className="input" value={toLocalInput(form.start_time as string)} onChange={(e) => setForm({ ...form, start_time: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label="End">
            <input type="datetime-local" className="input" value={toLocalInput(form.end_time as string)} onChange={(e) => setForm({ ...form, end_time: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label="Booking type">
            <select className="input" value={form.booking_type_id ?? ""} onChange={(e) => setForm({ ...form, booking_type_id: e.target.value || null })}>
              <option value="">— None —</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label="Privacy">
            <select className="input" value={form.privacy_mode} onChange={(e) => setForm({ ...form, privacy_mode: e.target.value })}>
              <option value="shared">Shared</option>
              <option value="full">Full</option>
            </select>
          </Field>
          <Field label="Attendees">
            <input type="number" min={1} className="input" value={form.attendees ?? 1} onChange={(e) => setForm({ ...form, attendees: Number(e.target.value) })} />
          </Field>
          <Field label="Status">
            <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="confirmed">Confirmed</option>
              <option value="cancelled">Cancelled</option>
              <option value="completed">Completed</option>
            </select>
          </Field>
          <Field label="Description" full>
            <textarea className="input" rows={2} value={form.description ?? ""} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>

        <div className="mt-4 p-3 rounded-lg border border-amber-200 bg-amber-50">
          <label className="flex items-center gap-2 text-sm font-medium text-amber-900">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
            <ShieldAlert className="h-4 w-4" /> Admin override (bypass conflict & restriction checks)
          </label>
          {override && (
            <textarea
              className="input mt-2"
              rows={2}
              placeholder="Reason for override (required, will be logged)"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
            />
          )}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm">Cancel</button>
          <button
            onClick={() => onSave(form, override, overrideReason)}
            className="px-4 py-2 rounded-lg bg-[#ea580c] text-white text-sm"
          >Save</button>
        </div>
        <style>{`.input{width:100%;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;font-size:13px;background:white}`}</style>
      </div>
    </div>
  );
}

function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={full ? "col-span-2" : ""}>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

// ===================================================================
// Spaces management
// ===================================================================
export function SpacesAdminTab() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<SpaceRow> | null>(null);

  async function load() {
    setLoading(true);
    const { data } = await supabase.from("spaces").select("*").eq("business_id", tenantId).order("display_order");
    setSpaces((data as SpaceRow[]) ?? []);
    setLoading(false);
  }
  useEffect(() => { void load(); }, [tenantId]);

  // Lock body scroll and close on Escape while modal is open
  useEffect(() => {
    if (!editing) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setEditing(null); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [editing]);


  async function save(s: Partial<SpaceRow>) {
    if (!s.name) return toast.error("Name is required");
    if (s.parent_space_id && s.parent_space_id === s.id) {
      return toast.error("A space cannot be its own parent");
    }

    const slugify = (v: string) =>
      v
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "space";
    const randSuffix = () => Math.random().toString(36).slice(2, 7);

    const existing = s.id ? spaces.find((x) => x.id === s.id) : undefined;

    // For NEW spaces, always generate a unique id per business so multiple
    // spaces can coexist and slugs don't collide across businesses.
    let id = (s.id ?? "").trim();
    if (!existing) {
      const base = id || slugify(s.name);
      id = `${base}-${randSuffix()}`;
    }

    const payload = {
      id,
      name: s.name,
      description: s.description ?? null,
      capacity: s.capacity ?? 1,
      is_active: s.is_active ?? true,
      is_bookable: s.is_bookable ?? true,
      type: s.type ?? "office",
      base_hourly_rate: s.base_hourly_rate ?? 0,
      allows_collaborative: s.allows_collaborative ?? false,
      display_order: s.display_order ?? 0,
      parent_space_id: s.parent_space_id || null,
      is_container: s.is_container ?? false,
      business_id: tenantId,
    };

    // Retry insert once with a fresh suffix if the globally-unique id collides
    // with a space in another business.
    let error: { code?: string; message: string } | null = null;
    if (existing) {
      const res = await (supabase.from("spaces") as any).update(payload).eq("id", id);
      error = res.error;
    } else {
      let res = await (supabase.from("spaces") as any).insert(payload);
      if (res.error && (res.error.code === "23505" || /duplicate key/i.test(res.error.message))) {
        payload.id = `${slugify(s.name)}-${randSuffix()}-${randSuffix()}`;
        res = await (supabase.from("spaces") as any).insert(payload);
      }
      error = res.error;
    }
    if (error) return showWriteError(error);
    if (user) {
      await logAdminAuditSafe({
        action: existing ? "space.update" : "space.create",
        target_table: "spaces",
        target_id: payload.id,
        metadata: payload,
      });
    }
    toast.success("Space saved");
    setEditing(null);
    void load();
  }

  async function toggleBookable(s: SpaceRow) {
    const { error } = await supabase.from("spaces").update({ is_bookable: !s.is_bookable }).eq("id", s.id);
    if (error) return showWriteError(error);
    if (user) {
      await logAdminAuditSafe({
        action: "space.toggle_bookable",
        target_table: "spaces",
        target_id: s.id,
        metadata: { is_bookable: !s.is_bookable },
      });
    }
    void load();
  }

  async function removeSpace(s: SpaceRow) {
    if (!confirm(`Delete space "${s.name}"? This cannot be undone.`)) return;
    const children = spaces.filter((x) => x.parent_space_id === s.id);
    if (children.length > 0) {
      return toast.error(`Cannot delete: ${children.length} child space(s) reference this. Remove or reparent them first.`);
    }
    const { error } = await supabase.from("spaces").delete().eq("id", s.id).eq("business_id", tenantId);
    if (error) return showWriteError(error);
    if (user) {
      await logAdminAuditSafe({
        action: "space.delete",
        target_table: "spaces",
        target_id: s.id,
        metadata: { name: s.name },
      });
    }
    toast.success("Space deleted");
    void load();
  }

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading spaces…</div>;

  return (
    <div>
      <div className="flex justify-between mb-4">
        <p className="text-sm text-slate-500">Manage all spaces. Toggle <em>Bookable</em> to hide a space from members while still enforcing it.</p>
        <button
          onClick={() => setEditing({ id: "", name: "", capacity: 1, is_active: true, is_bookable: true, type: "office", base_hourly_rate: 0, display_order: 0, allows_collaborative: false })}
          className="inline-flex items-center gap-1.5 text-sm bg-[#ea580c] text-white rounded-lg px-3 py-2 hover:bg-[#c2410c]"
        ><Plus className="h-4 w-4" /> New space</button>
      </div>
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="grid grid-cols-12 px-4 py-3 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          <div className="col-span-3">Space</div>
          <div className="col-span-3">Description</div>
          <div className="col-span-1">Capacity</div>
          <div className="col-span-1">Type</div>
          <div className="col-span-2">Flags</div>
          <div className="col-span-2 text-right">Actions</div>
        </div>
        {spaces.map((s) => {
          const parent = s.parent_space_id ? spaces.find((x) => x.id === s.parent_space_id) : null;
          const children = spaces.filter((x) => x.parent_space_id === s.id);
          return (
            <div key={s.id} className="grid grid-cols-12 px-4 py-3 border-t border-slate-100 items-center text-sm">
              <div className="col-span-3">
                <div className="font-semibold text-[#0f172a] flex items-center gap-1.5">
                  {parent && <span className="text-slate-300">↳</span>}
                  {s.name}
                  {s.is_container && <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">Container</span>}
                </div>
                <div className="text-xs text-slate-500">
                  {s.id}
                  {parent && <span className="ml-1">· inside <span className="font-medium">{parent.name}</span></span>}
                  {children.length > 0 && <span className="ml-1">· contains {children.length}</span>}
                </div>
              </div>
              <div className="col-span-3 text-xs text-slate-600">{s.description ?? "—"}</div>
              <div className="col-span-1 text-xs">{s.capacity}</div>
              <div className="col-span-1 text-xs">{s.type}</div>
              <div className="col-span-2 flex flex-wrap gap-1">
                <span className={`text-[10px] px-1.5 py-0.5 rounded border ${s.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>{s.is_active ? "active" : "inactive"}</span>
                <button onClick={() => toggleBookable(s)} className={`text-[10px] px-1.5 py-0.5 rounded border ${s.is_bookable ? "bg-blue-50 text-blue-700 border-blue-200" : "bg-amber-50 text-amber-700 border-amber-200"}`}>
                  {s.is_bookable ? "bookable" : "admin-only"}
                </button>
                {s.allows_collaborative && <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200">collab</span>}
              </div>
              <div className="col-span-2 text-right flex justify-end gap-1">
                <button onClick={() => setEditing(s)} className="p-1.5 rounded-md hover:bg-slate-100" title="Edit"><Pencil className="h-4 w-4 text-slate-600" /></button>
                <button onClick={() => removeSpace(s)} className="p-1.5 rounded-md hover:bg-red-50" title="Delete"><Trash2 className="h-4 w-4 text-red-600" /></button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[100] flex items-start sm:items-center justify-center bg-black/50 p-2 sm:p-4 overflow-y-auto" onClick={() => setEditing(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl my-4 p-4 sm:p-6 max-h-[calc(100vh-2rem)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <h3 className="text-lg font-semibold">{spaces.find((x) => x.id === editing.id) ? "Edit space" : "New space"}</h3>
              <button onClick={() => setEditing(null)}><X className="h-5 w-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">

              <Field label="ID (slug — optional, auto-generated)"><input className="input" placeholder="auto from name" value={editing.id ?? ""} disabled={!!spaces.find((x) => x.id === editing.id)} onChange={(e) => setEditing({ ...editing, id: e.target.value })} /></Field>
              <Field label="Name"><input className="input" autoFocus value={editing.name ?? ""} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
              <Field label="Description" full><textarea className="input" rows={2} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
              <Field label="Capacity"><input type="number" className="input" value={editing.capacity ?? 1} onChange={(e) => setEditing({ ...editing, capacity: Number(e.target.value) })} /></Field>
              <Field label="Type">
                <select className="input" value={editing.type ?? "office"} onChange={(e) => setEditing({ ...editing, type: e.target.value })}>
                  <option value="office">office</option>
                  <option value="studio">studio</option>
                  <option value="lounge">lounge</option>
                  <option value="other">other</option>
                </select>
              </Field>
              <Field label="Hourly rate"><input type="number" className="input" value={editing.base_hourly_rate ?? 0} onChange={(e) => setEditing({ ...editing, base_hourly_rate: Number(e.target.value) })} /></Field>
              <Field label="Display order"><input type="number" className="input" value={editing.display_order ?? 0} onChange={(e) => setEditing({ ...editing, display_order: Number(e.target.value) })} /></Field>
              <Field label="Parent space (groups inside this one)">
                <select
                  className="input"
                  value={editing.parent_space_id ?? ""}
                  onChange={(e) => setEditing({ ...editing, parent_space_id: e.target.value || null })}
                >
                  <option value="">— none (top-level) —</option>
                  {spaces
                    .filter((x) => x.is_container && x.id !== editing.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                </select>
              </Field>
              <Field label="Hierarchy">
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={editing.is_container ?? false}
                    onChange={(e) => setEditing({ ...editing, is_container: e.target.checked })}
                  />
                  Container (can hold child spaces)
                </label>
              </Field>
              <Field label="Flags" full>
                <div className="flex gap-4 text-xs">
                  <label className="flex items-center gap-1"><input type="checkbox" checked={editing.is_active ?? true} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} /> Active</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={editing.is_bookable ?? true} onChange={(e) => setEditing({ ...editing, is_bookable: e.target.checked })} /> Bookable by users</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={editing.allows_collaborative ?? false} onChange={(e) => setEditing({ ...editing, allows_collaborative: e.target.checked })} /> Allows collaborative</label>
                </div>
              </Field>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setEditing(null)} className="px-4 py-2 rounded-lg border border-slate-200 text-sm">Cancel</button>
              <button onClick={() => save(editing)} className="px-4 py-2 rounded-lg bg-[#ea580c] text-white text-sm">Save</button>
            </div>
            <style>{`.input{width:100%;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;font-size:13px;background:white}`}</style>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

// ===================================================================
// Audit log — human-readable activity timeline
// ===================================================================
type BookingLite = {
  id: string;
  space_id: string | null;
  booking_type_id: string | null;
  start_time: string | null;
  end_time: string | null;
  title: string | null;
};
type SpaceLite = { id: string; name: string };
type BookingTypeLite = { id: string; name: string };

const timeOnly = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
const dateHeader = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const dateKey = (iso: string) => new Date(iso).toDateString();
const fmtRange = (start?: string | null, end?: string | null) => {
  if (!start) return "";
  const s = new Date(start);
  const e = end ? new Date(end) : null;
  const datePart = s.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const sT = s.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
  const eT = e ? e.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true }) : "";
  return eT ? `${datePart}, ${sT} → ${eT}` : `${datePart}, ${sT}`;
};

function MemberLink({ userId, name }: { userId: string; name: string }) {
  return (
    <Link
      to="/dashboard"
      search={{ tab: "members", member: userId }}
      className="text-blue-600 hover:text-blue-700 underline underline-offset-2"
    >
      {name}
    </Link>
  );
}

function highlightName(text: string, userId: string | null, name: string) {
  if (!userId || !name || !text.includes(name)) return text;
  const parts = text.split(name);
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && <MemberLink userId={userId} name={name} />}
        </span>
      ))}
    </>
  );
}


type Section = { label: string; items?: string[] };

type TimelineEntry = {
  id: string;
  created_at: string;
  actorIsAdmin: boolean;
  headline: string;
  sections: Section[];
  kind: "booking" | "membership" | "payment" | "approval" | "system";
  raw: AuditRow;
  subjectUserId: string | null;
  subjectName: string;
  bookingId: string | null;
  spaceId: string | null;
  paymentOutcome: "success" | "failed" | null;
  approvalState: "pending" | "approved" | "rejected" | null;
};



type Descriptor = { headline: string; sections: Section[]; kind: TimelineEntry["kind"]; actorIsAdmin: boolean };

function describeAuditRow(
  r: AuditRow,
  nameFor: (id: string | null | undefined) => string,
  spaceFor: (id: string | null | undefined) => string,
  bookingFor: (id: string | null) => BookingLite | undefined,
  typeNameFor: (id: string | null | undefined) => string,
  blocksFor: (bookingTypeId: string | null | undefined) => string[],
): Descriptor {
  const meta = (r.metadata ?? {}) as Record<string, unknown>;
  const userId = (meta.user_id as string | undefined) ?? null;
  const subject = nameFor(userId) || nameFor(r.admin_id) || "Member";
  const adminName = r.admin_id ? (nameFor(r.admin_id) || "Admin") : "System";
  const actingAsAdmin = !!r.admin_id && (!userId || r.admin_id !== userId);

  const booking = bookingFor(r.target_table === "bookings" ? r.target_id : null);
  // Real space / booking-type resolution
  const metaTypeId = (meta.booking_type_id as string | undefined) ?? null;
  const metaSpaceId = (meta.space_id as string | undefined) ?? null;
  const typeId = metaTypeId ?? booking?.booking_type_id ?? null;
  const spaceId = metaSpaceId ?? booking?.space_id ?? null;
  const typeName = typeNameFor(typeId);
  const spaceName = spaceFor(spaceId);
  const realSpaceLabel = typeName || spaceName || "—";
  const blockedNames = blocksFor(typeId);

  const spaceBullet = `Space: ${realSpaceLabel}`;
  const blocksBullet = blockedNames.length ? `Blocks: ${blockedNames.join(", ")}` : "";

  const moneyOld = (meta.old_total as number | undefined) ?? 0;
  const moneyNew = (meta.new_total as number | undefined) ?? 0;
  const amount = (meta.amount as number | undefined) ?? (meta.total_amount as number | undefined);

  const bookingStatus = String(meta.new_status ?? meta.status ?? booking ? (meta.status ?? "") : "") || "—";
  const whenRange = booking?.start_time ? fmtRange(booking.start_time, booking.end_time) : "";

  switch (r.action) {
    case "booking_created": {
      const headline = actingAsAdmin
        ? `Admin created ${subject} booking`
        : `${subject} created booking`;
      const sections: Section[] = [
        { label: `Booking Type: ${realSpaceLabel}` },
        { label: `Member Type: ${meta.membership_type ?? "—"}` },
      ];
      if (blockedNames.length) sections.push({ label: "Blocks:", items: blockedNames });
      sections.push({ label: `Price: $${Number(meta.total_amount ?? 0).toFixed(2)}` });
      if (whenRange) sections.push({ label: whenRange });
      sections.push({ label: `Status: ${meta.status ?? "confirmed"}` });
      return { actorIsAdmin: actingAsAdmin, kind: "booking", headline, sections };
    }
    case "booking_short_notice_flagged": {
      const sections: Section[] = [
        { label: `Booking Type: ${realSpaceLabel}` },
        { label: "Admin Approval Required" },
        { label: "(Inside 48-hour window)" },
      ];
      if (whenRange) sections.push({ label: "Requested Time:", items: [whenRange] });
      sections.push({ label: "Status: Pending Approval" });
      return {
        actorIsAdmin: false, kind: "approval",
        headline: `${subject} triggered short-notice booking`,
        sections,
      };
    }
    case "booking_admin_approved": {
      const sections: Section[] = [
        { label: `Booking Type: ${realSpaceLabel}` },
      ];
      if (whenRange) sections.push({ label: "Requested Time:", items: [whenRange] });
      if (r.reason) sections.push({ label: `Reason: ${r.reason}` });
      sections.push({ label: "Status: Approved" });
      return {
        actorIsAdmin: true, kind: "approval",
        headline: `Admin approved ${subject} booking`,
        sections,
      };
    }
    case "booking_admin_denied": {
      const sections: Section[] = [
        { label: `Booking Type: ${realSpaceLabel}` },
      ];
      if (whenRange) sections.push({ label: "Requested Time:", items: [whenRange] });
      if (r.reason) sections.push({ label: `Reason: ${r.reason}` });
      sections.push({ label: "Status: Rejected" });
      return {
        actorIsAdmin: true, kind: "approval",
        headline: `Admin rejected ${subject} booking`,
        sections,
      };
    }
    case "booking_status_changed": {
      const ns = String(meta.new_status ?? "");
      if (ns === "confirmed") {
        const sections: Section[] = [
          { label: `Booking Type: ${realSpaceLabel}` },
        ];
        if (whenRange) sections.push({ label: whenRange });
        if (blockedNames.length) sections.push({ label: "Blocks:", items: blockedNames });
        sections.push({ label: "Status: Confirmed" });
        return {
          actorIsAdmin: false, kind: "booking",
          headline: `${subject} booking confirmed`,
          sections,
        };
      }
      if (ns === "cancelled" || ns === "refunded") {
        const sections: Section[] = [{ label: `Booking Type: ${realSpaceLabel}` }];
        if (r.reason) sections.push({ label: `Reason: ${r.reason}` });
        sections.push({ label: `Status: ${ns === "cancelled" ? "Cancelled" : "Refunded"}` });
        return {
          actorIsAdmin: false, kind: "booking",
          headline: `${subject} booking ${ns}`,
          sections,
        };
      }
      return {
        actorIsAdmin: false, kind: "booking",
        headline: `${subject} booking status updated`,
        sections: [
          { label: `Booking Type: ${realSpaceLabel}` },
          { label: `Previous Status: ${meta.old_status ?? "—"}` },
          { label: `Status: ${ns || "—"}` },
        ],
      };
    }
    case "booking_pricing_recalculated":
      return {
        actorIsAdmin: false, kind: "booking",
        headline: `${subject} booking pricing recalculated`,
        sections: [
          { label: `Previous Price: $${Number(moneyOld).toFixed(2)}` },
          { label: `New Price: $${Number(moneyNew).toFixed(2)}` },
          { label: "Status: Updated" },
        ],
      };
    case "payment_attempt_succeeded":
      return {
        actorIsAdmin: false, kind: "payment",
        headline: `${subject} payment attempted`,
        sections: [
          { label: "Stripe Status: Success" },
          ...(amount != null ? [{ label: `Amount: $${Number(amount).toFixed(2)}` }] : []),
          { label: "Status: Complete" },
        ],
      };
    case "payment_attempt_failed":
      return {
        actorIsAdmin: false, kind: "payment",
        headline: `${subject} payment attempted`,
        sections: [
          { label: "Stripe Status: Failure" },
          ...(amount != null ? [{ label: `Amount: $${Number(amount).toFixed(2)}` }] : []),
          { label: "Status: Failed" },
        ],
      };
    case "booking_payment_status_changed": {
      const np = String(meta.new_payment_status ?? "pending");
      const status = np === "paid" ? "Success" : np === "failed" ? "Failure" : "Pending";
      return {
        actorIsAdmin: false, kind: "payment",
        headline: `${subject} payment attempted`,
        sections: [
          { label: `Stripe Status: ${status}` },
          { label: `Status: ${np === "paid" ? "Complete" : np === "failed" ? "Failed" : "Pending"}` },
        ],
      };
    }
    case "membership_changed":
      return {
        actorIsAdmin: actingAsAdmin, kind: "membership",
        headline: `${subject} membership changed`,
        sections: [
          { label: "Member:", items: [subject] },
          { label: "Old Membership:", items: [String(meta.old_type ?? "—")] },
          { label: "New Membership:", items: [String(meta.new_type ?? "—")] },
          { label: "Changed By:", items: [adminName] },
          { label: "Status: Complete" },
        ],
      };
    case "membership_status_changed":
      return {
        actorIsAdmin: actingAsAdmin, kind: "membership",
        headline: `${subject} membership status changed`,
        sections: [
          { label: "Member:", items: [subject] },
          { label: "Old Status:", items: [String(meta.old_status ?? "—")] },
          { label: "New Status:", items: [String(meta.new_status ?? "—")] },
          { label: "Changed By:", items: [adminName] },
          { label: "Status: Complete" },
        ],
      };
    default: {
      const verb = r.action
        .replace(/^booking[._]/, "")
        .replace(/^payment[._]/, "")
        .replace(/[._]/g, " ")
        .trim();
      const headline = actingAsAdmin && verb
        ? `Admin ${verb} for ${subject}`
        : `${subject} ${verb || "activity"}`;
      const sections: Section[] = [];
      if (r.reason) sections.push({ label: r.reason });
      sections.push({ label: "Status: Complete" });
      // Suppress unused warning
      void bookingStatus;
      return {
        actorIsAdmin: actingAsAdmin || !!r.admin_id,
        kind: "system",
        headline,
        sections,
      };
    }
  }
}



function buildTimelineEntry(
  r: AuditRow,
  nameFor: (id: string | null | undefined) => string,
  spaceFor: (id: string | null | undefined) => string,
  bookingFor: (id: string | null) => BookingLite | undefined,
  typeNameFor: (id: string | null | undefined) => string,
  blocksFor: (bookingTypeId: string | null | undefined) => string[],
): TimelineEntry {
  let d: Descriptor;
  try {
    d = describeAuditRow(r, nameFor, spaceFor, bookingFor, typeNameFor, blocksFor);
  } catch (err) {
    console.error("[audit_log_fail] format", err, r);
    d = {
      actorIsAdmin: !!r.admin_id,
      kind: "system",
      headline: r.action.replace(/_/g, " "),
      sections: r.reason ? [{ label: r.reason }] : [],
    };
  }
  const meta = (r.metadata ?? {}) as Record<string, unknown>;
  const subjectUserId = (meta.user_id as string | undefined) ?? r.admin_id ?? null;
  const bookingFromTarget = r.target_table === "bookings" ? r.target_id : null;
  const bookingId = bookingFromTarget ?? ((meta.booking_id as string | undefined) ?? null);
  const bookingRow = bookingFor(bookingId);
  const spaceId = (meta.space_id as string | undefined) ?? bookingRow?.space_id ?? null;
  const paymentOutcome: TimelineEntry["paymentOutcome"] =
    r.action === "payment_attempt_succeeded"
      ? "success"
      : r.action === "payment_attempt_failed"
        ? "failed"
        : r.action === "booking_payment_status_changed"
          ? (String(meta.new_payment_status ?? "") === "paid"
              ? "success"
              : String(meta.new_payment_status ?? "") === "failed"
                ? "failed"
                : null)
          : null;
  const approvalState: TimelineEntry["approvalState"] =
    r.action === "booking_admin_approved"
      ? "approved"
      : r.action === "booking_admin_denied"
        ? "rejected"
        : r.action === "booking_short_notice_flagged"
          ? "pending"
          : null;
  return {
    id: r.id,
    created_at: r.created_at,
    headline: d.headline,
    sections: d.sections,
    kind: d.kind,
    actorIsAdmin: d.actorIsAdmin,
    raw: r,
    subjectUserId,
    subjectName: nameFor(subjectUserId) || "",
    bookingId,
    spaceId,
    paymentOutcome,
    approvalState,
  };
}


const kindStyles: Record<TimelineEntry["kind"], { dot: string; chip: string; label: string }> = {
  booking:    { dot: "bg-blue-500",   chip: "bg-blue-50 text-blue-700",     label: "Booking" },
  membership: { dot: "bg-purple-500", chip: "bg-purple-50 text-purple-700", label: "Membership" },
  payment:    { dot: "bg-emerald-500",chip: "bg-emerald-50 text-emerald-700",label: "Payment" },
  approval:   { dot: "bg-amber-500",  chip: "bg-amber-50 text-amber-700",   label: "Approval" },
  system:     { dot: "bg-slate-400",  chip: "bg-slate-100 text-slate-600",  label: "System" },
};

export function AuditLogTab() {
  const { tenant } = useTenant();
  const tenantId = tenant.business_id;
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileLite[]>([]);
  const [spaces, setSpaces] = useState<SpaceLite[]>([]);
  const [bookings, setBookings] = useState<BookingLite[]>([]);
  const [bookingTypes, setBookingTypes] = useState<BookingTypeLite[]>([]);
  const [typeBlocks, setTypeBlocks] = useState<BookingTypeBlock[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [a, p, s, bt, tb] = await Promise.all([
          supabase.from("admin_audit_log").select("*").order("created_at", { ascending: false }).limit(500),
          supabase.from("profiles").select("id,first_name,last_name,email").eq("business_id", tenantId),
          supabase.from("spaces").select("id,name").eq("business_id", tenantId),
          supabase.from("booking_types").select("id,name"),
          supabase.from("booking_type_blocks").select("booking_type_id,space_id"),
        ]);
        const tenantProfiles = (p.data as ProfileLite[]) ?? [];
        const tenantProfileIds = new Set(tenantProfiles.map((x) => x.id));
        const allAudit = (a.data as AuditRow[]) ?? [];
        // Only show audit entries written by admins that belong to the current business.
        const auditRows = allAudit.filter((r) => r.admin_id && tenantProfileIds.has(r.admin_id)).slice(0, 200);
        setRows(auditRows);
        setProfiles(tenantProfiles);
        setSpaces((s.data as SpaceLite[]) ?? []);
        setBookingTypes((bt.data as BookingTypeLite[]) ?? []);
        setTypeBlocks((tb.data as BookingTypeBlock[]) ?? []);

        const bookingIds = Array.from(
          new Set(auditRows.filter((r) => r.target_table === "bookings" && r.target_id).map((r) => r.target_id as string)),
        );
        if (bookingIds.length) {
          const { data: bData } = await supabase
            .from("bookings")
            .select("id,space_id,booking_type_id,start_time,end_time,title")
            .in("id", bookingIds);
          setBookings((bData as BookingLite[]) ?? []);
        } else {
          setBookings([]);
        }
      } catch (e) {
        console.error("[audit_log_fail] load", e);
      } finally {
        setLoading(false);
      }
    })();
  }, [tenantId]);

  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const spaceById = useMemo(() => Object.fromEntries(spaces.map((s) => [s.id, s])), [spaces]);
  const bookingById = useMemo(() => Object.fromEntries(bookings.map((b) => [b.id, b])), [bookings]);
  const typeById = useMemo(() => Object.fromEntries(bookingTypes.map((t) => [t.id, t])), [bookingTypes]);
  const blocksByTypeId = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const b of typeBlocks) (m[b.booking_type_id] ||= []).push(b.space_id);
    return m;
  }, [typeBlocks]);

  const nameFor = (id: string | null | undefined): string => {
    if (!id) return "";
    const p = profileById[id];
    if (!p) return "";
    return `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.email || "";
  };
  const spaceFor = (id: string | null | undefined): string => {
    if (!id) return "";
    return spaceById[id]?.name ?? id;
  };
  const bookingFor = (id: string | null) => (id ? bookingById[id] : undefined);
  const typeNameFor = (id: string | null | undefined): string => (id ? (typeById[id]?.name ?? "") : "");
  const blocksFor = (id: string | null | undefined): string[] => {
    if (!id) return [];
    return (blocksByTypeId[id] ?? []).map((sid) => spaceById[sid]?.name ?? sid);
  };

  // --- Filter state ----------------------------------------------------
  const [datePreset, setDatePreset] = useState<"all" | "today" | "week">("all");
  const [memberId, setMemberId] = useState<string>("");
  const [memberQuery, setMemberQuery] = useState<string>("");
  const [bookingQuery, setBookingQuery] = useState<string>("");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "failed" | "success">("all");
  const [approvalFilter, setApprovalFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [kindFilter, setKindFilter] = useState<"all" | TimelineEntry["kind"]>("all");

  const entries = useMemo<TimelineEntry[]>(() => {
    return rows.map((r) => buildTimelineEntry(r, nameFor, spaceFor, bookingFor, typeNameFor, blocksFor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, profileById, spaceById, bookingById, typeById, blocksByTypeId]);

  const memberOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const e of entries) if (e.subjectUserId) ids.add(e.subjectUserId);
    return Array.from(ids)
      .map((id) => ({ id, name: nameFor(id) || id.slice(0, 8) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, profileById]);

  const filteredEntries = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfToday.getDate() - 6);
    const bookingQ = bookingQuery.trim().toLowerCase();
    const memberQ = memberQuery.trim().toLowerCase();

    return entries.filter((e) => {
      if (datePreset !== "all") {
        const t = new Date(e.created_at);
        if (datePreset === "today" && t < startOfToday) return false;
        if (datePreset === "week" && t < startOfWeek) return false;
      }
      if (memberId && e.subjectUserId !== memberId) return false;
      if (memberQ && !e.subjectName.toLowerCase().includes(memberQ)) return false;
      if (bookingQ) {
        const spaceName = e.spaceId ? (spaceFor(e.spaceId) || "").toLowerCase() : "";
        const inBookingId = !!e.bookingId && e.bookingId.toLowerCase().includes(bookingQ);
        const inSpace = !!e.spaceId && (e.spaceId.toLowerCase().includes(bookingQ) || spaceName.includes(bookingQ));
        if (!inBookingId && !inSpace) return false;
      }
      if (paymentFilter !== "all") {
        if (e.paymentOutcome !== paymentFilter) return false;
      }
      if (approvalFilter !== "all") {
        if (e.approvalState !== approvalFilter) return false;
      }
      if (kindFilter !== "all" && e.kind !== kindFilter) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, datePreset, memberId, memberQuery, bookingQuery, paymentFilter, approvalFilter, kindFilter, spaceById]);

  const resetFilters = () => {
    setDatePreset("all");
    setMemberId("");
    setMemberQuery("");
    setBookingQuery("");
    setPaymentFilter("all");
    setApprovalFilter("all");
    setKindFilter("all");
  };
  const hasActiveFilter =
    datePreset !== "all" || !!memberId || !!memberQuery || !!bookingQuery ||
    paymentFilter !== "all" || approvalFilter !== "all" || kindFilter !== "all";


  const grouped = useMemo(() => {
    const map = new Map<string, TimelineEntry[]>();
    for (const e of filteredEntries) {
      const k = dateKey(e.created_at);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(e);
    }
    return Array.from(map.entries());
  }, [filteredEntries]);

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading activity…</div>;

  const exportPdf = () => {
    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
      doc.setFontSize(14);
      doc.text("Activity Timeline", 40, 40);
      doc.setFontSize(9);
      doc.setTextColor(120);
      doc.text(`Generated ${new Date().toLocaleString()} · ${filteredEntries.length} entries`, 40, 56);
      autoTable(doc, {
        startY: 72,
        head: [["Time", "Activity", "Details"]],
        body: filteredEntries.map((e) => [
          `${new Date(e.created_at).toLocaleDateString()} ${timeOnly(e.created_at)}`,
          e.headline,
          e.sections.map((s) => s.items?.length ? `${s.label}\n${s.items.map((i) => `  • ${i}`).join("\n")}` : s.label).join("\n"),
        ]),
        styles: { fontSize: 9, cellPadding: 6, overflow: "linebreak", valign: "top" },
        headStyles: { fillColor: [30, 41, 59], textColor: 255 },
        columnStyles: { 0: { cellWidth: 110 }, 1: { cellWidth: 200 }, 2: { cellWidth: "auto" } },
        margin: { left: 40, right: 40 },
      });
      doc.save(`activity-timeline-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (err) {
      console.error("[audit_log_fail] export", err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Activity Timeline</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Showing {filteredEntries.length} of {entries.length} {entries.length === 1 ? "event" : "events"} · most recent first
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={exportPdf} disabled={filteredEntries.length === 0} className="gap-2">
          <Download className="h-4 w-4" /> Export PDF
        </Button>
      </div>

      {/* Filter bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center flex-wrap gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">Date</span>
          {([
            { v: "all", label: "All time" },
            { v: "today", label: "Today" },
            { v: "week", label: "This week" },
          ] as const).map((o) => (
            <button
              key={o.v}
              onClick={() => setDatePreset(o.v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                datePreset === o.v
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {o.label}
            </button>
          ))}
          {hasActiveFilter && (
            <button
              onClick={resetFilters}
              className="ml-auto text-xs text-slate-500 hover:text-slate-900 underline underline-offset-2"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <label className="block md:col-span-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Search by member name</span>
            <div className="relative mt-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={memberQuery}
                onChange={(e) => setMemberQuery(e.target.value)}
                placeholder="Type a name…"
                className="w-full text-sm border border-slate-200 rounded-lg pl-8 pr-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Approval status</span>
            <select
              value={approvalFilter}
              onChange={(e) => setApprovalFilter(e.target.value as typeof approvalFilter)}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            >
              <option value="all">All approval states</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">By member</span>
            <select
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            >
              <option value="">All members</option>
              {memberOptions.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">By booking</span>
            <div className="relative mt-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={bookingQuery}
                onChange={(e) => setBookingQuery(e.target.value)}
                placeholder="Booking ID or space…"
                className="w-full text-sm border border-slate-200 rounded-lg pl-8 pr-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Payment status</span>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as typeof paymentFilter)}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            >
              <option value="all">All payments</option>
              <option value="failed">Failed payments</option>
              <option value="success">Successful payments</option>
            </select>
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Activity type</span>
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            >
              <option value="all">All activity</option>
              <option value="membership">Membership changes</option>
              <option value="booking">Bookings</option>
              <option value="payment">Payments</option>
              <option value="approval">Approvals</option>
              <option value="system">System</option>
            </select>
          </label>
        </div>
      </div>

      {filteredEntries.length === 0 ? (
        <div className="border border-dashed border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500 bg-white">
          {entries.length === 0
            ? "No activity yet. Bookings, membership changes, payments and admin approvals will appear here."
            : "No activity matches the current filters."}
        </div>
      ) : (
        <div className="space-y-8">
          {grouped.map(([day, items]) => (
            <section key={day}>
              <div className="sticky top-0 z-10 -mx-2 px-2 py-2 bg-slate-50/80 backdrop-blur border-b border-slate-200 mb-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{dateHeader(items[0].created_at)}</h4>
              </div>
              <ol className="relative border-l-2 border-slate-100 ml-3 space-y-5">
                {items.map((e) => {
                  const style = kindStyles[e.kind];
                  return (
                    <li key={e.id} className="ml-6 relative">
                      <span className={`absolute -left-[34px] top-1.5 h-3 w-3 rounded-full ring-4 ring-white ${style.dot}`} />
                      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 hover:shadow-sm transition-shadow">
                        <div className="flex items-baseline flex-wrap gap-x-3 gap-y-1">
                          <span className="text-sm font-mono text-slate-500 tabular-nums">{timeOnly(e.created_at)}</span>
                          <span className="text-slate-300">—</span>
                          <span className="text-sm font-medium text-slate-900">
                            {highlightName(e.headline, e.subjectUserId, e.subjectName)}
                          </span>
                          <span className={`ml-auto text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-full ${style.chip}`}>
                            {style.label}
                          </span>
                        </div>
                        {e.sections.length > 0 && (
                          <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                            {e.sections.map((s, i) => (
                              <div key={i}>
                                <div className="text-slate-700">
                                  {highlightName(s.label, e.subjectUserId, e.subjectName)}
                                </div>
                                {s.items && s.items.length > 0 && (
                                  <ul className="mt-1 pl-5 space-y-0.5 list-disc marker:text-slate-300">
                                    {s.items.map((it, j) => (
                                      <li key={j} className="break-words">
                                        {highlightName(it, e.subjectUserId, e.subjectName)}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        )}


                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function SortHeader({ label, k, sortKey, sortDir, onClick, className = "" }: {
  label: string;
  k: "start_time" | "title" | "status" | "user";
  sortKey: string;
  sortDir: "asc" | "desc";
  onClick: (k: "start_time" | "title" | "status" | "user") => void;
  className?: string;
}) {
  const active = sortKey === k;
  return (
    <div className={className}>
      <button onClick={() => onClick(k)} className="inline-flex items-center gap-1 hover:text-slate-700">
        {label}
        {active && (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </div>
  );
}

// ===================================================================
// Booking Approvals — pending bookings that need admin approval
// (e.g. inside the 48-hour advance window, or otherwise flagged)
// ===================================================================
export function BookingApprovalsTab() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileLite[]>([]);
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    if (!tenantId) { setRows([]); setSpaces([]); setLoading(false); return; }
    setLoading(true);
    const [b, p, s] = await Promise.all([
      supabase
        .from("bookings")
        .select("*")
        .eq("business_id", tenantId)
        .eq("status", "pending")
        .eq("within_allowed_window", false)
        .order("start_time", { ascending: true })
        .limit(200),
      supabase.from("profiles").select("id,first_name,last_name,email"),
      supabase.from("spaces").select("*").eq("business_id", tenantId).order("display_order"),
    ]);
    setRows((b.data as BookingRow[]) ?? []);
    setProfiles((p.data as ProfileLite[]) ?? []);
    setSpaces((s.data as SpaceRow[]) ?? []);
    setLoading(false);
  }
  useEffect(() => { void load(); }, [tenantId]);


  const profileById = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p])), [profiles]);
  const spaceById = useMemo(() => Object.fromEntries(spaces.map((s) => [s.id, s])), [spaces]);

  async function logAudit(action: string, targetId: string, reason: string, metadata: Record<string, unknown>) {
    if (!user) return;
    await logAdminAuditSafe({
      action,
      target_table: "bookings",
      target_id: targetId,
      reason,
      metadata,
    });
  }

  /**
   * Returns true if the target booking overlaps with any other booking that is
   * already confirmed, awaiting_payment, or pending (excluding the booking itself).
   * Accounts for booking_type_blocks (e.g. Suite B / Full Suite block multiple spaces).
   */
  async function hasConflict(b: BookingRow): Promise<boolean> {
    const { data: blocks } = await supabase
      .from("booking_type_blocks")
      .select("booking_type_id,space_id");
    const blockMap = new Map<string, Set<string>>();
    for (const row of (blocks ?? []) as { booking_type_id: string; space_id: string }[]) {
      const set = blockMap.get(row.booking_type_id) ?? new Set<string>();
      set.add(row.space_id);
      blockMap.set(row.booking_type_id, set);
    }
    // Spaces this booking will occupy (its own + any blocks from its booking_type)
    const targetSpaces = new Set<string>([b.space_id]);
    if (b.booking_type_id) {
      for (const s of blockMap.get(b.booking_type_id) ?? []) targetSpaces.add(s);
    }

    const { data: overlaps } = await supabase
      .from("bookings")
      .select("id,space_id,booking_type_id,status,start_time,end_time")
      .neq("id", b.id)
      .in("status", ["confirmed", "awaiting_payment", "pending"])
      .lt("start_time", b.end_time)
      .gt("end_time", b.start_time);

    for (const row of (overlaps ?? []) as {
      id: string;
      space_id: string;
      booking_type_id: string | null;
    }[]) {
      const otherSpaces = new Set<string>([row.space_id]);
      if (row.booking_type_id) {
        for (const s of blockMap.get(row.booking_type_id) ?? []) otherSpaces.add(s);
      }
      for (const s of otherSpaces) {
        if (targetSpaces.has(s)) return true;
      }
    }
    return false;
  }


  async function approve(b: BookingRow) {
    setBusy(b.id);
    if (await hasConflict(b)) {
      setBusy(null);
      return toast.error("Cannot approve: This time slot conflicts with an existing booking.");
    }
    // Confirm-only: do NOT set admin_override. We want apply_booking_hours

    // to fire on this status transition so the member's hours and any
    // overage charge update automatically.
    const { error } = await (supabase.from("bookings") as any)
      .update({ status: "confirmed", within_allowed_window: true })
      .eq("id", b.id);
    if (error) { setBusy(null); return showWriteError(error); }

    const { data: refreshed } = await supabase
      .from("bookings")
      .select("total_amount, overage_charge, payment_status, title")
      .eq("id", b.id)
      .maybeSingle();
    const owed =
      Number((refreshed as any)?.total_amount ?? 0) +
      Number((refreshed as any)?.overage_charge ?? 0);
    const paid = (refreshed as any)?.payment_status === "completed";

    await (supabase.from("notifications") as any).insert(
      owed > 0 && !paid
        ? {
            user_id: b.user_id,
            title: "Payment required for your approved booking",
            message: `Your booking "${(refreshed as any)?.title ?? b.title}" was approved. A payment of $${owed.toFixed(2)} is required to finalize it.`,
            type: "payment",
            action_url: `/dashboard?tab=payments&booking=${b.id}`,
            metadata: { booking_id: b.id, amount_due: owed },
          }
        : {
            user_id: b.user_id,
            title: "Booking approved",
            message: `Your booking "${(refreshed as any)?.title ?? b.title}" has been approved and is on the calendar.`,
            type: "booking",
            action_url: `/dashboard`,
            metadata: { booking_id: b.id },
          },
    );

    setBusy(null);
    await logAudit("booking.approve", b.id, "Admin approved booking", { booking: b, owed, paid });
    toast.success(owed > 0 && !paid ? "Approved — payment requested from member" : "Booking approved");
    void load();
  }

  async function approveFree(b: BookingRow) {
    if (!window.confirm("Approve this booking as free / no-charge? This bypasses billing and hour deduction.")) return;
    setBusy(b.id);
    if (await hasConflict(b)) {
      setBusy(null);
      return toast.error("Cannot approve: This time slot conflicts with an existing booking.");
    }

    const { error } = await (supabase.from("bookings") as any)
      .update({
        status: "confirmed",
        admin_override: true,
        within_allowed_window: true,
        payment_status: "completed",
        total_amount: 0,
        overage_charge: 0,
      })
      .eq("id", b.id);
    setBusy(null);
    if (error) return showWriteError(error);
    await (supabase.from("notifications") as any).insert({
      user_id: b.user_id,
      title: "Booking approved (no charge)",
      message: `Your booking "${b.title}" was approved by an admin with no charge applied.`,
      type: "booking",
      action_url: `/dashboard`,
      metadata: { booking_id: b.id, free: true },
    });
    await logAudit("booking.approve_free", b.id, "Admin approved as free / no-charge override", { booking: b });
    toast.success("Booking approved as free");
    void load();
  }

  async function reject(b: BookingRow) {
    const reason = window.prompt("Reason for rejection (will be logged)?") ?? "";
    setBusy(b.id);
    const { error } = await (supabase.from("bookings") as any)
      .update({ status: "cancelled", cancellation_reason: reason || "Rejected by admin" })
      .eq("id", b.id);
    setBusy(null);
    if (error) return showWriteError(error);
    await logAudit("booking.reject", b.id, reason, { booking: b });
    toast.success("Booking rejected");
    void load();
  }

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading approvals…</div>;

  return (
    <div>
      <div className="mb-4 flex items-center gap-2 text-sm text-slate-600">
        <AlertTriangle className="h-4 w-4 text-amber-500" />
        Pending bookings that fall inside the 48-hour advance window and require admin review.
      </div>
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="hidden md:grid grid-cols-12 px-4 py-3 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          <div className="col-span-3">Member</div>
          <div className="col-span-2">Space</div>
          <div className="col-span-3">When</div>
          <div className="col-span-2">Title</div>
          <div className="col-span-2 text-right">Actions</div>
        </div>
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Nothing waiting on approval.</div>
        ) : rows.map((b) => {
          const p = profileById[b.user_id];
          const sp = spaceById[b.space_id];
          const userLabel = p ? `${p.first_name} ${p.last_name}`.trim() || p.email : b.user_id.slice(0, 8);
          return (
            <div key={b.id} className="grid grid-cols-1 md:grid-cols-12 gap-2 px-4 py-3 border-t border-slate-100 items-center text-sm">
              <div className="md:col-span-3">
                <div className="font-semibold text-[#0f172a]">{userLabel}</div>
                <div className="text-xs text-slate-500">{p?.email}</div>
              </div>
              <div className="md:col-span-2 text-xs">{sp?.name ?? b.space_id}</div>
              <div className="md:col-span-3 text-xs">
                {fmt(b.start_time)} <span className="text-slate-500">→ {fmt(b.end_time)}</span>
              </div>
              <div className="md:col-span-2 text-xs truncate">{b.title}</div>
              <div className="md:col-span-2 flex items-center gap-1.5 justify-end flex-wrap">
                <button
                  disabled={busy === b.id}
                  onClick={() => approve(b)}
                  title="Approve and charge per the member's plan (deducts hours / applies overage)"
                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                ><Check className="h-3.5 w-3.5" /> Approve</button>
                <button
                  disabled={busy === b.id}
                  onClick={() => approveFree(b)}
                  title="Approve as free / no-charge (bypasses billing and hour deduction)"
                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md border border-emerald-200 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                >Free</button>
                <button
                  disabled={busy === b.id}
                  onClick={() => reject(b)}
                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                ><X className="h-3.5 w-3.5" /> Reject</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ===================================================================
// Booking-type Block Rules editor (Suite B / Full Suite / etc.)
// Manages which spaces a booking type blocks when reserved.
// ===================================================================
export function BlockRulesTab() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [types, setTypes] = useState<BookingTypeRow[]>([]);
  const [spaces, setSpaces] = useState<SpaceRow[]>([]);
  const [blocks, setBlocks] = useState<BookingTypeBlock[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    if (!tenantId) {
      setTypes([]); setSpaces([]); setBlocks([]); setLoading(false);
      return;
    }
    setLoading(true);
    const [t, s] = await Promise.all([
      supabase.from("booking_types").select("*").eq("business_id", tenantId).order("name"),
      supabase.from("spaces").select("*").eq("business_id", tenantId).order("display_order"),
    ]);
    const spaceRows = (s.data as SpaceRow[]) ?? [];
    const spaceIds = spaceRows.map((sp) => sp.id);
    let blockRows: BookingTypeBlock[] = [];
    if (spaceIds.length) {
      const { data: b } = await supabase
        .from("booking_type_blocks")
        .select("booking_type_id,space_id")
        .in("space_id", spaceIds);
      blockRows = (b as BookingTypeBlock[]) ?? [];
    }
    setTypes((t.data as BookingTypeRow[]) ?? []);
    setSpaces(spaceRows);
    setBlocks(blockRows);
    setLoading(false);
  }
  useEffect(() => { void load();  
  }, [tenantId]);


  async function logAudit(action: string, metadata: Record<string, unknown>) {
    if (!user) return;
    await logAdminAuditSafe({
      action,
      target_table: "booking_type_blocks",
      metadata,
    });
  }

  async function toggle(bookingTypeId: string, spaceId: string, on: boolean) {
    if (on) {
      const { error } = await (supabase.from("booking_type_blocks") as any)
        .insert({ booking_type_id: bookingTypeId, space_id: spaceId });
      if (error) return showWriteError(error);
      await logAudit("block_rule.add", { booking_type_id: bookingTypeId, space_id: spaceId });
    } else {
      const { error } = await supabase
        .from("booking_type_blocks")
        .delete()
        .eq("booking_type_id", bookingTypeId)
        .eq("space_id", spaceId);
      if (error) return showWriteError(error);
      await logAudit("block_rule.remove", { booking_type_id: bookingTypeId, space_id: spaceId });
    }
    void load();
  }

  // ---- Group CRUD ----
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "group";
  }

  async function createGroup() {
    if (!tenantId) return;
    const name = newName.trim();
    if (!name) return toast.error("Name is required");
    setCreating(true);
    const base = slugify(name);
    const id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    const { error } = await (supabase.from("booking_types") as any).insert({
      id,
      name,
      description: newDesc.trim() || null,
      business_id: tenantId,
    });
    setCreating(false);
    if (error) return showWriteError(error);
    await logAudit("space_group.create", { id, name });
    setNewName(""); setNewDesc("");
    toast.success("Group created");
    void load();
  }

  async function renameGroup(t: BookingTypeRow) {
    const name = window.prompt("Rename group", t.name)?.trim();
    if (!name || name === t.name) return;
    const { error } = await (supabase.from("booking_types") as any)
      .update({ name })
      .eq("id", t.id)
      .eq("business_id", tenantId);
    if (error) return showWriteError(error);
    await logAudit("space_group.rename", { id: t.id, name });
    void load();
  }

  async function deleteGroup(t: BookingTypeRow) {
    if (!window.confirm(`Delete group "${t.name}"? This clears its block rules.`)) return;
    // Remove blocks first (FK cascades typically, but be explicit)
    await supabase.from("booking_type_blocks").delete().eq("booking_type_id", t.id);
    const { error } = await supabase
      .from("booking_types")
      .delete()
      .eq("id", t.id)
      .eq("business_id", tenantId);
    if (error) return showWriteError(error);
    await logAudit("space_group.delete", { id: t.id, name: t.name });
    toast.success("Group deleted");
    void load();
  }

  if (loading) return <div className="p-12 text-center text-muted-foreground">Loading groups…</div>;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold text-[#0f172a] mb-1">Space groups</h3>
        <p className="text-sm text-slate-500 mb-3">
          A group bundles multiple spaces. When someone reserves a group (e.g. "Full Suite"), every checked space below is auto-blocked for that window.
        </p>
        <div className="flex flex-wrap gap-2 items-end border border-slate-200 rounded-xl p-4 bg-slate-50">
          <div className="flex-1 min-w-[180px]">
            <label className="text-xs font-medium text-slate-600 block mb-1">Group name</label>
            <input
              className="input w-full"
              placeholder="e.g. Full Suite"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <div className="flex-1 min-w-[220px]">
            <label className="text-xs font-medium text-slate-600 block mb-1">Description (optional)</label>
            <input
              className="input w-full"
              placeholder="Short description"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
          </div>
          <Button onClick={() => void createGroup()} disabled={creating || !newName.trim()}>
            <Plus className="h-4 w-4 mr-1" /> Add group
          </Button>
        </div>
      </div>

      {types.length === 0 ? (
        <div className="text-sm text-slate-500 border border-dashed border-slate-300 rounded-xl p-6 text-center">
          No groups yet. Create one above to bundle spaces together.
        </div>
      ) : (
        <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 text-left">Group</th>
                {spaces.map((s) => (
                  <th key={s.id} className="px-3 py-3 text-center min-w-[90px]">{s.name}</th>
                ))}
                <th className="px-3 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => (
                <tr key={t.id} className="border-t border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#0f172a]">{t.name}</div>
                    {t.description && <div className="text-xs text-slate-500">{t.description}</div>}
                    <div className="text-[10px] text-slate-400 font-mono">{t.id}</div>
                  </td>
                  {spaces.map((s) => {
                    const on = blocks.some((b) => b.booking_type_id === t.id && b.space_id === s.id);
                    return (
                      <td key={s.id} className="px-3 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) => void toggle(t.id, s.id, e.target.checked)}
                          className="h-4 w-4 accent-[#ea580c]"
                        />
                      </td>
                    );
                  })}
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void renameGroup(t)}
                      className="text-xs text-slate-600 hover:text-[#0f172a] mr-3 inline-flex items-center gap-1"
                    >
                      <Pencil className="h-3 w-3" /> Rename
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteGroup(t)}
                      className="text-xs text-red-600 hover:text-red-700 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Pricing Tab — manage memberships, privacy add-ons, cleaning
// ============================================================
type MTypeEdit = {
  id: string;
  name: string;
  description: string | null;
  monthly_fee: number;
  hours_included: number;
  overage_rate: number;
  is_active: boolean;
};

export function PricingTab() {
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [types, setTypes] = useState<MTypeEdit[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState<null | "sandbox" | "live">(null);
  const [syncResults, setSyncResults] = useState<Array<{ name: string; status: string; expected_amount: number; stripe_amount: number; message?: string }> | null>(null);
  const runResync = useServerFn(resyncStripePrices);
  const [newType, setNewType] = useState<{ name: string; monthly_fee: number; hours_included: number; overage_rate: number; description: string }>({
    name: "", monthly_fee: 0, hours_included: 0, overage_rate: 0, description: "",
  });
  const [creating, setCreating] = useState(false);
  const [policies, setPolicies] = useState<{
    privacy_addons: { shared: number; partial: number; full: number };
    cleaning_fee: { amount: number; min_hours: number; min_attendees: number };
  }>({
    privacy_addons: { shared: 0, partial: 25, full: 50 },
    cleaning_fee: { amount: 100, min_hours: 3, min_attendees: 4 },
  });

  const handleResync = async (env: "sandbox" | "live") => {
    if (syncing || !tenantId) return;
    setSyncing(env);
    setSyncResults(null);
    try {
      const res = await runResync({ data: { env, businessId: tenantId } });
      setSyncResults(res.results);
      const errors = res.results.filter((r) => r.status === "error");
      const synced = res.results.filter((r) => r.status === "synced");
      if (errors.length) {
        toast.error(`Resync completed with ${errors.length} error(s) (${env})`);
      } else if (synced.length) {
        toast.success(`Resynced ${synced.length} price(s) in ${env}`);
      } else {
        toast.success(`All prices already in sync (${env})`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Resync failed");
    } finally {
      setSyncing(null);
    }
  };

  const load = async () => {
    if (!tenantId) {
      setTypes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: mt }, { data: bp }] = await Promise.all([
      supabase.from("membership_types").select("id,name,description,monthly_fee,hours_included,overage_rate,is_active").eq("business_id", tenantId).order("display_order"),
      supabase.from("booking_policies").select("key,value").eq("business_id", tenantId).in("key", ["privacy_addons", "cleaning_fee"]),
    ]);
    setTypes((mt as MTypeEdit[]) ?? []);
    if (bp) {
      const map = Object.fromEntries(bp.map((r: any) => [r.key, r.value]));
      setPolicies({
        privacy_addons: map.privacy_addons ?? { shared: 0, partial: 25, full: 50 },
        cleaning_fee: map.cleaning_fee ?? { amount: 100, min_hours: 3, min_attendees: 4 },
      });
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, [tenantId]);

  const saveType = async (t: MTypeEdit) => {
    if (!tenantId) return;
    const name = t.name.trim();
    if (!name) { toast.error("Name is required"); return; }
    const { error } = await supabase.from("membership_types").update({
      name,
      description: (t.description ?? "").trim() || null,
      monthly_fee: Number(t.monthly_fee) || 0,
      hours_included: Number(t.hours_included) || 0,
      overage_rate: Number(t.overage_rate) || 0,
      is_active: t.is_active,
    } as never).eq("id", t.id).eq("business_id", tenantId);
    if (error) showWriteError(error); else toast.success(`Updated ${name}`);
  };

  const deleteType = async (t: MTypeEdit) => {
    if (!tenantId) return;
    if (!confirm(`Delete membership type "${t.name}"? This cannot be undone.`)) return;
    const { error } = await supabase.from("membership_types").delete().eq("id", t.id).eq("business_id", tenantId);
    if (error) { showWriteError(error); return; }
    toast.success(`Deleted ${t.name}`);
    await load();
  };

  const addType = async () => {
    if (!tenantId) { toast.error("No active business"); return; }
    const name = newType.name.trim();
    if (!name) { toast.error("Name is required"); return; }
    setCreating(true);
    const nextOrder = (types.length ? Math.max(...types.map((_, i) => i)) : 0) + 1;
    const { error } = await supabase.from("membership_types").insert({
      business_id: tenantId,
      name,
      description: newType.description.trim() || null,
      monthly_fee: Number(newType.monthly_fee) || 0,
      hours_included: Number(newType.hours_included) || 0,
      overage_rate: Number(newType.overage_rate) || 0,
      display_order: nextOrder,
      is_active: true,
    } as never);
    setCreating(false);
    if (error) { showWriteError(error); return; }
    toast.success(`Added ${name}`);
    setNewType({ name: "", monthly_fee: 0, hours_included: 0, overage_rate: 0, description: "" });
    await load();
  };

  const savePolicies = async () => {
    if (!tenantId) return;
    const { error } = await supabase.from("booking_policies").upsert([
      { business_id: tenantId, key: "privacy_addons", value: policies.privacy_addons, description: "Privacy mode add-on per hour" },
      { business_id: tenantId, key: "cleaning_fee", value: policies.cleaning_fee, description: "Cleaning fee triggered by attendees or duration" },
    ], { onConflict: "business_id,key" });
    const e1 = error;
    const e2 = null;
    if (e1 || e2) toast.error((e1 ?? e2)!.message); else toast.success("Pricing rules saved");
  };

  if (loading) return <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>;

  return (
    <div className="space-y-6">
      <div className="border border-border/60 rounded-xl bg-white">
        <div className="px-5 py-4 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
          <div className="font-semibold">Membership pricing & hours</div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Sync prices to Stripe:</span>
            <Button
              size="sm"
              variant="outline"
              disabled={syncing !== null}
              onClick={() => handleResync("sandbox")}
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncing === "sandbox" ? "animate-spin" : ""}`} />
              {syncing === "sandbox" ? "Syncing…" : "Test mode"}
            </Button>
            <Button
              size="sm"
              variant="default"
              disabled={syncing !== null}
              onClick={() => handleResync("live")}
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncing === "live" ? "animate-spin" : ""}`} />
              {syncing === "live" ? "Syncing…" : "Live mode"}
            </Button>
          </div>
        </div>
        {syncResults && (
          <div className="px-5 py-3 border-b border-border/60 bg-muted/30 text-xs space-y-1">
            <div className="font-medium mb-1">Last resync results:</div>
            {syncResults.map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className={
                  r.status === "synced" ? "text-emerald-600" :
                  r.status === "unchanged" ? "text-muted-foreground" : "text-red-600"
                }>●</span>
                <span className="font-medium">{r.name}</span>
                <span className="text-muted-foreground">
                  {r.status === "error"
                    ? `error: ${r.message}`
                    : `${(r.stripe_amount / 100).toFixed(2)} (expected ${(r.expected_amount / 100).toFixed(2)}) — ${r.status}`}
                </span>
              </div>
            ))}
            <div className="text-muted-foreground pt-1">
              Note: space/booking rates are charged ad-hoc from the database — no Stripe price object to sync.
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="text-left p-3">Plan</th>
                <th className="text-left p-3">Description</th>
                <th className="text-left p-3">Monthly fee ($)</th>
                <th className="text-left p-3">Hours included</th>
                <th className="text-left p-3">Overage rate ($/hr)</th>
                <th className="text-left p-3">Active</th>
                <th className="text-right p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t, i) => (
                <tr key={t.id} className="border-t border-border/60">
                  <td className="p-3"><input type="text" className="border rounded px-2 py-1 w-40 font-medium" value={t.name} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></td>
                  <td className="p-3"><input type="text" className="border rounded px-2 py-1 w-56" placeholder="Optional" value={t.description ?? ""} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-28" value={t.monthly_fee} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, monthly_fee: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-24" value={t.hours_included} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, hours_included: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="number" className="border rounded px-2 py-1 w-24" value={t.overage_rate} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, overage_rate: Number(e.target.value) } : x))} /></td>
                  <td className="p-3"><input type="checkbox" checked={t.is_active} onChange={(e) => setTypes(types.map((x, j) => j === i ? { ...x, is_active: e.target.checked } : x))} /></td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <button className="px-3 py-1 rounded bg-[#ea580c] text-white text-xs mr-2" onClick={() => saveType(t)}>Save</button>
                    <button className="px-3 py-1 rounded border border-red-300 text-red-600 text-xs hover:bg-red-50" onClick={() => deleteType(t)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-4 border-t border-border/60 bg-muted/20">
          <div className="font-semibold text-sm mb-3">Add new membership type</div>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
            <label className="text-xs">
              <div className="text-muted-foreground mb-1">Name *</div>
              <input type="text" className="border rounded px-2 py-1 w-full" placeholder="e.g. Standard"
                value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} />
            </label>
            <label className="text-xs">
              <div className="text-muted-foreground mb-1">Monthly fee ($)</div>
              <input type="number" className="border rounded px-2 py-1 w-full"
                value={newType.monthly_fee} onChange={(e) => setNewType({ ...newType, monthly_fee: Number(e.target.value) })} />
            </label>
            <label className="text-xs">
              <div className="text-muted-foreground mb-1">Hours included</div>
              <input type="number" className="border rounded px-2 py-1 w-full"
                value={newType.hours_included} onChange={(e) => setNewType({ ...newType, hours_included: Number(e.target.value) })} />
            </label>
            <label className="text-xs">
              <div className="text-muted-foreground mb-1">Overage rate ($/hr)</div>
              <input type="number" className="border rounded px-2 py-1 w-full"
                value={newType.overage_rate} onChange={(e) => setNewType({ ...newType, overage_rate: Number(e.target.value) })} />
            </label>
            <button
              className="px-3 py-2 rounded bg-[#ea580c] text-white text-xs disabled:opacity-50"
              disabled={creating || !tenantId || !newType.name.trim()}
              onClick={addType}
            >
              {creating ? "Adding…" : "Add membership"}
            </button>
          </div>
          <label className="text-xs block mt-2">
            <div className="text-muted-foreground mb-1">Description (optional)</div>
            <input type="text" className="border rounded px-2 py-1 w-full"
              value={newType.description} onChange={(e) => setNewType({ ...newType, description: e.target.value })} />
          </label>
        </div>
      </div>


      <div className="border border-border/60 rounded-xl bg-white p-5">
        <div className="font-semibold mb-3">Privacy add-ons ($/hr)</div>
        <div className="grid grid-cols-3 gap-3">
          {(["shared", "partial", "full"] as const).map((k) => (
            <label key={k} className="text-sm">
              <div className="capitalize mb-1 text-muted-foreground">{k}</div>
              <input type="number" className="border rounded px-2 py-1 w-full" value={policies.privacy_addons[k]} onChange={(e) => setPolicies({ ...policies, privacy_addons: { ...policies.privacy_addons, [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
      </div>

      <div className="border border-border/60 rounded-xl bg-white p-5">
        <div className="font-semibold mb-3">Cleaning fee</div>
        <div className="grid grid-cols-3 gap-3">
          <label className="text-sm">
            <div className="mb-1 text-muted-foreground">Amount ($)</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={policies.cleaning_fee.amount} onChange={(e) => setPolicies({ ...policies, cleaning_fee: { ...policies.cleaning_fee, amount: Number(e.target.value) } })} />
          </label>
          <label className="text-sm">
            <div className="mb-1 text-muted-foreground">Min hours</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={policies.cleaning_fee.min_hours} onChange={(e) => setPolicies({ ...policies, cleaning_fee: { ...policies.cleaning_fee, min_hours: Number(e.target.value) } })} />
          </label>
          <label className="text-sm">
            <div className="mb-1 text-muted-foreground">Min attendees</div>
            <input type="number" className="border rounded px-2 py-1 w-full" value={policies.cleaning_fee.min_attendees} onChange={(e) => setPolicies({ ...policies, cleaning_fee: { ...policies.cleaning_fee, min_attendees: Number(e.target.value) } })} />
          </label>
        </div>
        <button className="mt-4 px-4 py-2 rounded bg-[#ea580c] text-white text-sm" onClick={savePolicies}>Save policy rules</button>
      </div>

      <div className="text-xs text-muted-foreground">
        Tip: per-space hourly rates are managed in the Spaces tab.
      </div>
    </div>
  );
}

// ============================================================
// Member Hours Tab — usage monitoring
// ============================================================
export function MemberHoursTab() {
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!tenantId) {
        setRows([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      const { data: members, error } = await supabase
        .from("members")
        .select("user_id,status,hours_used_this_month,hours_remaining_this_month,hours_period_start,membership_types(name,hours_included,overage_rate)")
        .eq("business_id", tenantId)
        .order("hours_used_this_month", { ascending: false });
      if (error) console.error("MemberHoursTab members error:", error);
      const ids = (members ?? []).map((m: any) => m.user_id);
      let profileMap = new Map<string, any>();
      if (ids.length) {
        const { data: profs } = await supabase
          .from("profiles")
          .select("id,first_name,last_name,email")
          .in("id", ids);
        profileMap = new Map((profs ?? []).map((p: any) => [p.id, p]));
      }
      const merged = (members ?? []).map((m: any) => ({ ...m, profiles: profileMap.get(m.user_id) ?? null }));
      setRows(merged);
      setLoading(false);
    })();
  }, [tenantId]);


  if (loading) return <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>;

  return (
    <div className="border border-border/60 rounded-xl bg-white overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/40">
          <tr>
            <th className="text-left p-3">Member</th>
            <th className="text-left p-3">Plan</th>
            <th className="text-left p-3">Status</th>
            <th className="text-right p-3">Used</th>
            <th className="text-right p-3">Remaining</th>
            <th className="text-right p-3">Included</th>
            <th className="text-left p-3">Period start</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const mt = r.membership_types;
            const profile = r.profiles;
            const name = profile ? `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim() || profile.email : r.user_id;
            return (
              <tr key={r.user_id} className="border-t border-border/60">
                <td className="p-3">{name}</td>
                <td className="p-3">{mt?.name ?? "—"}</td>
                <td className="p-3"><span className="text-xs px-2 py-0.5 rounded-full bg-muted">{r.status}</span></td>
                <td className="p-3 text-right font-medium">{Number(r.hours_used_this_month ?? 0).toFixed(1)}</td>
                <td className="p-3 text-right">{Number(r.hours_remaining_this_month ?? 0).toFixed(1)}</td>
                <td className="p-3 text-right">{mt?.hours_included ?? 0}</td>
                <td className="p-3 text-muted-foreground">{r.hours_period_start ?? "—"}</td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">No members yet</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
