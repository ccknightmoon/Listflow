"use client";

// In-app batch camera: shoot item 1, tap "Next item", shoot item 2, ...
// Groups are known at capture time, so batch grouping needs no AI at all.
// Each shot is handed to the page right away (onShot) so it can upload and
// the finished items can be analysed while Sel keeps shooting.
//
// Dec 7, 2026 (Sel): every shot uses the iPhone's own Camera app
// (<input capture>) -- full quality with HDR / Night mode / Deep Fusion --
// not a still grabbed from a live video stream, which looked softer.
// One extra tap per photo ("Use Photo"), same Next item / SKU / Done flow.

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronRight, Check, X, Hash, Loader2 } from "lucide-react";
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
  /** Photos already in the batch (for the cap). */
  existingCount: number;
  maxPhotos: number;
  onShot: (shot: CapturedShot) => void;
  /** Turns the iPhone camera's full-size photo into the listing JPEG (resize + auto-fix). */
  prepare: (file: File) => Promise<{ blob: Blob; takenAt?: number | null }>;
  /** Done/Close. `originals` = the full-quality iPhone photos of this session (SKU cards left out), so the page can offer to save them to Photos. */
  onClose: (originals: File[]) => void;
  /** Settings -> SKU card (auto/first/last/off). Decides whether a card after photos ends this item or starts the next. */
  cardMode?: string;
}

export default function BatchCamera({ open, existingCount, maxPhotos, onShot, prepare, onClose, cardMode }: Props) {
  const input = useRef<HTMLInputElement | null>(null);
  // Whether the photo being taken right now is the SKU card.
  const pendingCard = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Per-item photo counts for this session; the last entry is the current item.
  const [items, setItems] = useState<number[]>([0]);
  const [lastThumb, setLastThumb] = useState<string | null>(null);
  const [processing, setProcessing] = useState(0);
  const nextIsNewItem = useRef(true);
  const [cardShot, setCardShot] = useState(false);
  // Automatic SKU-card mode: the session's first card shows how Sel shoots.
  const learnedCardMode = useRef<"first" | "last" | null>(null);
  // Shots are prepared one after another so they reach the page in the order taken.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Full-quality originals (iOS keeps them on disk; this only holds references).
  const originals = useRef<File[]>([]);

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

  useEffect(() => {
    if (!open) return;
    nextIsNewItem.current = true;
    learnedCardMode.current = null;
    originals.current = [];
  }, [open]);

  const openCamera = useCallback((card = false) => {
    if (atCap) return;
    pendingCard.current = card;
    input.current?.click();
  }, [atCap]);

  /** One photo came back from the iPhone camera. */
  const addShot = useCallback((file: File) => {
    const card = pendingCard.current;
    pendingCard.current = false;
    if (!card) originals.current.push(file);
    const takenAtTap = Date.now();
    const inItem = items[items.length - 1];
    // A card shot after the item's photos ends that item; before any photo it
    // starts the next one (Sel shoots it first or last -- both work).
    if (card && learnedCardMode.current === null) learnedCardMode.current = inItem > 0 ? "last" : "first";
    const cardRole: "prev" | "next" | undefined = card ? cardRoleFor(inItem, sessionCardMode(cardMode, learnedCardMode.current)) : undefined;
    const newItem = card ? false : nextIsNewItem.current;
    if (!card) nextIsNewItem.current = false;
    if (cardRole === "prev") {
      setItems((prev) => [...prev, 0]);
      nextIsNewItem.current = true;
    } else if (cardRole === "next" && inItem > 0) {
      setItems((prev) => [...prev, 0]);
      nextIsNewItem.current = false;
    } else if (!card) {
      setItems((prev) => {
        const next = [...prev];
        next[next.length - 1] += 1;
        return next;
      });
    }
    setCardShot(card);
    setProblem(null);
    setProcessing((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        const { blob, takenAt } = await prepare(file);
        onShot({ dataUrl: "", blob, takenAt: takenAt ?? takenAtTap, newItem, ...(cardRole ? { card: cardRole } : {}) });
        setLastThumb((prev) => { if (prev?.startsWith("blob:")) URL.revokeObjectURL(prev); return URL.createObjectURL(blob); });
      } catch (err) {
        setProblem(`That photo couldn't be used (${(err as Error).message}). Take it again.`);
      } finally {
        setProcessing((n) => n - 1);
      }
    });
  }, [items, cardMode, prepare, onShot]);

  const nextItem = useCallback(() => {
    // Only start a new item once the current one has a photo.
    setItems((prev) => (prev[prev.length - 1] > 0 ? [...prev, 0] : prev));
    if (items[items.length - 1] > 0) nextIsNewItem.current = true;
    setLastThumb(null);
    setCardShot(false);
  }, [items]);

  if (!open) return null;
  const itemNo = items.length;
  const inItem = items[items.length - 1];
  const finishedItems = items.filter((n) => n > 0).length;

  return (
    <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet, background: "#000", color: "#fff" }} role="dialog" aria-modal="true" aria-label="Batch camera">
      <div className="flex items-center justify-between px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-2">
        <button type="button" onClick={() => onClose(originals.current.slice())} disabled={processing > 0} className="rounded-full px-4 py-2.5 text-sm font-semibold flex items-center gap-1 disabled:opacity-60" style={{ background: "rgba(255,255,255,0.15)" }} aria-label="Done">
          {processing > 0 ? <Loader2 className="w-4 h-4 animate-spin" /> : shotsThisSession > 0 ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />} {shotsThisSession > 0 ? "Done" : "Close"}
        </button>
        <div className="text-sm font-semibold tabular-nums" aria-live="polite">
          Item {itemNo} · {inItem} photo{inItem === 1 ? "" : "s"}
        </div>
        <div className="text-xs tabular-nums opacity-70">{finishedItems} item{finishedItems === 1 ? "" : "s"}</div>
      </div>

      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center overflow-hidden px-6 gap-4">
        <div className="flex flex-wrap justify-center gap-1.5 text-xs" data-testid="shot-checklist">
          {shotChecklist(inItem).map((c) => (
            <span key={c.label} className="px-2.5 py-1 rounded-full" style={{ background: c.done ? "rgba(46,125,50,0.85)" : "rgba(255,255,255,0.12)" }}>{c.done ? "✓ " : ""}{c.label}</span>
          ))}
        </div>
        {lastThumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- local preview of the last shot
          <img src={lastThumb} alt="Last photo" className="max-h-[45vh] max-w-full rounded-xl object-contain" />
        ) : (
          <Camera className="w-16 h-16 opacity-30" />
        )}
        <p className="text-sm text-center opacity-90">
          {cardShot ? "SKU card saved. It won't be a listing photo." : `Next: ${nextShotHint(inItem)}`}
        </p>
        {processing > 0 && <p className="text-xs opacity-70 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving photo…</p>}
        {problem && <p className="text-sm text-center" style={{ color: "#ff8a80" }} role="alert">{problem}</p>}
        {finishedItems > 1 && <p className="text-xs opacity-60 text-center">Finished items are being drafted while you shoot.</p>}
        {atCap && <p className="text-xs px-3 py-1 rounded-full" style={{ background: "rgba(255,255,255,0.15)" }}>Batch is full ({maxPhotos} photos)</p>}
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          data-testid="iphone-camera-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) addShot(file);
            else pendingCard.current = false;
          }}
        />
      </div>

      <div className="grid grid-cols-3 items-center px-6 pt-3 pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="flex justify-start">
          <button
            type="button"
            onClick={() => openCamera(true)}
            disabled={atCap}
            aria-label="Shoot the SKU card"
            className="rounded-full w-14 h-14 flex flex-col items-center justify-center text-[10px] font-bold disabled:opacity-40"
            style={{ background: "rgba(255,255,255,0.2)" }}
          >
            <Hash className="w-5 h-5" />SKU
          </button>
        </div>
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => openCamera()}
            disabled={atCap}
            aria-label="Take photo"
            className="w-[76px] h-[76px] rounded-full flex items-center justify-center disabled:opacity-40"
            style={{ background: "#fff", boxShadow: "0 0 0 4px rgba(255,255,255,0.35)" }}
          >
            <Camera className="w-7 h-7" style={{ color: "#111" }} />
          </button>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={nextItem}
            disabled={inItem === 0}
            className="rounded-full px-4 py-3.5 text-sm font-bold flex items-center gap-1 disabled:opacity-40"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            Next item <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
