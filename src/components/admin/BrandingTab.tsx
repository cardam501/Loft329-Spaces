import { showWriteError } from "@/lib/rls-error";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant, applyBranding, type TenantBranding } from "@/lib/tenant-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Palette, ImageIcon, Save, RotateCcw } from "lucide-react";
import { ImageCropperDialog } from "@/components/media/ImageCropperDialog";
import { ACCEPTED_IMAGE_MIMES, validateImageFile } from "@/lib/image-processing";

const LOGO_TARGET = { width: 512, height: 512 } as const;
const LOGO_MAX_BYTES = 4 * 1024 * 1024;
const LOGO_MIN = 128;

interface BrandingShape extends TenantBranding {
  [key: string]: unknown;
}

const DEFAULTS: BrandingShape = {
  logo_url: null,
  banner_url: null,
  primary_color: "#2d2d2d",
  secondary_color: "#b87333",
  surface_bg: "#f5f3ee",
  tagline: "",
};

function normalize(raw: unknown): BrandingShape {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    ...DEFAULTS,
    ...r,
    logo_url: typeof r.logo_url === "string" ? r.logo_url : null,
    banner_url: typeof r.banner_url === "string" ? r.banner_url : null,
    primary_color: typeof r.primary_color === "string" ? r.primary_color : DEFAULTS.primary_color,
    secondary_color: typeof r.secondary_color === "string" ? r.secondary_color : DEFAULTS.secondary_color,
    surface_bg: typeof r.surface_bg === "string" ? r.surface_bg : DEFAULTS.surface_bg,
    tagline: typeof r.tagline === "string" ? r.tagline : "",
  };
}

function applyPreview(b: BrandingShape) {
  applyBranding({ branding: b });
}


export function BrandingTab() {
  const { tenant, refreshTenant } = useTenant();
  const tenantId = tenant.business_id;
  const [branding, setBranding] = useState<BrandingShape>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cropperFile, setCropperFile] = useState<File | null>(null);


  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("businesses")
        .select("branding")
        .eq("id", tenantId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        toast.error("Failed to load branding");
      }
      setBranding(normalize((data as { branding?: unknown } | null)?.branding));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [tenantId]);

  const update = <K extends keyof BrandingShape>(key: K, value: BrandingShape[K]) => {
    setBranding((prev) => {
      const next = { ...prev, [key]: value };
      applyPreview(next);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      // Merge with existing to preserve fields we don't edit here (billing, etc.)
      const { data: existing } = await supabase
        .from("businesses")
        .select("branding")
        .eq("id", tenantId)
        .maybeSingle();
      const merged = {
        ...(((existing as { branding?: Record<string, unknown> } | null)?.branding) ?? {}),
        logo_url: branding.logo_url || null,
        banner_url: branding.banner_url || null,
        primary_color: branding.primary_color,
        secondary_color: branding.secondary_color,
        surface_bg: branding.surface_bg,
        tagline: branding.tagline,
      };
      const { error } = await supabase
        .from("businesses")
        .update({ branding: merged })
        .eq("id", tenantId);
      if (error) throw error;
      applyPreview(branding);
      toast.success("Branding saved");
      // Re-hydrate the TenantProvider without a full browser refresh.
      await refreshTenant();

    } catch (e) {
      showWriteError(e, "Failed to save branding");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setBranding(DEFAULTS);
    applyPreview(DEFAULTS);
  };

  if (loading) {
    return <div className="py-20 text-center text-sm text-muted-foreground">Loading branding…</div>;
  }

  return (
    <>
    {cropperFile && (
      <ImageCropperDialog
        open
        file={cropperFile}
        aspect={1}
        targetWidth={LOGO_TARGET.width}
        targetHeight={LOGO_TARGET.height}
        outputMime="image/png"
        title="Crop your logo"
        description="Logos are cropped to a square and resized to 512×512."
        onCancel={() => setCropperFile(null)}
        onConfirm={({ dataUrl }) => {
          update("logo_url", dataUrl);
          setCropperFile(null);
        }}
      />
    )}
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-6">
        <div className="rounded-xl border border-border/60 bg-white p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-muted-foreground" />
            <h3 className="font-semibold">Colors</h3>
          </div>

          <ColorField
            label="Primary color"
            hint="Used for buttons, badges, and brand accents."
            value={branding.primary_color}
            onChange={(v) => update("primary_color", v)}
          />
          <ColorField
            label="Secondary color"
            hint="Complementary accent color."
            value={branding.secondary_color}
            onChange={(v) => update("secondary_color", v)}
          />
          <ColorField
            label="Background"
            hint="Page background surface color."
            value={branding.surface_bg}
            onChange={(v) => update("surface_bg", v)}
          />
        </div>

        <div className="rounded-xl border border-border/60 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-muted-foreground" />
            <h3 className="font-semibold">Logo</h3>
          </div>
          <div className="space-y-2">
            <Label htmlFor="logo_file">Upload logo</Label>
            <div className="flex items-center gap-3">
              {branding.logo_url && (
                <img
                  src={branding.logo_url}
                  alt="Current logo"
                  className="h-12 w-12 rounded-lg object-cover border border-border shadow-sm"
                />
              )}
              <Input
                id="logo_file"
                type="file"
                accept={ACCEPTED_IMAGE_MIMES.join(",")}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.currentTarget.value = "";
                  if (!file) return;
                  const result = await validateImageFile(file, {
                    maxBytes: LOGO_MAX_BYTES,
                    mimes: ACCEPTED_IMAGE_MIMES,
                    minWidth: LOGO_MIN,
                    minHeight: LOGO_MIN,
                  });
                  if (!result.ok) {
                    toast.error(result.error ?? "Invalid image");
                    return;
                  }
                  if (result.isSvg) {
                    // Read SVGs directly.
                    const reader = new FileReader();
                    reader.onload = () => update("logo_url", (reader.result as string) || null);
                    reader.readAsDataURL(file);
                    return;
                  }
                  setCropperFile(file);
                }}
              />
              {branding.logo_url && (
                <Button variant="outline" size="sm" onClick={() => update("logo_url", null)}>
                  Remove
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              PNG, JPG, WebP, or SVG. Min 128×128. Cropped to a square and resized to 512×512. Remember to click Save.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="tagline">Tagline</Label>
            <Input
              id="tagline"
              placeholder="A short brand tagline"
              value={branding.tagline}
              onChange={(e) => update("tagline", e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={saving}>
            <Save className="h-4 w-4 mr-2" />
            {saving ? "Saving…" : "Save branding"}
          </Button>
          <Button variant="outline" onClick={reset} disabled={saving}>
            <RotateCcw className="h-4 w-4 mr-2" />
            Reset to defaults
          </Button>
        </div>
      </div>

      {/* Live preview */}
      <div className="space-y-4">
        <div className="rounded-2xl border border-border/60 overflow-hidden shadow-sm">
          {/* Mock header */}
          <div
            className="flex items-center justify-between px-4 py-3 border-b border-black/5"
            style={{ background: branding.surface_bg, color: "#111" }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {branding.logo_url ? (
                <img
                  src={branding.logo_url}
                  alt="Logo preview"
                  className="h-8 w-8 rounded object-cover"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                />
              ) : (
                <div
                  className="h-8 w-8 rounded inline-flex items-center justify-center text-xs font-bold"
                  style={{
                    background: `linear-gradient(135deg, ${branding.primary_color}, ${branding.secondary_color})`,
                    color: "#fff",
                  }}
                >
                  {tenant.name.trim().charAt(0).toUpperCase() || "•"}
                </div>
              )}
              <div className="font-serif font-bold text-lg truncate" style={{ color: branding.primary_color }}>
                {tenant.name}
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="opacity-70">About</span>
              <span className="opacity-70">Spaces</span>
              <span
                className="inline-flex items-center rounded-md px-2 py-1 text-xs font-medium"
                style={{ background: branding.primary_color, color: "#fff" }}
              >
                Sign in
              </span>
            </div>
          </div>

          {/* Body: sidebar + cards */}
          <div className="grid grid-cols-[110px_1fr]" style={{ background: branding.surface_bg }}>
            <aside
              className="p-3 space-y-2 border-r border-black/5"
              style={{
                background: `color-mix(in srgb, ${branding.surface_bg} 88%, ${branding.primary_color})`,
                color: "#111",
              }}
            >
              {["Dashboard", "Bookings", "Members", "Admin"].map((item, i) => (
                <div
                  key={item}
                  className="text-xs px-2 py-1.5 rounded"
                  style={
                    i === 0
                      ? { background: branding.primary_color, color: "#fff", fontWeight: 600 }
                      : { opacity: 0.75 }
                  }
                >
                  {item}
                </div>
              ))}
            </aside>
            <div className="p-4 space-y-3">
              <div className="rounded-lg p-3 shadow-sm bg-white">
                <div className="text-[10px] uppercase tracking-wider" style={{ color: branding.secondary_color }}>
                  Today
                </div>
                <div className="font-semibold text-sm mt-1">3 upcoming bookings</div>
                <div className="text-xs text-muted-foreground mt-0.5">Main Loft · 10:00–14:00</div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: `linear-gradient(135deg, ${branding.primary_color}, ${branding.secondary_color})`,
                    color: "#fff",
                  }}
                >
                  <div className="text-[10px] uppercase opacity-80">Revenue</div>
                  <div className="font-serif text-lg font-bold">$12.4k</div>
                </div>
                <div className="rounded-lg p-3 bg-white shadow-sm">
                  <div className="text-[10px] uppercase text-muted-foreground">Members</div>
                  <div className="font-serif text-lg font-bold" style={{ color: branding.primary_color }}>84</div>
                </div>
              </div>
              <div className="flex gap-2">
                <span
                  className="inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium"
                  style={{ background: branding.primary_color, color: "#fff" }}
                >
                  Primary
                </span>
                <span
                  className="inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium"
                  style={{ background: branding.secondary_color, color: "#fff" }}
                >
                  Secondary
                </span>
              </div>
            </div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Preview updates live as you edit. Save to apply for everyone in this workspace.
        </p>
      </div>
    </div>
    </>
  );
}

function ColorField({
  label, hint, value, onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-3">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-14 rounded-md border border-border cursor-pointer bg-transparent"
          aria-label={`${label} picker`}
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#000000"
          className="max-w-[160px] font-mono text-sm"
        />
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
