import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { applyBranding, useTenant } from "@/lib/tenant-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Palette, ImageIcon, Save, RotateCcw, Globe, Upload, Loader2 } from "lucide-react";
import { ImageCropperDialog } from "@/components/media/ImageCropperDialog";
import {
  ACCEPTED_IMAGE_MIMES,
  validateImageFile,
  blobToFile,
} from "@/lib/image-processing";

type AssetKind = "logo" | "banner";

const ASSET_SPECS: Record<AssetKind, {
  aspect: number;
  targetWidth: number;
  targetHeight: number;
  minWidth: number;
  minHeight: number;
  maxBytes: number;
  outputMime: "image/png" | "image/jpeg";
  outputExt: "png" | "jpg";
  title: string;
  description: string;
}> = {
  logo: {
    aspect: 1,
    targetWidth: 512,
    targetHeight: 512,
    minWidth: 128,
    minHeight: 128,
    maxBytes: 4 * 1024 * 1024,
    outputMime: "image/png",
    outputExt: "png",
    title: "Crop your logo",
    description: "Logos are cropped to a square and resized to 512×512.",
  },
  banner: {
    aspect: 3,
    targetWidth: 1500,
    targetHeight: 500,
    minWidth: 600,
    minHeight: 200,
    maxBytes: 6 * 1024 * 1024,
    outputMime: "image/jpeg",
    outputExt: "jpg",
    title: "Crop your banner",
    description: "Banners are cropped to 3:1 and resized to 1500×500.",
  },
};

interface BrandingShape {
  logo_url: string | null;
  banner_url: string | null;
  primary_color: string;
  secondary_color: string;
  surface_bg: string;
  tagline: string;
  custom_domain_status?: "pending" | "active" | "failed" | null;
  [key: string]: unknown;
}

const DEFAULTS: BrandingShape = {
  logo_url: null,
  banner_url: null,
  primary_color: "#2d2d2d",
  secondary_color: "#b87333",
  surface_bg: "#f5f3ee",
  tagline: "",
  custom_domain_status: null,
};

function normalize(raw: unknown): BrandingShape {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const status = r.custom_domain_status;
  return {
    ...DEFAULTS,
    ...r,
    logo_url: typeof r.logo_url === "string" ? r.logo_url : null,
    banner_url: typeof r.banner_url === "string" ? r.banner_url : null,
    primary_color: typeof r.primary_color === "string" ? r.primary_color : DEFAULTS.primary_color,
    secondary_color: typeof r.secondary_color === "string" ? r.secondary_color : DEFAULTS.secondary_color,
    surface_bg: typeof r.surface_bg === "string" ? r.surface_bg : DEFAULTS.surface_bg,
    tagline: typeof r.tagline === "string" ? r.tagline : "",
    custom_domain_status:
      status === "pending" || status === "active" || status === "failed" ? status : null,
  };
}

interface Props {
  businessId: string;
  initialBranding: unknown;
  initialCustomDomain: string | null;
  onSaved?: () => void;
}

export function BrandingAssetsTab({ businessId, initialBranding, initialCustomDomain, onSaved }: Props) {
  const { tenant, refreshTenant } = useTenant();
  const isActiveTenant = tenant.business_id === businessId;

  const [branding, setBranding] = useState<BrandingShape>(() => normalize(initialBranding));
  const [customDomain, setCustomDomain] = useState<string>(initialCustomDomain ?? "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<null | AssetKind>(null);
  const [cropper, setCropper] = useState<{ kind: AssetKind; file: File } | null>(null);

  useEffect(() => {
    setBranding(normalize(initialBranding));
  }, [initialBranding]);

  useEffect(() => {
    setCustomDomain(initialCustomDomain ?? "");
  }, [initialCustomDomain]);

  const update = <K extends keyof BrandingShape>(key: K, value: BrandingShape[K]) => {
    setBranding((prev) => {
      const next = { ...prev, [key]: value };
      if (isActiveTenant) applyBranding({ branding: next, business_id: businessId });
      return next;
    });
  };

  const handleFileSelected = async (kind: AssetKind, file: File) => {
    const spec = ASSET_SPECS[kind];
    const result = await validateImageFile(file, {
      maxBytes: spec.maxBytes,
      mimes: ACCEPTED_IMAGE_MIMES,
      minWidth: spec.minWidth,
      minHeight: spec.minHeight,
    });
    if (!result.ok) {
      toast.error(result.error ?? "Invalid image");
      return;
    }
    // SVGs upload as-is; raster images go through the cropper.
    if (result.isSvg) {
      await uploadBlob(kind, file, "svg");
      return;
    }
    setCropper({ kind, file });
  };

  const uploadBlob = async (kind: AssetKind, blob: Blob, ext: string) => {
    setUploading(kind);
    try {
      const path = `${businessId}/${kind}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from("business-assets")
        .upload(path, blob, { upsert: true, contentType: blob.type });
      if (error) throw error;
      const { data } = supabase.storage.from("business-assets").getPublicUrl(path);
      // Cache-bust so a replaced asset shows immediately.
      const url = `${data.publicUrl}?v=${Date.now()}`;
      update(kind === "logo" ? "logo_url" : "banner_url", url);
      toast.success(`${kind === "logo" ? "Logo" : "Banner"} uploaded`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const { data: existing } = await supabase
        .from("businesses")
        .select("branding")
        .eq("id", businessId)
        .maybeSingle();
      const prev = ((existing as { branding?: Record<string, unknown> } | null)?.branding) ?? {};
      const trimmedDomain = customDomain.trim().toLowerCase() || null;
      // If domain changed, reset status to pending. If cleared, null it.
      let nextStatus = branding.custom_domain_status ?? null;
      if (trimmedDomain !== (initialCustomDomain ?? null)) {
        nextStatus = trimmedDomain ? "pending" : null;
      }
      const merged = {
        ...prev,
        logo_url: branding.logo_url || null,
        banner_url: branding.banner_url || null,
        primary_color: branding.primary_color,
        secondary_color: branding.secondary_color,
        surface_bg: branding.surface_bg,
        tagline: branding.tagline,
        custom_domain_status: nextStatus,
      };
      const { error } = await supabase
        .from("businesses")
        .update({ branding: merged, custom_domain: trimmedDomain })
        .eq("id", businessId);
      if (error) throw error;
      setBranding((b) => ({ ...b, custom_domain_status: nextStatus }));
      toast.success("Branding saved");
      if (isActiveTenant) {
        applyBranding({ branding: { ...branding }, business_id: businessId });
        await refreshTenant();
      }
      onSaved?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    const base = normalize(initialBranding);
    setBranding(base);
    setCustomDomain(initialCustomDomain ?? "");
    if (isActiveTenant) applyBranding({ branding: base, business_id: businessId });
  };

  const domainStatus = branding.custom_domain_status;

  return (
    <>
    {cropper && (
      <ImageCropperDialog
        open
        file={cropper.file}
        aspect={ASSET_SPECS[cropper.kind].aspect}
        targetWidth={ASSET_SPECS[cropper.kind].targetWidth}
        targetHeight={ASSET_SPECS[cropper.kind].targetHeight}
        outputMime={ASSET_SPECS[cropper.kind].outputMime}
        title={ASSET_SPECS[cropper.kind].title}
        description={ASSET_SPECS[cropper.kind].description}
        onCancel={() => setCropper(null)}
        onConfirm={async ({ blob }) => {
          const kind = cropper.kind;
          setCropper(null);
          await uploadBlob(kind, blobToFile(blob, `${kind}.${ASSET_SPECS[kind].outputExt}`), ASSET_SPECS[kind].outputExt);
        }}
      />
    )}
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-6">
        {/* Colors */}
        <Card className="border-border/60">
          <CardContent className="p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-muted-foreground" />
              <h3 className="font-semibold">Colors</h3>
            </div>
            <ColorField
              label="Primary color"
              hint="Buttons, badges, and brand accents."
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
          </CardContent>
        </Card>

        {/* Images */}
        <Card className="border-border/60">
          <CardContent className="p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-muted-foreground" />
              <h3 className="font-semibold">Assets</h3>
            </div>

            <AssetUploader
              label="Business logo"
              hint="PNG, JPG, WebP, or SVG. Min 128×128. Cropped to square, 512×512."
              url={branding.logo_url}
              uploading={uploading === "logo"}
              onFile={(f) => handleFileSelected("logo", f)}
              onClear={() => update("logo_url", null)}
              aspect="square"
            />

            <AssetUploader
              label="Header / banner image"
              hint="PNG, JPG, WebP, or SVG. Min 600×200. Cropped to 3:1, 1500×500."
              url={branding.banner_url}
              uploading={uploading === "banner"}
              onFile={(f) => handleFileSelected("banner", f)}
              onClear={() => update("banner_url", null)}
              aspect="wide"
            />

            <div className="space-y-2">
              <Label htmlFor="tagline">Tagline</Label>
              <Input
                id="tagline"
                placeholder="A short brand tagline"
                value={branding.tagline}
                onChange={(e) => update("tagline", e.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        {/* Custom domain */}
        <Card className="border-border/60">
          <CardContent className="p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-muted-foreground" />
                <h3 className="font-semibold">Custom domain</h3>
              </div>
              <DomainStatusBadge status={domainStatus} hasDomain={!!customDomain.trim()} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="custom_domain">Domain</Label>
              <Input
                id="custom_domain"
                placeholder="brand.example.com"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Point an A record for this hostname at <code className="text-[11px]">185.158.133.1</code>. Status will update to Active once DNS + SSL are provisioned.
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={saving || uploading !== null}>
            <Save className="h-4 w-4 mr-2" />
            {saving ? "Saving…" : "Save changes"}
          </Button>
          <Button variant="outline" onClick={reset} disabled={saving}>
            <RotateCcw className="h-4 w-4 mr-2" />
            Reset
          </Button>
        </div>
      </div>

      {/* Preview */}
      <div className="space-y-4">
        <div className="rounded-2xl border border-border/60 overflow-hidden shadow-sm">
          {branding.banner_url && (
            <div
              className="h-24 bg-cover bg-center"
              style={{ backgroundImage: `url(${branding.banner_url})` }}
            />
          )}
          <div
            className="flex items-center gap-3 px-4 py-3 border-b border-black/5"
            style={{ background: branding.surface_bg, color: "#111" }}
          >
            {branding.logo_url ? (
              <img src={branding.logo_url} alt="Logo" className="h-9 w-9 rounded object-cover" />
            ) : (
              <div
                className="h-9 w-9 rounded inline-flex items-center justify-center text-xs font-bold"
                style={{
                  background: `linear-gradient(135deg, ${branding.primary_color}, ${branding.secondary_color})`,
                  color: "#fff",
                }}
              >
                LOGO
              </div>
            )}
            <div className="font-serif font-bold text-lg" style={{ color: branding.primary_color }}>
              {branding.tagline || "Workspace preview"}
            </div>
          </div>
          <div className="p-4 space-y-3" style={{ background: branding.surface_bg }}>
            <div
              className="rounded-lg p-3 text-white"
              style={{
                background: `linear-gradient(135deg, ${branding.primary_color}, ${branding.secondary_color})`,
              }}
            >
              <div className="text-[10px] uppercase opacity-80">Primary card</div>
              <div className="font-serif text-lg font-bold">Brand gradient</div>
            </div>
            <div className="flex gap-2">
              <span
                className="inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium text-white"
                style={{ background: branding.primary_color }}
              >
                Primary
              </span>
              <span
                className="inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium text-white"
                style={{ background: branding.secondary_color }}
              >
                Secondary
              </span>
            </div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {isActiveTenant
            ? "Preview updates live and applies globally on save."
            : "Preview only. Impersonate this workspace to see the live theme apply."}
        </p>
      </div>
    </div>
    </>
  );
}

function DomainStatusBadge({
  status,
  hasDomain,
}: {
  status: BrandingShape["custom_domain_status"];
  hasDomain: boolean;
}) {
  if (!hasDomain) {
    return <Badge variant="outline" className="text-muted-foreground">Not configured</Badge>;
  }
  if (status === "active") {
    return <Badge className="bg-emerald-500 hover:bg-emerald-500 text-white">Active</Badge>;
  }
  if (status === "failed") {
    return <Badge variant="destructive">Failed</Badge>;
  }
  return <Badge className="bg-amber-500 hover:bg-amber-500 text-white">Pending</Badge>;
}

function AssetUploader({
  label,
  hint,
  url,
  uploading,
  onFile,
  onClear,
  aspect,
}: {
  label: string;
  hint: string;
  url: string | null;
  uploading: boolean;
  onFile: (f: File) => void;
  onClear: () => void;
  aspect: "square" | "wide";
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex items-start gap-3">
        {url ? (
          <img
            src={url}
            alt={label}
            className={
              aspect === "square"
                ? "h-16 w-16 rounded-lg object-cover border border-border shadow-sm"
                : "h-16 w-32 rounded-lg object-cover border border-border shadow-sm"
            }
          />
        ) : (
          <div
            className={
              (aspect === "square" ? "h-16 w-16 " : "h-16 w-32 ") +
              "rounded-lg border border-dashed border-border bg-muted/40 flex items-center justify-center text-muted-foreground"
            }
          >
            <ImageIcon className="h-5 w-5" />
          </div>
        )}
        <div className="flex-1 space-y-2">
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border bg-background hover:bg-muted cursor-pointer">
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              <span>{uploading ? "Uploading…" : url ? "Replace" : "Upload"}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/svg+xml,image/webp"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onFile(f);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            {url && (
              <Button variant="ghost" size="sm" onClick={onClear} disabled={uploading}>
                Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
    </div>
  );
}

function ColorField({
  label,
  hint,
  value,
  onChange,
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
