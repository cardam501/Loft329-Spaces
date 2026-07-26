import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Check,
  Upload,
  Rocket,
  CreditCard,
  Link2,
  Sparkles,
  Building2,
  Palette,
  Layers,
  Wallet,
  Loader2,
  ArrowLeft,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  step1Schema,
  step2Schema,
  step3Schema,
  step4Schema,
  zodFieldErrors,
} from "@/lib/onboarding-schema";
import { validateOnboarding, checkSubdomainAvailable, createBusinessFromOnboarding } from "@/lib/onboarding.functions";

export const Route = createFileRoute("/onboarding")({
  component: OnboardingWizard,
});

// ---------- Wizard scaffolding ----------

type StepId = 1 | 2 | 3 | 4 | 5;
interface StepDef {
  id: StepId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}
const STEPS: StepDef[] = [
  { id: 1, label: "Account", icon: Building2 },
  { id: 2, label: "Branding", icon: Palette },
  { id: 3, label: "Modules", icon: Layers },
  { id: 4, label: "Revenue", icon: Wallet },
  { id: 5, label: "Launch", icon: Rocket },
];

const INDUSTRIES = [
  { id: "yoga", label: "Yoga Studio", defaults: ["memberships", "bookings", "events", "payments", "notifications"] },
  { id: "coworking", label: "Coworking", defaults: ["memberships", "bookings", "chat", "payments", "staff", "approvals"] },
  { id: "venue", label: "Event Venue", defaults: ["events", "bookings", "payments", "approvals", "notifications"] },
  { id: "custom", label: "Custom", defaults: [] },
];

const MODULES = [
  { key: "memberships", label: "Memberships", desc: "Tiers, signups, status" },
  { key: "bookings", label: "Bookings", desc: "Spaces & reservations" },
  { key: "events", label: "Events", desc: "Tickets, hosting" },
  { key: "chat", label: "Chat", desc: "In-app messaging" },
  { key: "payments", label: "Payments", desc: "Stripe checkout & invoicing" },
  { key: "notifications", label: "Notifications", desc: "Email & in-app alerts" },
  { key: "staff", label: "Staff", desc: "Team accounts & roles" },
  { key: "approvals", label: "Approvals", desc: "Booking & event flows" },
];

const BASE_FEE = 49;
const MODULE_FEE = 15;
const CONCIERGE_FEE = 150;

interface WizardData {
  // step 1
  businessName: string;
  subdomain: string;
  industry: string;
  adminEmail: string;
  adminPassword: string;
  // step 2
  logoUrl: string;
  bannerUrl: string;
  primaryColor: string;
  secondaryColor: string;
  // step 3
  modules: Record<string, boolean>;
  conciergeSetup: boolean;
  // step 4
  billingCardLast4: string;
  billingZip: string;
  stripeConnected: boolean;
}

function OnboardingWizard() {
  const nav = useNavigate();
  const { user, roles, loading: authLoading } = useAuth();
  const allowed = roles.includes("platform_admin") || roles.includes("super_admin");

  useEffect(() => {
    if (!authLoading && !user) {
      nav({ to: "/auth", replace: true });
    }
  }, [authLoading, user, nav]);

  const [step, setStep] = useState<StepId>(1);
  const [submitting, setSubmitting] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [data, setData] = useState<WizardData>({
    businessName: "",
    subdomain: "",
    industry: "coworking",
    adminEmail: "",
    adminPassword: "",
    logoUrl: "",
    bannerUrl: "",
    primaryColor: "#7c3aed",
    secondaryColor: "#0ea5e9",
    modules: Object.fromEntries(
      MODULES.map((m) => [m.key, ["memberships", "bookings", "payments"].includes(m.key)]),
    ),
    conciergeSetup: false,
    billingCardLast4: "",
    billingZip: "",
    stripeConnected: false,
  });

  const update = <K extends keyof WizardData>(k: K, v: WizardData[K]) =>
    setData((d) => {
      const next = { ...d, [k]: v };
      if (k === "businessName") {
        next.subdomain = String(v)
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 32);
      }
      return next;
    });

  const toggleModule = (key: string) =>
    setData((d) => ({ ...d, modules: { ...d.modules, [key]: !d.modules[key] } }));

  const enabledCount = Object.values(data.modules).filter(Boolean).length;
  const monthly = BASE_FEE + enabledCount * MODULE_FEE;
  const oneTime = data.conciergeSetup ? CONCIERGE_FEE : 0;

  const [errors, setErrors] = useState<Record<string, string>>({});
  const validateStepClient = (s: StepId): Record<string, string> => {
    const schemas: Partial<Record<StepId, { safeParse: (v: unknown) => { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string }> } } }>> = {
      1: step1Schema,
      2: step2Schema,
      3: step3Schema,
      4: step4Schema,
    };
    const schema = schemas[s];
    if (!schema) return {};
    const r = schema.safeParse(data) as { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string }> } & import("zod").ZodError };
    if (r.success) return {};
    return zodFieldErrors(r.error as import("zod").ZodError);
  };

  const next = async () => {
    const e = validateStepClient(step);
    if (Object.keys(e).length) {
      setErrors(e);
      toast.error("Please fix the highlighted fields");
      return;
    }
    // Auto-derive slug from business name on step 1 and ensure uniqueness
    if (step === 1) {
      const base = data.businessName
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32) || "workspace";
      let candidate = base;
      for (let i = 0; i < 5; i++) {
        try {
          const r = await checkSubdomainAvailable({ data: { subdomain: candidate } });
          if (r.available) break;
        } catch {
          break;
        }
        candidate = `${base}-${Math.random().toString(36).slice(2, 6)}`.slice(0, 32);
      }
      update("subdomain", candidate);
    }

    setErrors({});
    setStep((s) => (s < 5 ? ((s + 1) as StepId) : s));
  };
  const prev = () => {
    setErrors({});
    setStep((s) => (s > 1 ? ((s - 1) as StepId) : s));
  };

  const applyIndustryDefaults = (id: string) => {
    update("industry", id);
    const def = INDUSTRIES.find((i) => i.id === id);
    if (!def || def.defaults.length === 0) return;
    setData((d) => ({
      ...d,
      modules: Object.fromEntries(MODULES.map((m) => [m.key, def.defaults.includes(m.key)])),
    }));
  };

  const launch = async () => {
    // Final client-side sweep across all steps
    const allErrs = {
      ...validateStepClient(1),
      ...validateStepClient(2),
      ...validateStepClient(3),
      ...validateStepClient(4),
    };
    if (Object.keys(allErrs).length) {
      setErrors(allErrs);
      // jump back to the earliest failing step
      const firstStep = ([1, 2, 3, 4] as StepId[]).find((s) => Object.keys(validateStepClient(s)).length);
      if (firstStep) setStep(firstStep);
      toast.error("Please fix the highlighted fields before launching");
      return;
    }
    setSubmitting(true);
    try {
      const result = await validateOnboarding({ data });
      if (!result.ok) {
        setErrors(result.errors ?? {});
        toast.error(Object.values(result.errors ?? {})[0] ?? "Validation failed");
        setSubmitting(false);
        return;
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Server validation failed");
      setSubmitting(false);
      return;
    }
    setLaunching(true);
    try {
      // Server function creates the business AND provisions the admin user
      // (via admin API) so the currently-signed-in platform admin's session
      // isn't replaced by the new signup.
      const createRes = await createBusinessFromOnboarding({ data: { data, monthly } });
      if (!createRes.ok) {
        if (createRes.errors) setErrors(createRes.errors);
        throw new Error(createRes.message ?? Object.values(createRes.errors ?? {})[0] ?? "Could not create business");
      }


      // Deployment animation pause
      await new Promise((r) => setTimeout(r, 1800));

      toast.success(`${data.businessName} is live!`);
      // Query-param tenant model (no wildcard DNS). Persist the slug so the
      // landing page can pick it up before the DB fetch resolves.
      if (typeof window !== "undefined") {
        const slug = data.subdomain;
        window.localStorage.setItem("lovable.active_tenant", slug);
        // If we're already on the production Vercel host, redirect back to it
        // absolutely. Otherwise stay on the current origin (preview / localhost).
        const target =
          window.location.hostname === "loft5.vercel.app"
            ? `https://loft5.vercel.app/?tenant=${encodeURIComponent(slug)}`
            : `${window.location.origin}/?tenant=${encodeURIComponent(slug)}`;
        window.location.assign(target);
      } else {
        nav({ to: "/" });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Launch failed");
      setLaunching(false);
    }
  };

  if (launching) return <LaunchAnimation name={data.businessName} />;

  if (authLoading) {
    return (
      <div className="min-h-screen grid place-items-center text-muted-foreground" style={{ background: "var(--gradient-hero)" }}>
        Loading…
      </div>
    );
  }

  if (!user || !allowed) {
    return (
      <div className="min-h-screen grid place-items-center px-4" style={{ background: "var(--gradient-hero)" }}>
        <div className="max-w-md w-full rounded-2xl border border-border/60 bg-card/80 backdrop-blur p-8 text-center shadow-[var(--shadow-soft)]">
          <div className="mx-auto w-14 h-14 rounded-full bg-amber-500/15 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7 text-amber-600 dark:text-amber-400" />
          </div>
          <h1 className="serif text-2xl mt-4">Restricted area</h1>
          <p className="text-sm text-muted-foreground mt-2">
            Business onboarding is reserved for Platform Admins. Sign in with a platform-admin account to continue.
          </p>
          <div className="mt-6 flex items-center justify-center gap-2">
            <Link to="/" className="text-sm text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">
              Back to home
            </Link>
            {!user && (
              <>
                <span className="text-muted-foreground/60">·</span>
                <Link to="/auth" className="text-sm font-medium text-primary hover:underline">
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }


  return (
    <div className="min-h-screen" style={{ background: "var(--gradient-hero)" }}>
      <header className="border-b border-border/40 bg-background/70 backdrop-blur sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <Sparkles className="h-4 w-4" /> 329 Launchpad
          </Link>
          <Badge variant="outline" className="text-[10px] tracking-widest uppercase">
            Step {step} / 5
          </Badge>
        </div>
        <StepHeader current={step} onJump={(s) => s < step && setStep(s)} />
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        {step === 1 && <StepAccount data={data} update={update} setIndustry={applyIndustryDefaults} errors={errors} />}
        {step === 2 && <StepBranding data={data} update={update} errors={errors} />}
        {step === 3 && (
          <StepModules
            data={data}
            toggleModule={toggleModule}
            update={update}
            monthly={monthly}
            oneTime={oneTime}
            enabledCount={enabledCount}
            errors={errors}
          />
        )}
        {step === 4 && <StepRevenue data={data} update={update} monthly={monthly} oneTime={oneTime} errors={errors} />}
        {step === 5 && <StepLaunch data={data} monthly={monthly} oneTime={oneTime} />}

        <div className="mt-8 flex items-center justify-between gap-3">
          <Button variant="outline" onClick={prev} disabled={step === 1 || submitting}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back
          </Button>
          {step < 5 ? (
            <Button onClick={next} disabled={submitting}>
              Continue <ArrowRight className="h-4 w-4 ml-1" />
            </Button>
          ) : (
            <Button onClick={launch} disabled={submitting} size="lg">
              <Rocket className="h-4 w-4 mr-2" /> Launch Platform
            </Button>
          )}
        </div>
      </main>
    </div>
  );
}

// ---------- Responsive stepper header ----------

function StepHeader({ current, onJump }: { current: StepId; onJump: (s: StepId) => void }) {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pb-4">
      {/* Mobile: dots */}
      <div className="flex sm:hidden items-center justify-center gap-2 pt-1">
        {STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-label={`Step ${s.id}: ${s.label}`}
            onClick={() => onJump(s.id)}
            className={cn(
              "h-2 rounded-full transition-all",
              s.id === current ? "w-8 bg-primary" : s.id < current ? "w-2 bg-primary/60" : "w-2 bg-muted-foreground/30",
            )}
          />
        ))}
      </div>
      {/* Desktop: full row */}
      <ol className="hidden sm:grid grid-cols-5 gap-2 pt-2">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const done = s.id < current;
          const active = s.id === current;
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onJump(s.id)}
                className={cn(
                  "w-full flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                  active && "border-primary bg-primary/5",
                  done && "border-primary/40 bg-primary/5 text-foreground",
                  !active && !done && "border-border text-muted-foreground hover:bg-muted/40",
                )}
              >
                <span
                  className={cn(
                    "h-7 w-7 grid place-items-center rounded-full text-xs font-semibold shrink-0",
                    active && "bg-primary text-primary-foreground",
                    done && "bg-primary/20 text-primary",
                    !active && !done && "bg-muted",
                  )}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-widest text-muted-foreground">Step {s.id}</span>
                  <span className="block text-sm font-semibold truncate">{s.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ---------- Step 1: Account ----------

function StepAccount({
  data,
  update,
  setIndustry,
  errors,
}: {
  data: WizardData;
  update: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void;
  setIndustry: (id: string) => void;
  errors: Record<string, string>;
}) {
  return (
    <Card>
      <CardContent className="p-6 sm:p-8 space-y-6">
        <SectionTitle title="Account Setup" subtitle="Tell us about your business and create your admin login." />
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Business Name" error={errors.businessName}>
            <Input
              value={data.businessName}
              onChange={(e) => update("businessName", e.target.value)}
              placeholder="Ananda Yoga Studio"
              maxLength={80}
              aria-invalid={!!errors.businessName}
            />
          </Field>
        </div>
        <Field label="Industry Template" error={errors.industry}>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {INDUSTRIES.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => setIndustry(i.id)}
                className={cn(
                  "rounded-lg border px-3 py-3 text-sm font-medium transition-colors",
                  data.industry === i.id
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/40",
                )}
              >
                {i.label}
              </button>
            ))}
          </div>
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Admin Email" error={errors.adminEmail}>
            <Input
              type="email"
              value={data.adminEmail}
              onChange={(e) => update("adminEmail", e.target.value)}
              placeholder="you@example.com"
              maxLength={120}
              aria-invalid={!!errors.adminEmail}
            />
          </Field>
          <Field
            label="Admin Password"
            hint="8+ chars, upper, lower, number"
            error={errors.adminPassword}
          >
            <Input
              type="password"
              value={data.adminPassword}
              onChange={(e) => update("adminPassword", e.target.value)}
              placeholder="••••••••"
              maxLength={64}
              aria-invalid={!!errors.adminPassword}
            />
          </Field>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------- Step 2: Branding ----------

function StepBranding({
  data,
  update,
  errors,
}: {
  data: WizardData;
  update: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void;
  errors: Record<string, string>;
}) {
  return (
    <div className="grid lg:grid-cols-[1fr_320px] gap-6">
      <Card>
        <CardContent className="p-6 sm:p-8 space-y-6">
          <SectionTitle title="Branding" subtitle="Upload visuals and pick your color system." />
          <div className="grid sm:grid-cols-2 gap-4">
            <FileDrop
              label="Logo"
              value={data.logoUrl}
              onChange={(url) => update("logoUrl", url)}
              hint="Square PNG, transparent bg"
              error={errors.logoUrl}
              required
              accept={["image/png", "image/svg+xml", "image/webp"]}
              maxSizeMB={2}
              minWidth={256}
              minHeight={256}
              aspect="square"
              requirements={[
                "PNG, SVG, or WebP",
                "Min 256 × 256 px (square)",
                "Transparent background preferred",
                "Max 2 MB",
              ]}
            />
            <FileDrop
              label="Header Banner"
              value={data.bannerUrl}
              onChange={(url) => update("bannerUrl", url)}
              hint="16:9 hero image (optional)"
              error={errors.bannerUrl}
              accept={["image/png", "image/jpeg", "image/webp"]}
              maxSizeMB={5}
              minWidth={1200}
              minHeight={600}
              requirements={[
                "PNG, JPG, or WebP",
                "Min 1200 × 600 px (≈16:9)",
                "Max 5 MB",
              ]}
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <ColorField label="Primary" value={data.primaryColor} onChange={(v) => update("primaryColor", v)} error={errors.primaryColor} />
            <ColorField label="Secondary" value={data.secondaryColor} onChange={(v) => update("secondaryColor", v)} error={errors.secondaryColor} />
          </div>
        </CardContent>
      </Card>
      <LivePreview data={data} />
    </div>
  );
}

function FileDrop({
  label,
  value,
  onChange,
  hint,
  error,
  required,
  accept = ["image/png", "image/jpeg", "image/svg+xml", "image/webp"],
  maxSizeMB = 5,
  minWidth,
  minHeight,
  aspect,
  requirements,
}: {
  label: string;
  value: string;
  onChange: (url: string) => void;
  hint?: string;
  error?: string;
  required?: boolean;
  accept?: string[];
  maxSizeMB?: number;
  minWidth?: number;
  minHeight?: number;
  aspect?: "square" | "wide";
  requirements?: string[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ name: string; size: number; width: number; height: number; type: string } | null>(null);

  const validateImage = (file: File, url: string) =>
    new Promise<{ width: number; height: number }>((resolve, reject) => {
      if (file.type === "image/svg+xml") return resolve({ width: 0, height: 0 });
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error("Could not read image"));
      img.src = url;
    });

  const handle = async (file: File | undefined) => {
    if (!file) return;
    setLocalError(null);
    if (!accept.includes(file.type)) {
      const friendly = accept.map((a) => a.split("/")[1].toUpperCase()).join(", ");
      setLocalError(`Unsupported format. Use ${friendly}.`);
      return;
    }
    if (file.size > maxSizeMB * 1024 * 1024) {
      setLocalError(`File too large (max ${maxSizeMB} MB).`);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const { width, height } = await validateImage(file, objectUrl);
      if (minWidth && width && width < minWidth) {
        setLocalError(`Image must be at least ${minWidth}px wide (got ${width}px).`);
        return;
      }
      if (minHeight && height && height < minHeight) {
        setLocalError(`Image must be at least ${minHeight}px tall (got ${height}px).`);
        return;
      }
      if (aspect === "square" && width && height) {
        const ratio = width / height;
        if (ratio < 0.9 || ratio > 1.1) {
          setLocalError(`Logo should be roughly square (got ${width}×${height}).`);
          return;
        }
      }
      // Convert to a persistable data URL — blob: URLs die on reload/save.
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read image"));
        reader.readAsDataURL(file);
      });
      setMeta({ name: file.name, size: file.size, width, height, type: file.type });
      onChange(dataUrl);
    } catch {
      setLocalError("Could not read image file.");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const shownError = localError ?? error;
  const fmtSize = (b: number) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`);

  return (
    <Field label={`${label}${required ? " *" : ""}`} hint={hint} error={shownError}>
      {requirements && requirements.length > 0 && (
        <ul className="mb-2 rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] text-muted-foreground space-y-0.5">
          {requirements.map((r) => (
            <li key={r} className="flex gap-1.5">
              <span className="text-primary">•</span>
              <span>{r}</span>
            </li>
          ))}
        </ul>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          handle(e.dataTransfer.files?.[0]);
        }}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "rounded-xl border-2 border-dashed p-4 text-center cursor-pointer transition-colors min-h-[140px] flex flex-col items-center justify-center gap-2",
          drag ? "border-primary bg-primary/5" : shownError ? "border-destructive/60" : "border-border hover:bg-muted/40",
        )}
      >
        {value ? (
          <>
            <img src={value} alt={label} className="max-h-24 object-contain" />
            {meta && (
              <div className="text-[10px] text-muted-foreground leading-tight">
                {meta.width > 0 ? `${meta.width}×${meta.height} • ` : ""}
                {fmtSize(meta.size)} • {meta.type.split("/")[1].toUpperCase()}
              </div>
            )}
            <span className="text-[11px] text-primary underline-offset-2 hover:underline">Replace</span>
          </>
        ) : (
          <>
            <Upload className="h-5 w-5 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">Drop or click to upload</span>
            <span className="text-[10px] text-muted-foreground/70">
              {accept.map((a) => a.split("/")[1].toUpperCase()).join(" / ")} • max {maxSizeMB} MB
            </span>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={accept.join(",")}
          className="hidden"
          onChange={(e) => handle(e.target.files?.[0] ?? undefined)}
        />
      </div>
    </Field>
  );
}

function ColorField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field label={label} error={error}>
      <div className="flex items-center gap-3">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-14 rounded-lg border border-border cursor-pointer bg-transparent"
        />
        <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono uppercase" maxLength={9} />
      </div>
    </Field>
  );
}

function LivePreview({ data }: { data: WizardData }) {
  return (
    <div className="lg:sticky lg:top-32 self-start">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2 text-center">Live Mobile Preview</div>
      <div className="mx-auto w-[260px] h-[520px] rounded-[36px] border-8 border-foreground/80 bg-background shadow-2xl overflow-hidden flex flex-col">
        <div className="h-24 relative" style={{ background: `linear-gradient(135deg, ${data.primaryColor}, ${data.secondaryColor})` }}>
          {data.bannerUrl && (
            <img src={data.bannerUrl} alt="" className="absolute inset-0 w-full h-full object-cover opacity-70" />
          )}
        </div>
        <div className="p-3 -mt-7 flex items-center gap-2">
          <div
            className="h-12 w-12 rounded-xl bg-background border-2 border-background shadow-md grid place-items-center overflow-hidden"
            style={{ background: data.primaryColor }}
          >
            {data.logoUrl ? (
              <img src={data.logoUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <Sparkles className="h-5 w-5 text-white" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">{data.businessName || "Your Business"}</div>
            <div className="text-[10px] text-muted-foreground truncate">{data.subdomain || "workspace"}</div>
          </div>
        </div>
        <div className="px-3 pb-3 space-y-2 flex-1">
          <div className="h-8 rounded-md" style={{ background: data.primaryColor }} />
          <div className="grid grid-cols-2 gap-2">
            <div className="h-16 rounded-md bg-muted/60" />
            <div className="h-16 rounded-md" style={{ background: `${data.secondaryColor}33` }} />
          </div>
          <div className="h-2 rounded bg-muted/60 w-3/4" />
          <div className="h-2 rounded bg-muted/60 w-1/2" />
        </div>
      </div>
    </div>
  );
}

// ---------- Step 3: Modules ----------

function StepModules({
  data,
  toggleModule,
  update,
  monthly,
  oneTime,
  enabledCount,
  errors,
}: {
  data: WizardData;
  toggleModule: (key: string) => void;
  update: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void;
  monthly: number;
  oneTime: number;
  enabledCount: number;
  errors: Record<string, string>;
}) {
  return (
    <Card>
      <CardContent className="p-6 sm:p-8 space-y-6">
        <SectionTitle title="Modules" subtitle="Activate the features your business needs. Pricing updates instantly." />
        {errors.modules && (
          <p role="alert" className="text-xs text-destructive inline-flex items-center gap-1">
            <AlertCircle className="h-3 w-3" /> {errors.modules}
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {MODULES.map((m) => {
            const on = data.modules[m.key] ?? false;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => toggleModule(m.key)}
                className={cn(
                  "rounded-xl border p-3 text-left transition-all",
                  on ? "border-primary bg-primary/10 shadow-sm" : "border-border hover:bg-muted/40",
                )}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-semibold">{m.label}</span>
                  <span
                    className={cn(
                      "h-4 w-4 rounded-full border grid place-items-center",
                      on ? "border-primary bg-primary" : "border-muted-foreground/40",
                    )}
                  >
                    {on && <Check className="h-3 w-3 text-primary-foreground" />}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug">{m.desc}</p>
                <div className="text-[11px] mt-2 font-medium">+${MODULE_FEE}/mo</div>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border bg-muted/30 p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold">One-time Concierge Setup</div>
            <p className="text-xs text-muted-foreground">White-glove onboarding, data import, and training.</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm font-bold">${CONCIERGE_FEE}</span>
            <Switch checked={data.conciergeSetup} onCheckedChange={(v) => update("conciergeSetup", v)} />
          </div>
        </div>

        <PricingCalculator monthly={monthly} oneTime={oneTime} enabledCount={enabledCount} />
      </CardContent>
    </Card>
  );
}

function PricingCalculator({
  monthly,
  oneTime,
  enabledCount,
}: {
  monthly: number;
  oneTime: number;
  enabledCount: number;
}) {
  return (
    <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/10 to-secondary/10 p-5">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">Live Pricing</div>
      <div className="grid grid-cols-3 gap-3 text-sm">
        <Row label="Base Tier Fee" value={`$${BASE_FEE}/mo`} />
        <Row label={`Modules (${enabledCount} × $${MODULE_FEE})`} value={`$${enabledCount * MODULE_FEE}/mo`} />
        <Row label="One-time Setup" value={oneTime ? `$${oneTime}` : "—"} />
      </div>
      <div className="border-t border-border/60 mt-4 pt-3 flex items-end justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Total Today</div>
          <div className="text-2xl font-black">${monthly + oneTime}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Then</div>
          <div className="text-lg font-semibold">${monthly}/mo</div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

// ---------- Step 4: Revenue ----------

function StepRevenue({
  data,
  update,
  monthly,
  oneTime,
  errors,
}: {
  data: WizardData;
  update: <K extends keyof WizardData>(k: K, v: WizardData[K]) => void;
  monthly: number;
  oneTime: number;
  errors: Record<string, string>;
}) {
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm">
        <strong>All platform fees are billed by 329 Platform.</strong> All customer bookings, tickets, and membership funds
        flow 100% directly into your connected Stripe account.
      </div>
      <div className="grid lg:grid-cols-2 gap-6">
        {/* Section A — Business pays platform */}
        <Card>
          <CardContent className="p-6 space-y-4">
            <div className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-primary" />
              <h3 className="font-semibold">Section A · Business → Platform</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Secure card on file via Stripe Billing for your ${monthly}/mo platform subscription{oneTime ? ` + $${oneTime} setup` : ""}.
            </p>
            <Field label="Card Number" error={errors.billingCardLast4}>
              <Input
                placeholder="4242 4242 4242 4242"
                maxLength={19}
                inputMode="numeric"
                aria-invalid={!!errors.billingCardLast4}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "").slice(0, 16);
                  update("billingCardLast4", digits.slice(-4));
                  e.target.value = digits.replace(/(.{4})/g, "$1 ").trim();
                }}
              />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Exp">
                <Input placeholder="MM/YY" maxLength={5} />
              </Field>
              <Field label="CVC">
                <Input placeholder="123" maxLength={4} />
              </Field>
              <Field label="ZIP" error={errors.billingZip}>
                <Input
                  placeholder="94110"
                  maxLength={10}
                  value={data.billingZip}
                  onChange={(e) => update("billingZip", e.target.value)}
                  aria-invalid={!!errors.billingZip}
                />
              </Field>
            </div>
            <Badge variant="outline" className="text-[10px]">Powered by Stripe Billing</Badge>
          </CardContent>
        </Card>

        {/* Section B — Customers pay business */}
        <Card>
          <CardContent className="p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Link2 className="h-5 w-5 text-secondary-foreground" />
              <h3 className="font-semibold">Section B · Customer → Business</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Connect your Stripe account. 100% of bookings, tickets, and memberships are deposited directly to you —
              the platform never touches the funds.
            </p>
            <button
              type="button"
              onClick={() => update("stripeConnected", !data.stripeConnected)}
              className={cn(
                "w-full rounded-xl border-2 px-4 py-6 text-center transition-all",
                data.stripeConnected
                  ? "border-emerald-500 bg-emerald-500/10"
                  : "border-dashed border-border hover:bg-muted/40",
              )}
            >
              {data.stripeConnected ? (
                <>
                  <Check className="h-6 w-6 mx-auto text-emerald-600 mb-1" />
                  <div className="text-sm font-semibold">Stripe Account Connected</div>
                  <div className="text-[11px] text-muted-foreground">acct_•••• via Stripe Connect Standard</div>
                </>
              ) : (
                <>
                  <Link2 className="h-6 w-6 mx-auto mb-1" />
                  <div className="text-sm font-semibold">Connect Stripe Account</div>
                  <div className="text-[11px] text-muted-foreground">OAuth · Stripe Connect Standard</div>
                </>
              )}
            </button>
            <p className="text-[11px] text-muted-foreground">Optional — you can connect later from settings.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ---------- Step 5: Launch ----------

function StepLaunch({ data, monthly, oneTime }: { data: WizardData; monthly: number; oneTime: number }) {
  const enabled = MODULES.filter((m) => data.modules[m.key]);
  return (
    <Card>
      <CardContent className="p-6 sm:p-8 space-y-6">
        <SectionTitle title="Ready to launch" subtitle="Review your setup. You can change everything later." />
        <div className="grid sm:grid-cols-2 gap-4">
          <Summary label="Business">{data.businessName}</Summary>
          <Summary label="Workspace ID">{data.subdomain}</Summary>
          <Summary label="Industry">{INDUSTRIES.find((i) => i.id === data.industry)?.label}</Summary>
          <Summary label="Admin">{data.adminEmail}</Summary>
          <Summary label="Brand">
            <span className="inline-flex items-center gap-2">
              <span className="h-4 w-4 rounded-full border" style={{ background: data.primaryColor }} />
              <span className="h-4 w-4 rounded-full border" style={{ background: data.secondaryColor }} />
            </span>
          </Summary>
          <Summary label="Modules">{enabled.length} active</Summary>
        </div>
        <div className="flex flex-wrap gap-2">
          {enabled.map((m) => (
            <Badge key={m.key} variant="secondary">{m.label}</Badge>
          ))}
        </div>
        <div className="rounded-xl border bg-muted/30 p-4 grid grid-cols-3 gap-4 text-sm">
          <Row label="Monthly" value={`$${monthly}/mo`} />
          <Row label="One-time" value={oneTime ? `$${oneTime}` : "—"} />
          <Row label="Stripe Connect" value={data.stripeConnected ? "Connected" : "Pending"} />
        </div>
      </CardContent>
    </Card>
  );
}

function LaunchAnimation({ name }: { name: string }) {
  return (
    <div className="min-h-screen grid place-items-center" style={{ background: "var(--gradient-hero)" }}>
      <div className="text-center space-y-4 px-6">
        <div className="relative mx-auto h-24 w-24">
          <div className="absolute inset-0 rounded-full border-4 border-primary/30 animate-ping" />
          <div className="absolute inset-0 rounded-full bg-primary/10 grid place-items-center">
            <Rocket className="h-10 w-10 text-primary animate-bounce" />
          </div>
        </div>
        <h1 className="text-2xl font-black">Launching {name || "your platform"}…</h1>
        <p className="text-sm text-muted-foreground inline-flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Provisioning workspace, modules, and billing
        </p>
      </div>
    </div>
  );
}

// ---------- Small UI helpers ----------

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h2 className="text-xl sm:text-2xl font-black">{title}</h2>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label className="text-xs uppercase tracking-widest text-muted-foreground">{label}</Label>
        {hint && !error && <span className="text-[10px] text-muted-foreground">{hint}</span>}
      </div>
      <div className={error ? "[&_input]:border-destructive [&_input]:focus-visible:ring-destructive/30" : undefined}>
        {children}
      </div>
      {error && (
        <p role="alert" className="flex items-start gap-1 text-[11px] text-destructive">
          <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" /> {error}
        </p>
      )}
    </div>
  );
}

function Summary({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold mt-0.5">{children}</div>
    </div>
  );
}
