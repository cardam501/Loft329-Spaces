import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Heart, Check, Clock, X } from "lucide-react";

export const Route = createFileRoute("/apply/philanthropic")({
  head: () => ({
    meta: [
      { title: "Philanthropic Application — Spaces" },
      { name: "description", content: "Apply for Philanthropic membership. Approval required before activation." },
    ],
  }),
  component: ApplyPhilanthropicPage,
});

type Status = "pending" | "approved" | "rejected" | "waitlisted";

function ApplyPhilanthropicPage() {
  const nav = useNavigate();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [existing, setExisting] = useState<{ status: Status; submitted_at: string } | null>(null);
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
    nonprofit_affiliation: "",
    appeal_reason: "",
  });

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        nav({ to: "/auth" });
        return;
      }
      const email = session.user.email ?? "";
      const { data: profile } = await supabase
        .from("profiles")
        .select("first_name,last_name,phone,email")
        .eq("id", session.user.id)
        .maybeSingle();
      setForm((f) => ({
        ...f,
        first_name: profile?.first_name ?? "",
        last_name: profile?.last_name ?? "",
        email: profile?.email ?? email,
        phone: profile?.phone ?? "",
      }));
      const { data: apps } = await supabase
        .from("applications")
        .select("status,submitted_at")
        .eq("email", email)
        .order("submitted_at", { ascending: false })
        .limit(1);
      if (apps && apps[0]) setExisting(apps[0] as { status: Status; submitted_at: string });
      setLoading(false);
    })();
  }, [nav]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.first_name.trim() || !form.last_name.trim() || !form.email.trim() || !form.phone.trim()) {
      toast.error("Please fill in all required fields");
      return;
    }
    if (!form.nonprofit_affiliation.trim()) {
      toast.error("Philanthropic association / organization is required");
      return;
    }
    setSubmitting(true);
    const { error } = await supabase.from("applications").insert({
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      nonprofit_affiliation: form.nonprofit_affiliation.trim(),
      appeal_reason: form.appeal_reason.trim() || "Philanthropic membership application",
      heard_about_us: "other",
      status: "pending",
    });
    setSubmitting(false);
    if (error) return toast.error(error.message);
    toast.success("Application submitted. An admin will review shortly.");
    setExisting({ status: "pending", submitted_at: new Date().toISOString() });
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;

  return (
    <div className="min-h-screen bg-[#f8fafc] py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <div className="h-12 w-12 rounded-xl bg-[#ccfbf1] flex items-center justify-center">
            <Heart className="h-6 w-6 text-[#0d9488]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[#0f172a]">Philanthropic Membership Application</h1>
            <p className="text-sm text-slate-500">Approval required before payment & activation.</p>
          </div>
        </div>

        {existing && existing.status === "pending" && (
          <StatusCard tone="pending" icon={<Clock className="h-5 w-5" />} title="Application under review">
            We received your application on {new Date(existing.submitted_at).toLocaleDateString()}.
            You'll be notified once an admin reviews it. Payment and activation are unlocked after approval.
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/dashboard" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0f172a] hover:bg-[#1e293b] text-white text-sm font-medium">
                Return to Dashboard
              </Link>
              <Link to="/" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#0f172a] text-sm font-medium">
                Back to Home
              </Link>
            </div>
          </StatusCard>
        )}
        {existing && existing.status === "approved" && (
          <StatusCard tone="approved" icon={<Check className="h-5 w-5" />} title="Application approved">
            You're cleared to complete payment and activate your Philanthropic membership.
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/dashboard" search={{ tab: "upgrade" } as never} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0d9488] hover:bg-[#0f766e] text-white text-sm font-medium">
                Continue to payment
              </Link>
              <Link to="/dashboard" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#0f172a] text-sm font-medium">
                Return to Dashboard
              </Link>
            </div>
          </StatusCard>
        )}
        {existing && existing.status === "rejected" && (
          <StatusCard tone="rejected" icon={<X className="h-5 w-5" />} title="Application not approved">
            Your most recent application was not approved. Please contact an admin if you believe this is an error.
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/dashboard" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0f172a] hover:bg-[#1e293b] text-white text-sm font-medium">
                Return to Dashboard
              </Link>
            </div>
          </StatusCard>
        )}

        {(!existing || existing.status === "rejected" || existing.status === "waitlisted") && (
          <form onSubmit={submit} className="bg-white rounded-2xl border border-[#e2e8f0] p-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="First name *">
                <input required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Last name *">
                <input required value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} className={inputCls} />
              </Field>
            </div>
            <Field label="Email *">
              <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Phone *">
              <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} placeholder="+1 555 555 5555" />
            </Field>
            <Field label="Philanthropic association / organization *">
              <input required value={form.nonprofit_affiliation} onChange={(e) => setForm({ ...form, nonprofit_affiliation: e.target.value })} className={inputCls} placeholder="Organization name" />
            </Field>
            <Field label="Verification info (optional)">
              <textarea rows={3} value={form.appeal_reason} onChange={(e) => setForm({ ...form, appeal_reason: e.target.value })} className={inputCls} placeholder="EIN, role, website, or any context that helps verification" />
            </Field>
            <div className="pt-2 flex items-center justify-between">
              <Link to="/dashboard" className="text-sm text-slate-500 hover:text-slate-700">Cancel</Link>
              <button disabled={submitting} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0d9488] hover:bg-[#0f766e] text-white text-sm font-medium disabled:opacity-60">
                {submitting ? "Submitting…" : "Submit application"}
              </button>
            </div>
            <p className="text-xs text-slate-500 pt-1">
              Your membership will not activate until an admin approves this application. You'll receive a notification when a decision is made.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-[#e2e8f0] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#14b8a6] focus:border-[#14b8a6] bg-white";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-[#0f172a] mb-1 block">{label}</span>
      {children}
    </label>
  );
}

function StatusCard({
  tone,
  icon,
  title,
  children,
}: {
  tone: "pending" | "approved" | "rejected";
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  const palette =
    tone === "approved"
      ? "bg-[#e6f7ee] border-[#86efac] text-[#15803d]"
      : tone === "rejected"
      ? "bg-[#fee2e2] border-[#fecaca] text-[#b91c1c]"
      : "bg-[#fff7ed] border-[#fed7aa] text-[#c2410c]";
  return (
    <div className={`rounded-2xl border ${palette} p-5 mb-6`}>
      <div className="flex items-center gap-2 font-semibold mb-1">
        {icon}
        {title}
      </div>
      <div className="text-sm">{children}</div>
    </div>
  );
}
