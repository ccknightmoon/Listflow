"use client";

// In-app batch camera: shoot item 1, tap "Next item", shoot item 2, ...
// Groups are known at capture time, so batch grouping needs no AI at all.
// Each shot is handed to the page right away (onShot) so it can compress
// and upload while Sel keeps shooting.
//
// Uses the live camera (getUserMedia). Where that isn't available or is
// blocked, it falls back to the phone's own camera one shot at a time
// (<input capture>), with the same Next item / Done flow.

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronRight, Check, X, Hash } from "lucide-react";
import { Z } from "@/lib/z-layers";
import { cardRoleFor, nextShotHint, sessionCardMode, shotChecklist } from "@/lib/camera-session";

export interface CapturedShot {
  /** JPEG data URL, longest side <= maxDimension (legacy; empty when `blob` is set). */
  dataUrl: string;
  /** Speed plan Phase 3: the JPEG as a Blob (no base64 copy in memory). */
  blob?: Blob;
  /**
   * The SKU card for an item (kept out of the listing photos; its number
   * becomes the SKU). "prev" = it ends the item just shot (card last),
   * "next" = it starts the next item (card first).
   */
  card?: "prev" | "next";
  /** When it was taken (device clock, ms). */
  takenAt: number;
  /** First photo of a new item. */
  newItem: boolean;
}

interface Props {
  open: boolean;
  maxDimension: number;
  /** Photos already in the batch (for the cap). */
  existingCount: number;
  maxPhotos: number;
  onShot: (shot: CapturedShot) => void;
  /** Fallback path: files from the phone's own camera. */
  onFiles: (files: File[], newItem: boolean) => void;
  onClose: () => void;
  /** Settings -> SKU card (auto/first/last/off). Decides whether a card after photos ends this item or starts the next. */
  cardMode?: string;
}

export default function BatchCamera({ open, maxDimension, existingCount, maxPhotos, onShot, onFiles, onClose, cardMode }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInput = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<"starting" | "live" | "fallback">("starting");
  const [problem, setProblem] = useState<string | null>(null);
  // Per-item photo counts for this session; the last entry is the current item.
  const [items, setItems] = useState<number[]>([0]);
  const [lastThumb, setLastThumb] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const nextIsNewItem = useRef(true);
  // Shots of the current item that are real item photos (not its SKU card).
  const [cardShot, setCardShot] = useState(false);
  // Automatic SKU-card mode: the session's first card shows how Sel shoots.
  const learnedCardMode = useRef<"first" | "last" | null>(null);

  const shotsThisSession = items.reduce((a, b) => a + b, 0);
  const atCap = existingCount >= maxPhotos;

  // Keep the iPhone screen on while shooting (Wake Lock; ignored where unsupported).
  useEffect(() => {
    if (!open) return;
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => {});
    return () => { void lock?.release().catch(() => {}); };
  }, [open]);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    nextIsNewItem.current = true;
    learnedCardMode.current = null;
    (async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setMode("fallback");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setMode("live");
      } catch (err) {
        setProblem((err as Error).name === "NotAllowedError"
          ? "Camera access is blocked for Listflow. You can still shoot with your phone's camera below, or allow camera access in your browser settings."
          : "The live camera isn't available here. You can still shoot with your phone's camera below.");
        setMode("fallback");
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [open, stop]);

  const capture = useCallback((card = false) => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || atCap) return;
    const scale = Math.min(1, maxDimension / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, w, h);
    const takenAt = Date.now();
    const inItem = items[items.length - 1];
    // A card shot after the item's photos ends that item; before any photo it
    // starts the next one (Sel shoots it first or last -- both work).
    if (card && learnedCardMode.current === null) learnedCardMode.current = inItem > 0 ? "last" : "first";
    const cardRole: "prev" | "next" | undefined = card ? cardRoleFor(inItem, sessionCardMode(cardMode, learnedCardMode.current)) : undefined;
    const newItem = card ? false : nextIsNewItem.current;
    if (!card) nextIsNewItem.current = false;
    const done = (blob: Blob | null) => {
      const dataUrl = blob ? "" : canvas.toDataURL("image/jpeg", 0.82);
      canvas.width = 0;
      onShot({ dataUrl, ...(blob ? { blob } : {}), takenAt, newItem, ...(cardRole ? { card: cardRole } : {}) });
      if (blob) {
        setLastThumb((prev) => { if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev); return URL.createObjectURL(blob); });
      } else setLastThumb(dataUrl);
    };
    if (typeof canvas.toBlob === "function") canvas.toBlob(done, "image/jpeg", 0.82);
    else done(null);
    if (cardRole === "prev") {
      // The card closed this item: the next photo starts a new one.
      setItems((prev) => [...prev, 0]);
      nextIsNewItem.current = true;
    } else if (cardRole === "next" && inItem > 0) {
      // Card first: this card starts the next item (the card itself splits them).
      setItems((prev) => [...prev, 0]);
      nextIsNewItem.current = false;
    } else if (!card) {
      setItems((prev) => {
        const next = [...prev];
        next[next.length - 1] += 1;
        return next;
      });
    }
    setCardShot(!!card);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 120);
  }, [atCap, maxDimension, onShot, items, cardMode]);

  const nextItem = useCallback(() => {
    // Only start a new item once the current one has a photo.
    setItems((prev) => (prev[prev.length - 1] > 0 ? [...prev, 0] : prev));
    if (items[items.length - 1] > 0) nextIsNewItem.current = true;
    setLastThumb(null);
  }, [items]);

  // Keyboard (desktop webcams): Space = shoot, N = next item, Esc = done.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " && mode === "live") { e.preventDefault(); capture(); }
      else if ((e.key === "s" || e.key === "S") && mode === "live") { e.preventDefault(); capture(true); }
      else if (e.key === "n" || e.key === "N") { e.preventDefault(); nextItem(); }
      else if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, mode, capture, nextItem, onClose]);

  if (!open) return null;
  const itemNo = items.length;
  const inItem = items[items.length - 1];
  const finishedItems = items.filter((n) => n > 0).length;

  return (
    <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet, background: "#000", color: "#fff" }} role="dialog" aria-modal="true" aria-label="Batch camera">
      <div className="flex items-center justify-between px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-2">
        <button type="button" onClick={onClose} className="rounded-full px-3 py-1.5 text-sm font-semibold flex items-center gap-1" style={{ background: "rgba(255,255,255,0.15)" }} aria-label="Done">
          {shotsThisSession > 0 ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />} {shotsThisSession > 0 ? "Done" : "Close"}
        </button>
        <div className="text-sm font-semibold tabular-nums" aria-live="polite">
          Item {itemNo} · {inItem} photo{inItem === 1 ? "" : "s"}
        </div>
        <div className="text-xs tabular-nums opacity-70">{finishedItems} item{finishedItems === 1 ? "" : "s"} · {shotsThisSession} shots</div>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {mode !== "fallback" && (
          <video ref={videoRef} playsInline muted className="max-w-full max-h-full object-contain" />
        )}
        {flash && <div className="absolute inset-0" style={{ background: "rgba(255,255,255,0.5)" }} />}
        {mode === "live" && (
          <div className="absolute top-2 left-2 right-2 flex flex-wrap gap-1 text-[11px]" data-testid="shot-checklist">
            {shotChecklist(inItem).map((c) => (
              <span key={c.label} className="px-2 py-0.5 rounded-full" style={{ background: c.done ? "rgba(46,125,50,0.85)" : "rgba(0,0,0,0.55)" }}>{c.done ? "✓ " : ""}{c.label}</span>
            ))}
            <span className="w-full mt-1 opacity-90">{cardShot ? "SKU card saved — it won't be a listing photo." : `Next: ${nextShotHint(inItem)}`}</span>
          </div>
        )}
        {mode === "starting" && <p className="absolute text-sm opacity-80">Starting camera…</p>}
        {mode === "fallback" && (
          <div className="px-6 text-center max-w-sm">
            {problem && <p className="text-sm mb-4 opacity-90">{problem}</p>}
            <button type="button" className="btn btn-primary min-h-[52px] px-6 text-base" onClick={() => fallbackInput.current?.click()} disabled={atCap}>
              <Camera className="w-5 h-5" /> Take a photo
            </button>
            <input
              ref={fallbackInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length === 0) return;
                const newItem = nextIsNewItem.current;
                nextIsNewItem.current = false;
                onFiles(files, newItem);
                setItems((prev) => {
                  const next = [...prev];
                  next[next.length - 1] += files.length;
                  return next;
                });
              }}
            />
          </div>
        )}
        {atCap && <p className="absolute bottom-3 text-xs px-3 py-1 rounded-full" style={{ background: "rgba(0,0,0,0.6)" }}>Batch is full ({maxPhotos} photos)</p>}
      </div>

      <div className="grid grid-cols-3 items-center px-6 pt-3 pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          {lastThumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- local data URL preview
            <img src={lastThumb} alt="Last photo" className="w-12 h-12 rounded-lg object-cover" />
          ) : <span className="w-12 h-12" />}
          <span className="text-[11px] opacity-70 leading-tight">Remove extra shots<br />in the next step</span>
        </div>
        <div className="flex justify-center items-center gap-3">
          {mode === "live" && (
            <button
              type="button"
              onClick={() => capture(true)}
              disabled={atCap}
              aria-label="Shoot the SKU card"
              className="rounded-full w-12 h-12 flex flex-col items-center justify-center text-[9px] font-bold disabled:opacity-40"
              style={{ background: "rgba(255,255,255,0.2)" }}
            >
              <Hash className="w-4 h-4" />SKU
            </button>
          )}
          {mode === "live" && (
            <button
              type="button"
              onClick={() => capture()}
              disabled={atCap}
              aria-label="Take photo"
              className="w-[72px] h-[72px] rounded-full disabled:opacity-40"
              style={{ background: "#fff", boxShadow: "0 0 0 4px rgba(255,255,255,0.35)" }}
            />
          )}
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={nextItem}
            disabled={inItem === 0}
            className="rounded-full px-4 py-3 text-sm font-bold flex items-center gap-1 disabled:opacity-40"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            Next item <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
