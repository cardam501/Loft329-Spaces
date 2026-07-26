// Client-side image validation, resizing, and cropping helpers.

export const ACCEPTED_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
] as const;

export type AcceptedMime = (typeof ACCEPTED_IMAGE_MIMES)[number];

export interface ValidateImageOptions {
  /** Max file size in bytes. */
  maxBytes: number;
  /** Allowed mime types. Defaults to ACCEPTED_IMAGE_MIMES. */
  mimes?: readonly string[];
  /** Minimum raster width in px (ignored for SVG). */
  minWidth?: number;
  /** Minimum raster height in px (ignored for SVG). */
  minHeight?: number;
}

export interface ValidateResult {
  ok: boolean;
  error?: string;
  /** For raster images, the natural dimensions. */
  width?: number;
  height?: number;
  isSvg: boolean;
}

const formatBytes = (n: number) => {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
};

export async function validateImageFile(
  file: File,
  opts: ValidateImageOptions,
): Promise<ValidateResult> {
  const mimes = opts.mimes ?? ACCEPTED_IMAGE_MIMES;
  const isSvg = file.type === "image/svg+xml";
  if (!mimes.includes(file.type)) {
    return { ok: false, error: `Unsupported file type. Use ${mimes.map((m) => m.split("/")[1]).join(", ")}.`, isSvg };
  }
  if (file.size > opts.maxBytes) {
    return { ok: false, error: `File is too large (${formatBytes(file.size)}). Max ${formatBytes(opts.maxBytes)}.`, isSvg };
  }
  if (isSvg) {
    return { ok: true, isSvg: true };
  }
  try {
    const img = await loadImage(file);
    if (opts.minWidth && img.naturalWidth < opts.minWidth) {
      return {
        ok: false,
        error: `Image is too small (${img.naturalWidth}×${img.naturalHeight}). Minimum ${opts.minWidth}×${opts.minHeight ?? opts.minWidth}px.`,
        isSvg: false,
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
    }
    if (opts.minHeight && img.naturalHeight < opts.minHeight) {
      return {
        ok: false,
        error: `Image is too small (${img.naturalWidth}×${img.naturalHeight}). Minimum ${opts.minWidth ?? opts.minHeight}×${opts.minHeight}px.`,
        isSvg: false,
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
    }
    return { ok: true, isSvg: false, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return { ok: false, error: "Could not read this image file.", isSvg: false };
  }
}

export function loadImage(source: File | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    const img = new Image();
    img.onload = () => {
      if (typeof source !== "string") URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      if (typeof source !== "string") URL.revokeObjectURL(url);
      reject(new Error("Image load failed"));
    };
    img.crossOrigin = "anonymous";
    img.src = url;
  });
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface CropOutput {
  blob: Blob;
  dataUrl: string;
}

export async function renderCrop(
  img: HTMLImageElement,
  crop: CropRect,
  targetWidth: number,
  targetHeight: number,
  mime: "image/png" | "image/jpeg" | "image/webp" = "image/png",
  quality = 0.92,
): Promise<CropOutput> {
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  // Clamp source rect to image bounds.
  const sx = Math.max(0, Math.min(crop.sx, img.naturalWidth));
  const sy = Math.max(0, Math.min(crop.sy, img.naturalHeight));
  const sw = Math.max(1, Math.min(crop.sw, img.naturalWidth - sx));
  const sh = Math.max(1, Math.min(crop.sh, img.naturalHeight - sy));
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  const blob = await new Promise<Blob | null>((res) =>
    canvas.toBlob(res, mime, quality),
  );
  if (!blob) throw new Error("Could not encode image");
  const dataUrl = canvas.toDataURL(mime, quality);
  return { blob, dataUrl };
}

/** Resize preserving aspect ratio, fitting inside targetMax × targetMax. */
export async function resizeContain(
  img: HTMLImageElement,
  maxWidth: number,
  maxHeight: number,
  mime: "image/png" | "image/jpeg" | "image/webp" = "image/png",
  quality = 0.92,
): Promise<CropOutput> {
  const scale = Math.min(
    maxWidth / img.naturalWidth,
    maxHeight / img.naturalHeight,
    1,
  );
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  return renderCrop(
    img,
    { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight },
    w,
    h,
    mime,
    quality,
  );
}

export function blobToFile(blob: Blob, name: string): File {
  return new File([blob], name, { type: blob.type });
}
