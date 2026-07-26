import { useEffect, useRef, useState, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Loader2, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import {
  loadImage,
  renderCrop,
  type CropOutput,
} from "@/lib/image-processing";

interface Props {
  open: boolean;
  file: File | null;
  /** Aspect ratio width/height, e.g. 1 for square, 3 for 3:1 banner. */
  aspect: number;
  /** Output pixel dimensions. */
  targetWidth: number;
  targetHeight: number;
  outputMime?: "image/png" | "image/jpeg" | "image/webp";
  quality?: number;
  title?: string;
  description?: string;
  onCancel: () => void;
  onConfirm: (result: CropOutput) => void;
}

// Viewport size is derived from aspect. Max width 480, max height 360.
function viewportSize(aspect: number): { w: number; h: number } {
  const MAX_W = 480;
  const MAX_H = 360;
  let w = MAX_W;
  let h = w / aspect;
  if (h > MAX_H) {
    h = MAX_H;
    w = h * aspect;
  }
  return { w: Math.round(w), h: Math.round(h) };
}

export function ImageCropperDialog({
  open,
  file,
  aspect,
  targetWidth,
  targetHeight,
  outputMime = "image/png",
  quality = 0.92,
  title = "Adjust image",
  description = "Drag to reposition. Use the slider to zoom.",
  onCancel,
  onConfirm,
}: Props) {
  const { w: vw, h: vh } = viewportSize(aspect);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const dragging = useRef<null | { startX: number; startY: number; origX: number; origY: number }>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Load image whenever file changes.
  useEffect(() => {
    if (!open || !file) return;
    let cancelled = false;
    setLoading(true);
    setImg(null);
    setZoom(1);
    setPos({ x: 0, y: 0 });
    loadImage(file)
      .then((el) => {
        if (!cancelled) setImg(el);
      })
      .catch(() => {
        if (!cancelled) onCancel();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, file, onCancel]);

  // Base cover scale to ensure image fills viewport.
  const baseScale = img
    ? Math.max(vw / img.naturalWidth, vh / img.naturalHeight)
    : 1;
  const scale = baseScale * zoom;

  const clampPos = useCallback(
    (x: number, y: number) => {
      if (!img) return { x: 0, y: 0 };
      const halfW = (img.naturalWidth * scale) / 2;
      const halfH = (img.naturalHeight * scale) / 2;
      const maxX = Math.max(0, halfW - vw / 2);
      const maxY = Math.max(0, halfH - vh / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    },
    [img, scale, vw, vh],
  );

  // Re-clamp when zoom changes.
  useEffect(() => {
    setPos((p) => clampPos(p.x, p.y));
  }, [zoom, clampPos]);

  // Draw preview to canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !img) return;
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, vw, vh);
    ctx.fillStyle = "#f3f4f6";
    ctx.fillRect(0, 0, vw, vh);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const cx = vw / 2 + pos.x;
    const cy = vh / 2 + pos.y;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
    // Overlay: dim outside a centered aspect-fit rect (already full viewport, so just border).
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, vw - 2, vh - 2);
  }, [img, scale, pos, vw, vh]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!img) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging.current) return;
    const dx = e.clientX - dragging.current.startX;
    const dy = e.clientY - dragging.current.startY;
    setPos(clampPos(dragging.current.origX + dx, dragging.current.origY + dy));
  };
  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragging.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  const handleConfirm = async () => {
    if (!img) return;
    setRendering(true);
    try {
      // Source rect in image coords derived from viewport mapping.
      const sw = vw / scale;
      const sh = vh / scale;
      const sx = img.naturalWidth / 2 - (vw / 2 + pos.x) / scale;
      const sy = img.naturalHeight / 2 - (vh / 2 + pos.y) / scale;
      const result = await renderCrop(
        img,
        { sx, sy, sw, sh },
        targetWidth,
        targetHeight,
        outputMime,
        quality,
      );
      onConfirm(result);
    } finally {
      setRendering(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onCancel() : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <div
            className="relative rounded-lg overflow-hidden border border-border bg-muted"
            style={{ width: vw, height: vh }}
          >
            {loading && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )}
            <canvas
              ref={canvasRef}
              className="block touch-none cursor-move select-none"
              style={{ width: vw, height: vh }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
          </div>
          <div className="w-full flex items-center gap-3">
            <ZoomOut className="h-4 w-4 text-muted-foreground shrink-0" />
            <Slider
              min={1}
              max={4}
              step={0.01}
              value={[zoom]}
              onValueChange={(v) => setZoom(v[0] ?? 1)}
              className="flex-1"
              disabled={!img}
            />
            <ZoomIn className="h-4 w-4 text-muted-foreground shrink-0" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setZoom(1);
                setPos({ x: 0, y: 0 });
              }}
              disabled={!img}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Reset
            </Button>
          </div>
          <p className="text-xs text-muted-foreground text-center">
            Output: {targetWidth}×{targetHeight}px
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={rendering}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={!img || rendering}>
            {rendering ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Processing…
              </>
            ) : (
              "Apply"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
