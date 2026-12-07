"use client";

// Swipe-to-approve review (one card per item). Phone: swipe right to
// approve, left to hold back. Computer: Enter / → approve, ← hold back,
// E open the full editor, Esc close. Only the flagged fields are shown;
// a missing/flagged price can be fixed right on the card.
// Pure rules live in src/lib/review-queue.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, Check, ChevronLeft, Loader2, Pencil, Send, X } from "lucide-react";
import { formatScheduled, parseScheduleAt, scheduleQuickPicks, toLocalInputValue } from "@/lib/schedule-time";
import { Z } from "@/lib/z-layers";
import { formatMoney } from "@/lib/format";
import PriceFloorFields from "@/components/PriceFloorFields";
import StoreIntroHint from "@/components/StoreIntroHint";
import { checkPriceAndFloor, moneyText } from "@/lib/offer-floor";
import {
  nextUndecided, swipeDecision, willList, draftIdsToList, stableOrder,
  type Decision, type Decisions, type ReviewItem,
} from "@/lib/review-queue";
import TitleCounter from "@/components/TitleCounter";

interface Props {
  open: boolean;
  items: ReviewItem[];
  decisions: Decisions;
  onDecide: (draftId: string, d: Decision | null) => void;
  /** Saves a new price + Best Offer floor (null = no offers); returns an error message or null. */
  onSavePrice: (draftId: string, price: number, floor: number | null) => Promise<string | null>;
  /** scheduleAt (ISO) = eBay puts them live at that time instead of now. */
  onListAll: (draftIds: string[], scheduleAt?: string) => void;
  /** Make photo k the cover (batch upload). */
  onSetCover?: (draftId: string, k: number) => void;
  /** Edit the rest of an item without leaving the app (batch upload: opens its card). */
  onEdit?: (draftId: string) => void;
  listing: boolean;
  onClose: () => void;
}

export default function ReviewQueue({ open, items: rawItems, decisions, onDecide, onSavePrice, onListAll, onEdit, onSetCover, listing, onClose }: Props) {
  // The card on screen is remembered by draft id, not by position, and the
  // order is kept while open: an item finishing mid-review joins at the end
  // instead of swapping the card under your thumb.
  const router = useRouter();
  const [order, setOrder] = useState<string[]>([]);
  const nextOrder = stableOrder(order, rawItems);
  if (nextOrder !== order) setOrder(nextOrder);
  const byId = useMemo(() => new Map(rawItems.map((i) => [i.draftId, i])), [rawItems]);
  const items = useMemo(() => nextOrder.map((id) => byId.get(id)).filter((x): x is ReviewItem => !!x), [nextOrder, byId]);
  const [curId, setCurId] = useState<string | null>(null);
  const [openedCount, setOpenedCount] = useState(0);
  const index = curId ? Math.max(0, items.findIndex((i) => i.draftId === curId)) : items.length;
  const setIndex = useCallback((f: (i: number) => number) => {
    const n = f(index);
    setCurId(n >= 0 && n < items.length ? items[n].draftId : null);
  }, [index, items]);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [floorInput, setFloorInput] = useState("");
  const [priceError, setPriceError] = useState<string | null>(null);
  const [savingPrice, setSavingPrice] = useState(false);
  // What was last saved per draft this session (price + floor).
  const [prices, setPrices] = useState<Record<string, { price: number; floor: number | null }>>({});
  // Final step: List now, or Schedule… (pick a time).
  const [scheduling, setScheduling] = useState(false);
  const [customTime, setCustomTime] = useState("");
  const [pickedAt, setPickedAt] = useState<Date | null>(null);

  // Start at the first undecided card each time the queue opens.
  const [openedFor, setOpenedFor] = useState(false);
  if (open && !openedFor) {
    setOpenedFor(true);
    setScheduling(false);
    const ids = rawItems.map((i) => i.draftId);
    setOrder(ids);
    setOpenedCount(ids.length);
    const first = nextUndecided(rawItems, decisions);
    setCurId(first === -1 ? null : rawItems[first].draftId);
  } else if (!open && openedFor) {
    setOpenedFor(false);
  }

  if (open && curId && !byId.has(curId)) {
    const n = nextUndecided(items, decisions);
    setCurId(n === -1 ? null : items[n].draftId);
  }
  const item = curId ? byId.get(curId) ?? null : null;
  const newSinceOpen = Math.max(0, items.length - openedCount);
  const undecidedLeft = items.filter((i) => !decisions[i.draftId]).length;
  const saved = useMemo(() => (item ? prices[item.draftId] ?? { price: item.price, floor: item.floor ?? null } : null), [item, prices]);
  const priceCheck = checkPriceAndFloor(priceInput, floorInput);

  const [priceFor, setPriceFor] = useState<string | null>(null);
  if (item && priceFor !== item.draftId) {
    setPriceFor(item.draftId);
    setPriceInput(moneyText(saved?.price ?? null));
    setFloorInput(moneyText(saved?.floor ?? null));
    setPriceError(null);
  }

  const advance = useCallback(() => {
    setDrag(null);
    setIndex((i) => {
      const n = nextUndecided(items, decisions, i + 1);
      return n === -1 ? Math.min(i + 1, items.length) : n;
    });
  }, [items, decisions, setIndex]);

  const decide = useCallback(async (d: Decision) => {
    if (!item) return;
    if (d === "approve") {
      if (!priceCheck.ok || priceCheck.price == null) {
        setPriceError(priceCheck.priceError ? `${priceCheck.priceError} Fix it to approve this one.` : "Fix the offer floor to approve this one.");
        return;
      }
      const p = priceCheck.price;
      const f = priceCheck.floor;
      if (p !== saved?.price || f !== (saved?.floor ?? null)) {
        setSavingPrice(true);
        const err = await onSavePrice(item.draftId, p, f);
        setSavingPrice(false);
        if (err) {
          setPriceError(err);
          return;
        }
        setPrices((prev) => ({ ...prev, [item.draftId]: { price: p, floor: f } }));
      }
    }
    onDecide(item.draftId, d);
    advance();
  }, [item, priceCheck, saved, onSavePrice, onDecide, advance]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const inField = (e.target as HTMLElement | null)?.tagName === "INPUT";
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (!item) return;
      if (e.key === "Enter" || (!inField && e.key === "ArrowRight")) { e.preventDefault(); void decide("approve"); }
      else if (!inField && (e.key === "ArrowLeft" || e.key === "Backspace")) { e.preventDefault(); void decide("hold"); }
      else if (!inField && (e.key === "e" || e.key === "E")) { e.preventDefault(); if (onEdit) onEdit(item.draftId); else router.push(`/drafts/${item.draftId}`); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, item, decide, onClose, onEdit, router]);

  if (!open) return null;

  const toList = draftIdsToList(items, decisions);
  const decided = items.filter((it) => decisions[it.draftId]).length;
  const dx = drag?.x ?? 0;
  const hint = dx > 40 ? "approve" : dx < -40 ? "hold" : null;

  return (
    <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet, background: "var(--bg-page)" }} role="dialog" aria-modal="true" aria-label="Review items">
      <div className="flex items-center justify-between gap-2 px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-3 max-w-xl w-full mx-auto">
        <button type="button" onClick={onClose} className="btn text-sm" aria-label="Close review"><X className="w-4 h-4" /> Close</button>
        <p className="text-sm font-semibold tabular-nums" aria-live="polite">{Math.min(index + 1, items.length)} / {items.length} · {decided} reviewed{newSinceOpen > 0 ? ` · +${newSinceOpen} new` : ""}</p>
        <button type="button" className="btn text-sm" disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))} aria-label="Previous item"><ChevronLeft className="w-4 h-4" /></button>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center px-4 max-w-xl w-full mx-auto">
        {item ? (
          <div
            ref={cardRef}
            className="card w-full p-4 select-none touch-pan-y"
            style={{
              transform: `translateX(${dx}px) rotate(${dx / 30}deg)`,
              transition: drag ? "none" : "transform .18s ease",
              borderColor: hint === "approve" ? "var(--success)" : hint === "hold" ? "var(--danger)" : undefined,
            }}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("input,button,a")) return;
              start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!start.current || start.current.id !== e.pointerId) return;
              setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y });
            }}
            onPointerUp={(e) => {
              if (!start.current) return;
              const d = swipeDecision(e.clientX - start.current.x, e.clientY - start.current.y, cardRef.current?.offsetWidth ?? 360);
              start.current = null;
              if (d) void decide(d);
              else setDrag(null);
            }}
            onPointerCancel={() => { start.current = null; setDrag(null); }}
          >
            {item.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element -- storage URL
              <img src={item.thumbnail} alt="" draggable={false} className="w-full aspect-square object-cover rounded-xl mb-3" />
            ) : (
              <div className="w-full aspect-square rounded-xl mb-3" style={{ background: "var(--glass)" }} />
            )}
            {item.photos && item.photos.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto -mt-1 mb-3" aria-label="Photos">
                {item.photos.map((u, k) => (
                  <button key={`${u}-${k}`} type="button" disabled={k === 0 || !onSetCover}
                    onClick={() => onSetCover?.(item.draftId, k)}
                    aria-label={k === 0 ? "Cover photo" : `Make photo ${k + 1} the cover`}
                    className="shrink-0 rounded-md overflow-hidden"
                    style={{ outline: k === 0 ? "2px solid var(--accent)" : undefined }}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
                    <img src={u} alt="" draggable={false} className="w-12 h-12 object-cover" />
                  </button>
                ))}
              </div>
            )}
            {(item.size || item.condition || item.brand) && (
              <div className="flex flex-wrap gap-1.5 mb-2" data-testid="review-chips">
                {[item.brand && `Brand: ${item.brand}`, item.size && `Size: ${item.size}`, item.condition].filter(Boolean).map((c) => (
                  <span key={c as string} className="text-xs rounded-full px-2 py-0.5" style={{ background: "var(--glass)" }}>{c}</span>
                ))}
              </div>
            )}
            <p className="font-semibold leading-snug">{item.title}</p>
            <TitleCounter title={item.title} className="!text-left" />
            <div className="flex items-center gap-2 mt-1 text-sm">
              <span className="font-semibold">{priceCheck.price != null ? formatMoney(priceCheck.price) : "—"}</span>
              {priceCheck.floor != null && <span className="text-xs" style={{ color: "var(--text-secondary)" }}>offers from {formatMoney(priceCheck.floor)}</span>}
              <span className="text-xs rounded-full px-2 py-0.5" style={{ background: "var(--glass)", color: willList({ ...item }, decisions) ? "var(--success)" : "var(--text-secondary)" }}>
                {decisions[item.draftId] === "approve" ? "Approved" : decisions[item.draftId] === "hold" ? "Held back" : item.ready ? "Ready" : "Needs a look"}
              </span>
            </div>
            {item.reasons.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1">
                {item.reasons.map((r) => (
                  <li key={r} className="text-xs flex items-start gap-1.5" style={{ color: "var(--warning, #b7791f)" }}>
                    <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" /> {r}
                  </li>
                ))}
              </ul>
            )}
            <PriceFloorFields
              idPrefix={`review-${item.draftId}`}
              className="mt-3"
              price={priceInput}
              floor={floorInput}
              onPriceChange={(v) => { setPriceInput(v); setPriceError(null); }}
              onFloorChange={(v) => { setFloorInput(v); setPriceError(null); }}
              disabled={savingPrice}
            />
            {priceError && <span className="text-xs mt-1 block" style={{ color: "var(--danger)" }} role="alert">{priceError}</span>}
            <StoreIntroHint className="mt-2" />
            {onEdit ? (
              <button type="button" onClick={() => onEdit(item.draftId)} className="text-xs underline mt-3 inline-flex items-center gap-1 py-1" style={{ color: "var(--accent)" }}>
                <Pencil className="w-3 h-3" /> Fix other fields (E)
              </button>
            ) : (
              <Link href={`/drafts/${item.draftId}`} className="text-xs underline mt-3 inline-flex items-center gap-1" style={{ color: "var(--accent)" }}>
                <Pencil className="w-3 h-3" /> Fix other fields in the editor (E)
              </Link>
            )}
          </div>
        ) : (
          <div className="card w-full p-6 text-center">
            <p className="font-semibold">All reviewed</p>
            <p className="text-sm mt-1" style={{ color: "var(--text-secondary)" }}>
              {toList.length} item{toList.length === 1 ? "" : "s"} ready to list · {items.length - toList.length} held back or still need a look.
            </p>
            {undecidedLeft > 0 && (
              <button type="button" className="btn w-full min-h-[44px] mt-3" onClick={() => { const n = nextUndecided(items, decisions); if (n !== -1) setCurId(items[n].draftId); }}>
                Review {undecidedLeft} more that just finished
              </button>
            )}
            {!scheduling ? (
              <>
                <button type="button" className="btn btn-primary w-full min-h-[48px] mt-4" disabled={!toList.length || listing} onClick={() => onListAll(toList)}>
                  {listing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} List now ({toList.length})
                </button>
                <button type="button" className="btn w-full min-h-[48px] mt-2" disabled={!toList.length || listing} onClick={() => { setScheduling(true); setPickedAt(null); setCustomTime(""); }}>
                  <CalendarClock className="w-4 h-4" /> Schedule…
                </button>
              </>
            ) : (
              <SchedulePicker
                count={toList.length}
                pickedAt={pickedAt}
                customTime={customTime}
                busy={listing}
                onPick={(d) => { setPickedAt(d); setCustomTime(""); }}
                onCustom={(v) => { setCustomTime(v); setPickedAt(v ? new Date(v) : null); }}
                onBack={() => setScheduling(false)}
                onConfirm={(iso) => { setScheduling(false); onListAll(toList, iso); }}
              />
            )}
          </div>
        )}
      </div>

      {item && (
        <div className="grid grid-cols-2 gap-3 px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] max-w-xl w-full mx-auto">
          <button type="button" className="btn min-h-[52px] font-semibold" onClick={() => void decide("hold")} disabled={savingPrice}>
            <X className="w-4 h-4" /> Hold back <span className="hidden lg:inline text-xs opacity-60">←</span>
          </button>
          <button type="button" className="btn btn-primary min-h-[52px] font-semibold" onClick={() => void decide("approve")} disabled={savingPrice}>
            {savingPrice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Approve <span className="hidden lg:inline text-xs opacity-70">Enter</span>
          </button>
          <p className="col-span-2 text-center text-[11px]" style={{ color: "var(--text-tertiary)" }}>
            <span className="lg:hidden">Swipe right to approve, left to hold back.</span>
            <span className="hidden lg:inline">Enter / → approve · ← hold back · E editor · Esc close</span>
          </p>
        </div>
      )}
    </div>
  );
}

function SchedulePicker({ count, pickedAt, customTime, busy, onPick, onCustom, onBack, onConfirm }: {
  count: number;
  pickedAt: Date | null;
  customTime: string;
  busy: boolean;
  onPick: (d: Date) => void;
  onCustom: (v: string) => void;
  onBack: () => void;
  onConfirm: (iso: string) => void;
}) {
  const now = new Date();
  const picks = scheduleQuickPicks(now);
  const check = pickedAt ? parseScheduleAt(pickedAt.toISOString(), now.getTime()) : null;
  const max = new Date(now.getTime() + 21 * 86_400_000);
  return (
    <div className="mt-4 text-left">
      <p className="text-sm font-semibold mb-2">When should they go live?</p>
      <div className="grid grid-cols-2 gap-2">
        {picks.map((p) => {
          const on = !customTime && pickedAt?.getTime() === p.at.getTime();
          return (
            <button key={p.label} type="button" className="btn min-h-[48px]" aria-pressed={on}
              style={on ? { borderColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 12%, transparent)" } : undefined}
              onClick={() => onPick(p.at)}>
              {p.label}
            </button>
          );
        })}
      </div>
      <label className="block text-xs mt-3" style={{ color: "var(--text-secondary)" }}>
        Or pick a time
        <input type="datetime-local" className="input w-full mt-1 min-h-[44px]" value={customTime}
          min={toLocalInputValue(new Date(now.getTime() + 15 * 60_000))} max={toLocalInputValue(max)}
          onChange={(e) => onCustom(e.target.value)} />
      </label>
      {check && !check.ok && <p className="text-xs mt-2" role="alert" style={{ color: "var(--danger)" }}>{check.error}</p>}
      <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>eBay holds them and puts them live then. Scheduling is free. Up to 3 weeks ahead.</p>
      <button type="button" className="btn btn-primary w-full min-h-[48px] mt-3" disabled={!check?.ok || busy}
        onClick={() => check?.ok && onConfirm(check.iso)}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarClock className="w-4 h-4" />}
        {check?.ok ? ` Schedule ${count} for ${formatScheduled(check.iso, now)}` : ` Schedule ${count}`}
      </button>
      <button type="button" className="btn w-full min-h-[44px] mt-2" onClick={onBack}>Back</button>
    </div>
  );
}
