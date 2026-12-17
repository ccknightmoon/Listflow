"use client";

// Manual crop screen (Sel, Dec 17, step 3): trim the wall / floor around an
// item before listing. Fit item (the AI's box, when known), Square, Free,
// and a quarter turn. Nothing changes until "Save crop"; the caller keeps the
// uncropped photo as the original.
import { useEffect, useRef, useState } from "react";
import { RotateCw, X } from "lucide-react";
import { Z } from "@/lib/z-layers";
import { dragFrame, isWholePhoto, startFrame, type CropHandle, type CropShape } from "@/lib/crop-frame";
import type { CoverBox, CropRect } from "@/lib/photo-enhance";
import { cropPhotoBlob } from "@/lib/photo-pipeline-client";

export interface CropResult {
  blob: Blob;
  thumb: Blob | null;
  width: number;
  height: number;
}

const SHAPE_LABEL: Record<CropShape, string> = { fit: "Fit item", square: "Square", free: "Free" };

export default function CropSheet({
  source,
  box,
  title = "Crop photo",
  onCancel,
  onDone,
}: {
  source: Blob;
  /** The AI's box around the item on this photo (Fit item), if known. */
  box?: CoverBox | null;
  title?: string;
  onCancel: () => void;
  /** Gets the cropped photo; may be async (upload). A thrown error is shown here. */
  onDone: (out: CropResult) => void | Promise<void>;
}) {
  const [turns, setTurns] = useState(0);
  const [shape, setShape] = useState<CropShape>(box ? "fit" : "square");
  const [view, setView] = useState<{ url: string; w: number; h: number } | null>(null);
  const [frame, setFrame] = useState<CropRect | null>(null);
  const [scale, setScale] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ handle: CropHandle; x: number; y: number; start: CropRect } | null>(null);
  const shapeRef = useRef(shape);
  useEffect(() => { shapeRef.current = shape; }, [shape]);
  const fitBox = turns === 0 ? box ?? null : null;

  // The photo as shown (turned when asked) and its pixel size.
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    (async () => {
      let blob: Blob = source;
      if (turns) {
        const t = await cropPhotoBlob(source, (w, h) => ({ x: 0, y: 0, w, h }), { quarterTurns: turns, quality: 0.85 });
        if (!t) { if (!cancelled) setError("Couldn't turn this photo."); return; }
        blob = t.blob;
      }
      url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const w = img.naturalWidth, h = img.naturalHeight;
        setView({ url: url!, w, h });
        setFrame(startFrame(shapeRef.current === "fit" && !fitBox ? "square" : shapeRef.current, w, h, fitBox));
      };
      img.onerror = () => { if (!cancelled) setError("Couldn't open this photo."); };
      img.src = url;
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-made only for a new photo or turn
  }, [source, turns]);

  // Screen pixels per photo pixel (the photo is shown fitted to the screen).
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !view) return;
    const measure = () => setScale(img.clientWidth > 0 ? img.clientWidth / view.w : 1);
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(img);
    return () => ro?.disconnect();
  }, [view]);

  function pickShape(s: CropShape) {
    setShape(s);
    if (view) setFrame(startFrame(s, view.w, view.h, fitBox));
  }

  function down(e: React.PointerEvent, handle: CropHandle) {
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { handle, x: e.clientX, y: e.clientY, start: frame };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || !view) return;
    e.preventDefault();
    const s = scale || 1;
    setFrame(dragFrame(d.start, d.handle, (e.clientX - d.x) / s, (e.clientY - d.y) / s, view.w, view.h, shape !== "free"));
  }
  function up() {
    drag.current = null;
  }

  async function save() {
    if (!frame || !view) return;
    setSaving(true);
    setError(null);
    try {
      const out = await cropPhotoBlob(source, () => frame, { quarterTurns: turns, thumbDim: 256 });
      if (!out) throw new Error("Couldn't crop this photo. Try again.");
      await onDone(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the crop.");
      setSaving(false);
    }
  }

  const nothingToDo = !!frame && !!view && turns === 0 && isWholePhoto(frame, view.w, view.h);
  const corner = (h: Exclude<CropHandle, "move">) => {
    const pos = { nw: "-left-3 -top-3", ne: "-right-3 -top-3", sw: "-left-3 -bottom-3", se: "-right-3 -bottom-3" }[h];
    return (
      <div
        key={h}
        data-testid={`crop-${h}`}
        className={`absolute ${pos} w-7 h-7 flex items-center justify-center touch-none`}
        onPointerDown={(e) => down(e, h)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span className="w-4 h-4 rounded-sm" style={{ background: "#fff", boxShadow: "0 0 0 1px rgba(0,0,0,0.4)" }} />
      </div>
    );
  };

  return (
    <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet, background: "#111" }} role="dialog" aria-label={title} data-testid="crop-sheet">
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <button type="button" onClick={onCancel} disabled={saving} className="flex items-center gap-1 text-sm min-h-[44px]" aria-label="Cancel crop">
          <X className="w-5 h-5" /> Cancel
        </button>
        <span className="text-sm font-semibold">{title}</span>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !frame || nothingToDo}
          className="rounded-lg px-4 min-h-[44px] text-sm font-semibold disabled:opacity-40"
          style={{ background: "var(--accent)", color: "#fff" }}
          data-testid="crop-save"
        >
          {saving ? "Saving…" : "Save crop"}
        </button>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center px-4" onPointerMove={move} onPointerUp={up}>
        {view ? (
          <div className="relative inline-block max-w-full" style={{ lineHeight: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={imgRef} src={view.url} alt="" draggable={false} className="block max-w-full select-none" style={{ maxHeight: "calc(100dvh - 200px)" }} />
            {frame && (
              <div className="absolute inset-0 overflow-hidden pointer-events-none">
                <div
                  className="absolute pointer-events-auto touch-none cursor-move"
                  data-testid="crop-frame"
                  style={{
                    left: frame.x * scale,
                    top: frame.y * scale,
                    width: frame.w * scale,
                    height: frame.h * scale,
                    border: "2px solid #fff",
                    boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                  }}
                  onPointerDown={(e) => down(e, "move")}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                >
                  {/* thirds, to line the item up */}
                  <div className="absolute inset-0 pointer-events-none" style={{ backgroundImage: "linear-gradient(to right, transparent 33%, rgba(255,255,255,0.35) 33%, rgba(255,255,255,0.35) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(255,255,255,0.35) 66%, rgba(255,255,255,0.35) calc(66% + 1px), transparent calc(66% + 1px)), linear-gradient(to bottom, transparent 33%, rgba(255,255,255,0.35) 33%, rgba(255,255,255,0.35) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(255,255,255,0.35) 66%, rgba(255,255,255,0.35) calc(66% + 1px), transparent calc(66% + 1px))" }} />
                  {(["nw", "ne", "sw", "se"] as const).map(corner)}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-white/70">{error ?? "Opening photo…"}</p>
        )}
      </div>

      <div className="px-4 pt-2 pb-[max(env(safe-area-inset-bottom),12px)] text-white">
        {error && view && <p className="text-xs mb-2" style={{ color: "#fca5a5" }}>{error}</p>}
        <div className="flex gap-2">
          {(["fit", "square", "free"] as const).filter((s) => s !== "fit" || fitBox).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => pickShape(s)}
              disabled={saving}
              className="flex-1 rounded-lg min-h-[44px] text-sm"
              style={shape === s ? { background: "#fff", color: "#111", fontWeight: 600 } : { background: "rgba(255,255,255,0.12)", color: "#fff" }}
              data-testid={`crop-shape-${s}`}
            >
              {SHAPE_LABEL[s]}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { setTurns((t) => (t + 1) % 4); if (shape === "fit") setShape("square"); }}
            disabled={saving}
            className="rounded-lg min-h-[44px] px-3 text-sm flex items-center gap-1"
            style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
            aria-label="Turn photo"
            data-testid="crop-turn"
          >
            <RotateCw className="w-4 h-4" /> Turn
          </button>
        </div>
        <p className="text-[11px] mt-2 text-white/60">Drag the frame or its corners. The uncropped photo is kept (Use original in the draft).</p>
      </div>
    </div>
  );
}
