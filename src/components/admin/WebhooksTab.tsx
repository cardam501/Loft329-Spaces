import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CheckCircle2, AlertCircle, ShieldAlert, RefreshCw, X, Search, ArrowUp, ArrowDown, ChevronLeft, ChevronRight } from "lucide-react";

type WebhookEvent = {
  id: string;
  source: string;
  event_id: string | null;
  event_type: string | null;
  signature_valid: boolean;
  status: string;
  error: string | null;
  payload: unknown;
  headers: unknown;
  created_at: string;
  processed_at: string | null;
};

const STATUS_STYLES: Record<string, string> = {
  processed: "bg-emerald-100 text-emerald-700",
  received: "bg-blue-100 text-blue-700",
  rejected: "bg-rose-100 text-rose-700",
  error: "bg-amber-100 text-amber-700",
};

export function WebhooksTab() {
  const [rows, setRows] = useState<WebhookEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "processed" | "rejected" | "error">("all");
  const [selected, setSelected] = useState<WebhookEvent | null>(null);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<"created_at" | "event_type" | "status">("created_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 25;

  async function load() {
    setLoading(true);
    const { data } = await supabase
      .from("webhook_events")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    setRows((data as WebhookEvent[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    let r = filter === "all" ? rows : rows.filter((x) => x.status === filter);
    const q = search.trim().toLowerCase();
    if (q) {
      r = r.filter((x) =>
        (x.event_type ?? "").toLowerCase().includes(q) ||
        (x.event_id ?? "").toLowerCase().includes(q) ||
        (x.error ?? "").toLowerCase().includes(q) ||
        x.status.toLowerCase().includes(q),
      );
    }
    const sorted = [...r].sort((a, b) => {
      const av = (a[sortKey] ?? "") as string;
      const bv = (b[sortKey] ?? "") as string;
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [rows, filter, search, sortKey, sortDir]);

  useEffect(() => { setPage(1); }, [filter, search, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  function toggleSort(k: typeof sortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("desc"); }
  }

  const stats = {
    total: rows.length,
    processed: rows.filter((r) => r.status === "processed").length,
    rejected: rows.filter((r) => r.status === "rejected").length,
    errors: rows.filter((r) => r.status === "error").length,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">Webhook events</h3>
          <p className="text-sm text-muted-foreground">
            Stripe deliveries with signature verification. Endpoint:{" "}
            <code className="text-xs bg-muted px-1.5 py-0.5 rounded">/api/public/stripe-webhook</code>
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-2 text-sm border border-border rounded-md px-3 py-1.5 hover:bg-muted"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Total" value={stats.total} />
        <Stat label="Processed" value={stats.processed} className="text-emerald-700" />
        <Stat label="Rejected" value={stats.rejected} className="text-rose-700" />
        <Stat label="Errors" value={stats.errors} className="text-amber-700" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(["all", "processed", "rejected", "error"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`text-xs px-3 py-1.5 rounded-full border ${
              filter === f ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            {f}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search type, event id, error…"
            className="text-sm pl-8 pr-3 py-1.5 border border-border rounded-md w-72 focus:outline-none focus:ring-1 focus:ring-foreground/20"
          />
        </div>
      </div>

      <div className="border border-border/60 rounded-xl bg-white overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">No webhook events match</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <SortTh label="Time" k="created_at" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <SortTh label="Type" k="event_type" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <th className="text-left px-4 py-2.5 font-medium">Signature</th>
                <SortTh label="Status" k="status" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                <th className="text-left px-4 py-2.5 font-medium">Error</th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="border-t border-border/40 hover:bg-muted/30">
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                    {new Date(r.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.event_type ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    {r.signature_valid ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Valid
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-700 text-xs">
                        <ShieldAlert className="h-3.5 w-3.5" /> Invalid
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_STYLES[r.status] ?? "bg-muted"}`}>
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground max-w-[280px] truncate">
                    {r.error ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      onClick={() => setSelected(r)}
                      className="text-xs text-[#ea580c] hover:underline"
                    >
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!loading && filtered.length > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5 border-t border-border/40 text-xs text-muted-foreground">
            <div>
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of {filtered.length}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="inline-flex items-center gap-1 border border-border rounded-md px-2 py-1 hover:bg-muted disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <span>Page {page} / {totalPages}</span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="inline-flex items-center gap-1 border border-border rounded-md px-2 py-1 hover:bg-muted disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setSelected(null)}>
          <div className="bg-white rounded-xl max-w-3xl w-full max-h-[85vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-border/60">
              <div>
                <div className="font-semibold">{selected.event_type ?? "Unknown event"}</div>
                <div className="text-xs text-muted-foreground font-mono">{selected.event_id ?? selected.id}</div>
              </div>
              <button onClick={() => setSelected(null)} className="text-muted-foreground hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-auto p-5 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Status" value={selected.status} />
                <Field label="Signature" value={selected.signature_valid ? "Valid" : "Invalid"} />
                <Field label="Received" value={new Date(selected.created_at).toLocaleString()} />
                <Field label="Processed" value={selected.processed_at ? new Date(selected.processed_at).toLocaleString() : "—"} />
              </div>
              {selected.error && (
                <div className="border border-rose-200 bg-rose-50 rounded-lg p-3 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span className="font-mono">{selected.error}</span>
                </div>
              )}
              <Block title="Payload" data={selected.payload} />
              <Block title="Headers" data={selected.headers} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SortTh({ label, k, sortKey, sortDir, onClick }: { label: string; k: "created_at" | "event_type" | "status"; sortKey: string; sortDir: "asc" | "desc"; onClick: (k: "created_at" | "event_type" | "status") => void }) {
  const active = sortKey === k;
  return (
    <th className="text-left px-4 py-2.5 font-medium">
      <button onClick={() => onClick(k)} className="inline-flex items-center gap-1 uppercase hover:text-foreground">
        {label}
        {active && (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: number; className?: string }) {
  return (
    <div className="border border-border/60 rounded-xl p-4 bg-white">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-bold mt-1 ${className}`}>{value}</div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-medium mt-0.5">{value}</div>
    </div>
  );
}

function Block({ title, data }: { title: string; data: unknown }) {
  if (!data) return null;
  return (
    <div>
      <div className="text-xs uppercase text-muted-foreground mb-1.5">{title}</div>
      <pre className="bg-muted/50 rounded-lg p-3 text-xs overflow-auto max-h-72 font-mono">
        {JSON.stringify(data, null, 2)}
      </pre>
    </div>
  );
}
