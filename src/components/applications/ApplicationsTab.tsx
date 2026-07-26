import { showWriteError } from "@/lib/rls-error";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Mail, Phone, Check, X, ClipboardList } from "lucide-react";
import { toast } from "sonner";
import { useTenant } from "@/lib/tenant-context";

type Status = "pending" | "approved" | "rejected";
type Filter = "all" | Status;

type Application = {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  nonprofit_affiliation: string | null;
  legal_company_name: string | null;
  appeal_reason: string;
  goals_projects: string | null;
  heard_about_us: string;
  receive_updates: boolean | null;
  additional_info: string | null;
  status: Status;
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "numeric" }) : "—";

const STATUS_BADGE: Record<Status, string> = {
  pending: "bg-[#fff1e6] text-[#ea580c]",
  approved: "bg-[#e6f7ee] text-[#16a34a]",
  rejected: "bg-[#fee2e2] text-[#dc2626]",
};

export function ApplicationsTab({ isAdmin }: { isAdmin: boolean }) {
  const { tenant } = useTenant();
  const tenantId = tenant?.business_id ?? null;
  const [items, setItems] = useState<Application[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    if (!tenantId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("business_id", tenantId)
      .order("submitted_at", { ascending: false });
    if (error) showWriteError(error);
    setItems((data as Application[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    void load();
     
  }, [tenantId]);

  const counts = useMemo(
    () => ({
      all: items.length,
      pending: items.filter((a) => a.status === "pending").length,
      approved: items.filter((a) => a.status === "approved").length,
      rejected: items.filter((a) => a.status === "rejected").length,
    }),
    [items]
  );

  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((a) => a.status === filter)),
    [items, filter]
  );

  async function review(id: string, status: Status) {
    setBusy(id);
    const { data: u } = await supabase.auth.getUser();
    const app = items.find((a) => a.id === id);
    const { error } = await supabase
      .from("applications")
      .update({
        status,
        reviewed_at: new Date().toISOString(),
        reviewed_by: u.user?.id ?? null,
      })
      .eq("id", id);
    setBusy(null);
    if (error) return showWriteError(error);

    // Notify the applicant in-app (if they have an account matching the email).
    if (app) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("id")
        .eq("email", app.email)
        .maybeSingle();
      if (profile?.id) {
        const isApproved = status === "approved";
        await supabase.from("notifications").insert({
          user_id: profile.id,
          title: isApproved ? "Application approved" : "Application update",
          message: isApproved
            ? "Your Philanthropic application has been approved. You can now complete payment to activate your membership."
            : "Your application was reviewed. Please check your account for details.",
          type: isApproved ? "success" : "info",
          action_url: isApproved ? "/dashboard?tab=upgrade" : "/dashboard",
        });
      }
    }

    toast.success(`Application ${status}`);
    void load();
  }

  return (
    <div className="p-6 md:p-8">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-6">
        <h2 className="text-2xl font-bold text-foreground">Membership Applications</h2>
        <div className="flex items-center gap-2 flex-wrap">
          {([
            { id: "all", label: "All", count: counts.all, active: "bg-[#e6f0ff] text-[#2563eb]" },
            { id: "pending", label: "Pending", count: counts.pending, active: "bg-[#fff1e6] text-[#ea580c]" },
            { id: "approved", label: "Approved", count: counts.approved, active: "bg-[#2563eb] text-white" },
            { id: "rejected", label: "Rejected", count: counts.rejected, active: "bg-[#fee2e2] text-[#dc2626]" },
          ] as { id: Filter; label: string; count: number; active: string }[]).map((b) => {
            const isActive = filter === b.id;
            return (
              <button
                key={b.id}
                onClick={() => setFilter(b.id)}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive ? b.active : "bg-muted/40 text-muted-foreground hover:bg-muted/70"
                }`}
              >
                {b.label} <span className="ml-1 opacity-80">({b.count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="py-20 text-center text-sm text-muted-foreground">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center text-center">
          <div className="h-14 w-14 rounded-full bg-muted/40 flex items-center justify-center mb-4">
            <ClipboardList className="h-7 w-7 text-muted-foreground" />
          </div>
          <p className="text-sm text-muted-foreground">No applications {filter !== "all" ? filter : "yet"}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((a) => (
            <div key={a.id} className="border border-border/60 rounded-xl p-5 bg-white">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-semibold">
                    {a.first_name} {a.last_name}
                  </h3>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_BADGE[a.status]}`}>
                    {a.status}
                  </span>
                </div>
                {isAdmin && a.status === "pending" && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => review(a.id, "approved")}
                      disabled={busy === a.id}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#16a34a] text-white text-sm hover:bg-[#15803d] disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" />
                      Approve
                    </button>
                    <button
                      onClick={() => review(a.id, "rejected")}
                      disabled={busy === a.id}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#dc2626] text-white text-sm hover:bg-[#b91c1c] disabled:opacity-50"
                    >
                      <X className="h-4 w-4" />
                      Reject
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-5 text-sm text-muted-foreground mt-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-4 w-4" /> {a.email}
                </span>
                {a.phone && (
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-4 w-4" /> {a.phone}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3 mt-4">
                {a.nonprofit_affiliation && (
                  <Field label="Non-profit Affiliation" value={a.nonprofit_affiliation} />
                )}
                {a.legal_company_name && (
                  <Field label="Legal Company Name" value={a.legal_company_name} />
                )}
                <Field label="What appeals to them" value={a.appeal_reason} full />
                {a.goals_projects && (
                  <Field label="Goals & Projects" value={a.goals_projects} full />
                )}
                {a.additional_info && (
                  <Field label="Additional Info" value={a.additional_info} full />
                )}
              </div>

              <div className="flex items-center gap-5 text-xs text-muted-foreground mt-5 pt-4 border-t border-border/60 flex-wrap">
                <span>Submitted: <span className="text-[#ea580c]">{fmtDate(a.submitted_at)}</span></span>
                <span>Source: <span className="text-foreground">{a.heard_about_us}</span></span>
                {a.reviewed_at && (
                  <span>Reviewed: <span className="text-[#ea580c]">{fmtDate(a.reviewed_at)}</span></span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <div className={full ? "md:col-span-2" : ""}>
      <div className="text-sm font-semibold text-foreground">{label}:</div>
      <div className="text-sm text-muted-foreground mt-0.5 whitespace-pre-wrap">{value}</div>
    </div>
  );
}
