"use client";

// Swipe-to-approve review (one card per item). Phone: swipe right to
// approve, left to skip. Computer: Enter / → approve, ← skip,
// E open the full editor, Esc close. Only the flagged fields are shown;
// a missing/flagged price can be fixed right on the card.
// Pure rules live in src/lib/review-queue.ts.

import { skuFromNeighbors } from "@/lib/sku-run";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, Check, ChevronLeft, LayoutList, Loader2, Pencil, Send, X } from "lucide-react";
import { formatScheduled, parseScheduleAt, scheduleQuickPicks, toLocalInputValue } from "@/lib/schedule-time";
import { bestListTime, bestTimePick, bestTimeWhy, type BestTime } from "@/lib/best-list-time";
import { Z } from "@/lib/z-layers";
import { formatMoney } from "@/lib/format";
import PriceFloorFields from "@/components/PriceFloorFields";
import ProblemBox, { type ProblemAction } from "@/components/ProblemBox";
import { decisionsWithProblems } from "@/lib/listing-problem-fix";
import QuickAnswers from "@/components/QuickAnswers";
import type { QuickKey } from "@/lib/quick-questions";
import StoreIntroHint from "@/components/StoreIntroHint";
import PhotoViewer from "@/components/PhotoViewer";
import { floorPercentOf, followFloor } from "@/lib/price-autopilot";
import { checkPriceAndFloor, moneyText } from "@/lib/offer-floor";
import {
  nextUndecided, swipeDecision, willList, draftIdsToList, stableOrder,
  type Decision, type Decisions, type ProofPhoto, type ReviewItem,
} from "@/lib/review-queue";
import { bumpPrice, type QuickFacts } from "@/lib/quick-facts";
import { ERAS, eraOfTitle, eraWords } from "@/lib/era";
import type { EraPrice } from "@/lib/era-price";
import { ALL_CONDITIONS } from "@/lib/bulk-edit";
import TitleCounter from "@/components/TitleCounter";
import { CreditNote } from "@/components/CreditNote";
import { nextSourceOnError, sourceChain, warmImages } from "@/lib/img-fallback";
import type { EbayCheck } from "@/lib/ebay-check-client";

interface Props {
  open: boolean;
  items: ReviewItem[];
  decisions: Decisions;
  onDecide: (draftId: string, d: Decision | null) => void;
  /** Saves a new price + Best Offer floor (null = no offers; floorTyped = the seller typed it, not just moved by the price); returns an error message or null. */
  onSavePrice: (draftId: string, price: number, floor: number | null, floorTyped: boolean) => Promise<string | null>;
  /** scheduleAt (ISO) = eBay puts them live at that time instead of now. */
  onListAll: (draftIds: string[], scheduleAt?: string) => void;
  /** Swap photo k with the main photo (batch upload). Only from the photo viewer's "Make main photo". */
  onSetCover?: (draftId: string, k: number) => void;
  /** Saves a new title; returns an error message or null. */
  onSaveTitle?: (draftId: string, title: string) => Promise<string | null>;
  /** Saves a tap-to-fix on brand, size or condition; returns an error message or null. */
  onSaveFacts?: (draftId: string, patch: QuickFacts) => Promise<string | null>;
  /** Saves a one-tap answer (floor = the lowest offer that goes with a new price); returns an error message or null. */
  onAnswer?: (draftId: string, key: QuickKey, value: string, floor: number | null) => Promise<string | null>;
  /** Another screen is open over the queue (e.g. the item's fields): keys and swipes pause. */
  paused?: boolean;
  /** Edit the rest of an item without leaving the app (batch upload: opens its card). */
  onEdit?: (draftId: string) => void;
  /** Background "Check with eBay" (nothing listed) for the card on screen and the next. */
  checkWithEbay?: (draftId: string) => Promise<EbayCheck | null>;
  /** Asking prices of others of the same age, looked up once the seller says the item is vintage/90s... */
  eraPrice?: (item: ReviewItem) => Promise<EraPrice | null>;
  /** Saves a new SKU ("" = none); returns an error message or null. */
  onSaveSku?: (draftId: string, sku: string, take?: boolean) => Promise<SkuSaveResult>;
  /** "List it now" on an item that didn't list (one item, right away). */
  onListOne?: (draftId: string) => void;
  /** Sets one eBay field; returns an error message or null. */
  onFixField?: (draftId: string, aspect: string, value: string) => Promise<string | null>;
  /** One-tap fixes: upload photos again, not a duplicate, all one item. */
  onProblemAction?: (draftId: string, kind: ProblemAction) => Promise<string | null>;
  /** Open on this item (e.g. coming back from the editor). */
  startAt?: string | null;
  /** Where "Fix other fields in the editor" goes (default /drafts/<id>). */
  editHref?: (draftId: string) => string;
  listing: boolean;
  /** Items still being read: they join the queue as they finish. */
  pending?: number;
  /** Items the AI couldn't read (fixed from the list). */
  unread?: number;
  /** How many of those only wait for AI credit (they finish by themselves). */
  creditWaiting?: number;
  /** The way out leads to the list of all items ("See all"), not just out. */
  hasList?: boolean;
  onClose: () => void;
}

/** A SKU save: null = saved; text = error; canTake = it's on an unlisted draft and can be moved here. */
export type SkuSaveResult = string | null | { error: string; canTake: boolean };

export default function ReviewQueue({ open, items: rawItems, decisions: savedDecisions, onDecide, onSavePrice, onListAll, onEdit, onSetCover, onSaveTitle, onSaveFacts, onAnswer, paused, checkWithEbay, eraPrice, onSaveSku, onListOne, onFixField, onProblemAction, startAt, editHref, listing, pending = 0, unread = 0, creditWaiting = 0, hasList, onClose }: Props) {
  // An approved item that didn't list isn't done: it comes back up first.
  const decisions = useMemo(() => decisionsWithProblems(savedDecisions, rawItems), [savedDecisions, rawItems]);
  const hrefFor = (id: string) => (editHref ? editHref(id) : `/drafts/${id}`);
  // The card on screen is remembered by draft id, not by position, and the
  // order is kept while open: an item finishing mid-review joins at the end
  // instead of swapping the card under your thumb.
  const router = useRouter();
  const [order, setOrder] = useState<string[]>([]);
  const [curId, setCurId] = useState<string | null>(null);
  const nextOrder = stableOrder(order, rawItems, curId);
  if (nextOrder !== order) setOrder(nextOrder);
  const byId = useMemo(() => new Map(rawItems.map((i) => [i.draftId, i])), [rawItems]);
  const items = useMemo(() => nextOrder.map((id) => byId.get(id)).filter((x): x is ReviewItem => !!x), [nextOrder, byId]);
  const [openedCount, setOpenedCount] = useState(0);
  const index = curId ? Math.max(0, items.findIndex((i) => i.draftId === curId)) : items.length;
  const setIndex = useCallback((f: (i: number) => number) => {
    const n = f(index);
    setCurId(n >= 0 && n < items.length ? items[n].draftId : null);
  }, [index, items]);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number; photo?: boolean } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  // Every card opens at its top. It used to keep the last card's scroll, so
  // each item began with a scroll back up to its photos (Dec 29).
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [curId]);
  const [priceInput, setPriceInput] = useState("");
  const [floorInput, setFloorInput] = useState("");
  // Typed on this card: the floor stops following the price.
  const [floorTyped, setFloorTyped] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [savingPrice, setSavingPrice] = useState(false);
  // What was last saved per draft this session (price + floor).
  const [prices, setPrices] = useState<Record<string, { price: number; floor: number | null; floorTyped: boolean }>>({});
  // Final step: List now, or Schedule… (pick a time).
  const [scheduling, setScheduling] = useState(false);
  const [customTime, setCustomTime] = useState("");
  const [pickedAt, setPickedAt] = useState<Date | null>(null);
  // Background eBay check per draft: "checking", a result, or null (hidden).
  const [ebayChecks, setEbayChecks] = useState<Record<string, EbayCheck | "checking" | null>>({});
  // Looking at photos never changes them (Dec 18, Sel: tapping thumbnails to
  // check the tag made the last one tapped the eBay main photo).
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  // The tag / SKU photo opened large (0 = tag when there is one). Viewing only.
  const [proofAt, setProofAt] = useState<number | null>(null);
  const [coverNote, setCoverNote] = useState<{ draftId: string; k: number } | null>(null);
  useEffect(() => {
    if (!coverNote) return;
    const t = window.setTimeout(() => setCoverNote(null), 10000);
    return () => window.clearTimeout(t);
  }, [coverNote]);
  const [prevCardId, setPrevCardId] = useState<string | null>(null);

  // Start at the first undecided card each time the queue opens.
  const [openedFor, setOpenedFor] = useState(false);
  if (open && !openedFor) {
    setOpenedFor(true);
    setScheduling(false);
    // Items may have been edited while the queue was closed: check afresh.
    setEbayChecks({});
    const ids = rawItems.map((i) => i.draftId);
    setOrder(ids);
    setOpenedCount(ids.length);
    const first = nextUndecided(rawItems, decisions);
    setCurId(startAt && ids.includes(startAt) ? startAt : first === -1 ? null : rawItems[first].draftId);
  } else if (!open && openedFor) {
    setOpenedFor(false);
  }

  if (open && curId && !byId.has(curId)) {
    const n = nextUndecided(items, decisions);
    setCurId(n === -1 ? null : items[n].draftId);
  }
  // Never an empty "All reviewed" while something still needs fixing.
  if (open && openedFor && !curId) {
    const stuck = items.find((i) => i.problem && !i.busy && !decisions[i.draftId]);
    if (stuck) setCurId(stuck.draftId);
  }
  const item = curId ? byId.get(curId) ?? null : null;
  if ((item?.draftId ?? null) !== prevCardId) { setPrevCardId(item?.draftId ?? null); setViewerAt(null); setProofAt(null); }
  const newSinceOpen = Math.max(0, items.length - openedCount);
  const undecidedLeft = items.filter((i) => !decisions[i.draftId]).length;
  const saved = useMemo(() => (item ? prices[item.draftId] ?? { price: item.price, floor: item.floor ?? null, floorTyped: !!item.floorTyped } : null), [item, prices]);
  const priceCheck = checkPriceAndFloor(priceInput, floorInput);

  // eBay's own check, run quietly for this card and the next one (one at a
  // time). A price saved from the card re-checks that item.
  const checkingNow = useRef(false);
  const nextId = item ? items[items.findIndex((i) => i.draftId === item.draftId) + 1]?.draftId ?? null : null;
  // Pictures load before you get to them: this card's photos and the next
  // two cards' (Dec 17: the strip used to start loading only when shown).
  const warmKey = open && item ? item.draftId : "";
  useEffect(() => {
    if (!warmKey) return;
    const at = items.findIndex((i) => i.draftId === warmKey);
    if (at < 0) return;
    const ahead = items.slice(at, at + 3);
    warmImages(ahead.flatMap((i) => [i.thumbnail, i.tagPhoto?.src ?? null, i.skuPhoto?.src ?? null, ...(i.photos ?? [])]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per card, not per items render
  }, [warmKey]);
  useEffect(() => {
    if (!open || !checkWithEbay || checkingNow.current) return;
    const todo = [item?.draftId, nextId].find((id): id is string => !!id && !(id in ebayChecks));
    if (!todo) return;
    checkingNow.current = true;
    setEbayChecks((p) => ({ ...p, [todo]: "checking" }));
    void checkWithEbay(todo).then((r) => {
      checkingNow.current = false;
      // Only if nothing changed this item meanwhile (a saved price clears it).
      // Otherwise still a new object, so the next card's check starts.
      setEbayChecks((p) => (p[todo] === "checking" ? { ...p, [todo]: r } : { ...p }));
    });
  }, [open, checkWithEbay, item?.draftId, nextId, ebayChecks]);
  const ebayCheck = item ? ebayChecks[item.draftId] : undefined;

  // An era the seller adds (chip or typed in the title) means the first price
  // was found without it: look up ones of the same age, once per era.
  const era = item ? eraOfTitle(item.title, item.brand) : "";
  const [eraSeen, setEraSeen] = useState<Record<string, string>>({});
  if (item && !(item.draftId in eraSeen)) setEraSeen((p) => ({ ...p, [item.draftId]: era }));
  const eraKey = item && era && eraSeen[item.draftId] !== undefined && eraSeen[item.draftId] !== era ? `${item.draftId}|${era}` : null;
  const [eraPrices, setEraPrices] = useState<Record<string, EraPrice | "looking" | null>>({});
  const eraAsk = useRef({ item, eraPrice });
  useEffect(() => { eraAsk.current = { item, eraPrice }; });
  const eraWanted = eraKey && !(eraKey in eraPrices) ? eraKey : null;
  useEffect(() => {
    if (!eraWanted) return;
    // A title still being typed ("Vintage" -> "Vintage 90s") asks once.
    const t = window.setTimeout(() => {
      const { item: it, eraPrice: ask } = eraAsk.current;
      if (!it || !ask) return;
      setEraPrices((p) => ({ ...p, [eraWanted]: "looking" }));
      void ask(it).then((r) => setEraPrices((p) => ({ ...p, [eraWanted]: r })), () => setEraPrices((p) => ({ ...p, [eraWanted]: null })));
    }, 700);
    return () => window.clearTimeout(t);
  }, [eraWanted]);
  const eraFound = eraKey ? eraPrices[eraKey] : null;

  const [priceFor, setPriceFor] = useState<string | null>(null);
  if (item && priceFor !== item.draftId) {
    setPriceFor(item.draftId);
    setPriceInput(moneyText(saved?.price ?? null));
    setFloorInput(moneyText(saved?.floor ?? null));
    setFloorTyped(!!saved?.floorTyped);
    setPriceError(null);
  }

  // The card came up to be fixed: once it's done, on to whatever is still
  // open (or the end), not to the next one already approved.
  const [fixing, setFixing] = useState<string | null>(null);
  if (item?.problem && fixing !== item.draftId) setFixing(item.draftId);
  const advance = useCallback(() => {
    setDrag(null);
    setIndex((i) => {
      const n = nextUndecided(items, decisions, i + 1);
      if (n === -1 && items[i]?.draftId === fixing) {
        const k = items.findIndex((x, j) => j !== i && !decisions[x.draftId]);
        return k === -1 ? items.length : k;
      }
      return n === -1 ? Math.min(i + 1, items.length) : n;
    });
  }, [items, decisions, setIndex, fixing]);

  // What's typed on the card is saved before the card is left, whichever way
  // (Dec 24, Sel: a title typed without tapping Save was lost on Approve).
  const cardEditors = useRef(new Set<() => Promise<string | null>>());
  const onLeaveCard = useCallback<OnLeave>((save) => {
    const set = cardEditors.current;
    set.add(save);
    return () => { set.delete(save); };
  }, []);
  /** false = something couldn't be saved; the card says what and stays. */
  const saveTyped = useCallback(async (): Promise<boolean> => {
    for (const save of [...cardEditors.current]) if (await save()) return false;
    return true;
  }, []);

  /** The price boxes: saved when they hold a valid new price (a half-typed one is left out). */
  const saveTypedPrice = useCallback(async (): Promise<boolean> => {
    if (!item || !priceCheck.ok || priceCheck.price == null) return true;
    const p = priceCheck.price;
    const f = priceCheck.floor;
    if (p === saved?.price && f === (saved?.floor ?? null)) return true;
    setSavingPrice(true);
    const err = await onSavePrice(item.draftId, p, f, floorTyped);
    setSavingPrice(false);
    if (err) { setPriceError(err); return false; }
    setPrices((prev) => ({ ...prev, [item.draftId]: { price: p, floor: f, floorTyped } }));
    // The saved price changed what eBay sees: the old result no longer
    // applies (null = hide it; the real List checks again).
    setEbayChecks((prev) => ({ ...prev, [item.draftId]: null }));
    return true;
  }, [item, priceCheck, saved, floorTyped, onSavePrice]);

  const deciding = useRef(false);
  const decide = useCallback(async (d: Decision) => {
    if (!item || item.busy || deciding.current) return; // a double swipe / Enter while saving
    deciding.current = true;
    try {
      await decideInner(d);
    } finally {
      deciding.current = false;
    }
    async function decideInner(d: Decision) {
    if (!item) return;
    if (d === "approve" && (!priceCheck.ok || priceCheck.price == null)) {
      setDrag(null);
      setPriceError(priceCheck.priceError ? `${priceCheck.priceError} Fix it to approve this one.` : "Fix the lowest offer to approve this one.");
      return;
    }
    if (!(await saveTyped()) || !(await saveTypedPrice())) { setDrag(null); return; }
    onDecide(item.draftId, d);
    // A fixed item is listed right here; the card stays until it's in or says why not.
    if (d === "approve" && item.problem && onListOne) { setDrag(null); onListOne(item.draftId); return; }
    advance();
    }
  }, [item, priceCheck, saveTyped, saveTypedPrice, onDecide, onListOne, advance]);

  // Back, Close and "Fix other fields" keep what was typed too.
  const leaveCard = useCallback(async (go: () => void) => {
    if (deciding.current) return;
    deciding.current = true;
    try {
      if (!(await saveTyped()) || !(await saveTypedPrice())) return;
    } finally {
      deciding.current = false;
    }
    go();
  }, [saveTyped, saveTypedPrice]);

  useEffect(() => {
    if (!open || paused || viewerAt !== null || proofAt !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inField = t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT" || !!t?.isContentEditable;
      if ((e.target as HTMLElement | null)?.closest?.("[data-own-keys]")) return; // the SKU box handles its own keys
      if (e.key === "Escape") { e.preventDefault(); void leaveCard(onClose); return; }
      if (!item) return;
      if ((e.key === "Enter" && t?.tagName !== "TEXTAREA") || (!inField && e.key === "ArrowRight")) { e.preventDefault(); void decide("approve"); }
      else if (!inField && (e.key === "ArrowLeft" || e.key === "Backspace")) { e.preventDefault(); void decide("hold"); }
      else if (!inField && (e.key === "e" || e.key === "E")) { e.preventDefault(); void leaveCard(() => { if (onEdit) onEdit(item.draftId); else router.push(hrefFor(item.draftId)); }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- hrefFor only reads editHref
  }, [open, paused, viewerAt, proofAt, item, decide, leaveCard, onClose, onEdit, router, editHref]);

  if (!open) return null;

  const proof = item ? [item.tagPhoto, item.skuPhoto].filter((p): p is ProofPhoto => !!p) : [];
  // A new price moves the floor with it until the seller types a floor.
  const changePrice = (v: string) => {
    if (!item) return;
    setPriceInput(v);
    if (!floorTyped) setFloorInput((f) => followFloor({ price: v, floor: f, pct: item.floorPercent ?? floorPercentOf(saved?.price, saved?.floor), cost: item.cost }));
    setPriceError(null);
  };
  const answer = async (key: QuickKey, value: string): Promise<string | null> => {
    if (!item || !onAnswer) return null;
    const id = item.draftId;
    const pct = item.floorPercent ?? floorPercentOf(saved?.price, saved?.floor);
    const next = key === "price" ? checkPriceAndFloor(value, floorTyped ? floorInput : followFloor({ price: value, floor: floorInput, pct, cost: item.cost })) : null;
    const err = await onAnswer(id, key, value, next?.floor ?? null);
    if (err) return err;
    if (next?.price != null) {
      changePrice(value);
      setPrices((prev) => ({ ...prev, [id]: { price: next.price!, floor: next.floor, floorTyped } }));
    }
    // eBay's earlier answer was for the item before this.
    setEbayChecks((prev) => (id in prev ? { ...prev, [id]: null } : prev));
    return null;
  };
  // The problem box asks some of these itself.
  const asked = new Set(item?.problem?.steps.map((s) => s.kind) ?? []);
  const questions = item && !item.busy && onAnswer ? (item.quick?.questions ?? []).filter((q) => !(q.key !== "genuine" && q.key !== "size" && item.problem) && !asked.has(q.key as never)) : [];
  const words = item?.quick && onAnswer ? item.quick.rest : item?.reasons ?? [];
  // One SKU row on the card: inside the problem box when that's the fix.
  const skuInProblem = !item?.busy && !!item?.problem?.steps.some((s) => s.kind === "sku" || s.kind === "skuConfirm");
  const skuLine = item && (
    <SkuLine key={item.draftId} sku={item.sku} suggest={questions.some((q) => q.key === "sku") ? null : item.skuSuggest ?? skuFromNeighbors(items.map((x) => x.sku), items.indexOf(item))} onLeave={onLeaveCard} onSave={onSaveSku ? (v, take) => onSaveSku(item.draftId, v, take) : undefined} />
  );
  const openDetails = () => { if (item) void leaveCard(() => { if (onEdit) onEdit(item.draftId); else router.push(hrefFor(item.draftId)); }); };
  const listOne = !!item?.problem && !!onListOne;
  const sending = items.filter((i) => i.busy).length;
  const toList = draftIdsToList(items, decisions);
  const decided = items.filter((it) => decisions[it.draftId]).length;
  const dx = drag?.x ?? 0;
  const hint = dx > 40 ? "approve" : dx < -40 ? "hold" : null;

  return (
    <div className="fixed inset-0 flex flex-col" style={{ zIndex: Z.sheet, background: "var(--bg-page)" }} role="dialog" aria-modal="true" aria-label="Review items" data-lf-step="review" data-lf-draft={item?.draftId}>
      {item && viewerAt !== null && (
        <PhotoViewer
          photos={item.fullPhotos?.length ? item.fullPhotos : item.photos?.length ? item.photos : item.thumbnail ? [item.thumbnail] : []}
          alts={(item.fullPhotos?.length ? item.fullPhotos : item.photos ?? []).map((_, k) => [...(item.photoAlts?.[k] ?? []), item.photos?.[k]].filter((u): u is string => !!u))}
          index={viewerAt}
          onClose={() => setViewerAt(null)}
          zIndex={Z.sheet + 1}
          footer={onSetCover && (item.photos?.length ?? 0) > 1 ? (k) => (k === 0
            ? <span className="text-white/80 text-sm">This is the main photo</span>
            : <button type="button" className="rounded-full bg-white text-black font-semibold px-5 min-h-[48px]" data-testid="make-main-photo"
                onClick={() => { onSetCover(item.draftId, k); setCoverNote({ draftId: item.draftId, k }); setViewerAt(null); }}>Make main photo</button>) : undefined}
        />
      )}
      {proofAt !== null && proof.length > 0 && (
        <PhotoViewer photos={proof.map((p) => p.src)} alts={proof.map((p) => p.alts ?? [])} index={Math.min(proofAt, proof.length - 1)} onClose={() => setProofAt(null)} zIndex={Z.sheet + 1} />
      )}
      <div data-lf-tap="decide" className="flex items-center justify-between gap-2 px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-3 max-w-xl w-full mx-auto">
        <button type="button" onClick={() => void leaveCard(onClose)} className="btn text-sm" aria-label={hasList ? "See all items" : "Close review"}>{hasList ? <><LayoutList className="w-4 h-4" /> See all</> : <><X className="w-4 h-4" /> Close</>}</button>
        <p className="text-sm font-semibold tabular-nums" aria-live="polite">{Math.min(index + 1, items.length)} / {items.length} · {decided} reviewed{newSinceOpen > 0 ? ` · +${newSinceOpen} new` : ""}</p>
        <button type="button" className="btn text-sm" disabled={index === 0} onClick={() => void leaveCard(() => setIndex((i) => Math.max(0, i - 1)))} aria-label="Previous item"><ChevronLeft className="w-4 h-4" /></button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-2 max-w-xl w-full mx-auto" ref={scrollRef} data-testid="review-scroll">
        {item ? (
          <div
            ref={cardRef}
            className="card w-full p-3 select-none touch-pan-y"
            style={{
              transform: `translateX(${dx}px) rotate(${dx / 30}deg)`,
              transition: drag ? "none" : "transform .18s ease",
              borderColor: hint === "approve" ? "var(--success)" : hint === "hold" ? "var(--danger)" : undefined,
            }}
            onPointerDown={(e) => {
              if (paused || (e.target as HTMLElement).closest("input,textarea,select,button,a")) return;
              start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, photo: !!(e.target as HTMLElement).closest("[data-view-photo]") };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!start.current || start.current.id !== e.pointerId) return;
              setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y });
            }}
            onPointerUp={(e) => {
              if (!start.current) return;
              const mx = e.clientX - start.current.x, my = e.clientY - start.current.y;
              const d = swipeDecision(mx, my, cardRef.current?.offsetWidth ?? 360);
              const tappedPhoto = start.current.photo && Math.abs(mx) < 8 && Math.abs(my) < 8;
              start.current = null;
              if (tappedPhoto) { setDrag(null); setViewerAt(0); return; }
              if (d) void decide(d);
              else setDrag(null);
            }}
            onPointerCancel={() => { start.current = null; setDrag(null); }}
          >
            {item.busy
              ? <p className="rounded-xl p-3 mb-2 text-sm font-semibold flex items-center gap-2" role="status" data-testid="item-busy" style={{ background: "var(--glass)" }}><Loader2 className="w-4 h-4 animate-spin shrink-0" /> {item.busy}</p>
              : item.problem && (
                <ProblemBox
                  key={`p-${item.draftId}`} problem={item.problem} skuFix={skuLine}
                  onUseSku={onSaveSku ? async (v) => { const e = await onSaveSku(item.draftId, v); return e && typeof e !== "string" ? e.error : e; } : undefined}
                  onField={onFixField ? (a, v) => onFixField(item.draftId, a, v) : undefined}
                  onAction={onProblemAction ? (k) => onProblemAction(item.draftId, k) : undefined}
                  onDetails={openDetails}
                />
              )}
            <div data-lf-tap="photos">
            {/* The main photo with the tag beside it: brand and size are checked without scrolling. */}
            <div className="flex gap-2 mb-2 h-[25vh] min-h-[150px]">
              {item.thumbnail ? (
                <MainPhoto src={item.thumbnail} alts={item.thumbnailAlts} />
              ) : (
                <div data-testid="review-main-photo" className="flex-1 min-w-0 h-full rounded-xl" style={{ background: "var(--glass)" }} />
              )}
              {item.tagPhoto && <ProofThumb key={item.tagPhoto.src} photo={item.tagPhoto} label="tag" className="w-[42%] h-full" onOpen={() => setProofAt(0)} />}
            </div>
            {item.photos && item.photos.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto mb-2" aria-label="Photos">
                {item.photos.map((u, k) => (
                  <button key={`${u}-${k}`} type="button"
                    onClick={() => setViewerAt(k)}
                    aria-label={k === 0 ? "View main photo" : `View photo ${k + 1}`}
                    data-testid="review-thumb"
                    className="relative shrink-0 rounded-md overflow-hidden"
                    style={{ outline: k === 0 ? "2px solid var(--accent)" : undefined }}>
                    {k === 0 && <span className="absolute bottom-0 left-0 right-0 text-xs font-semibold text-center text-white bg-black/60 leading-tight">Main</span>}
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
                    <img src={u} onError={nextSourceOnError(sourceChain(u, item.photoAlts?.[k]))} alt="" draggable={false} decoding="async" className="w-12 h-12 object-cover" />
                  </button>
                ))}
              </div>
            )}
            </div>
            {questions.length > 0 && <div className="mb-2"><QuickAnswers key={`q-${item.draftId}`} questions={questions} onAnswer={answer} disabled={savingPrice} /></div>}
            <div className="mb-2" data-lf-tap="facts">
              <FactChips
                key={`f-${item.draftId}`} item={item} onLeave={onLeaveCard}
                onSave={onSaveFacts ? async (patch) => {
                  const err = await onSaveFacts(item.draftId, patch);
                  // eBay's earlier answer was for the old values.
                  if (!err) setEbayChecks((prev) => ({ ...prev, [item.draftId]: null }));
                  return err;
                } : undefined}
              />
            </div>
            {coverNote?.draftId === item.draftId && (
              <p className="text-xs mb-2 flex items-center gap-2" role="status" data-testid="cover-changed">
                <span style={{ color: "var(--text-secondary)" }}>Main photo changed.</span>
                <button type="button" className="underline font-semibold min-h-[44px]" style={{ color: "var(--accent-text)" }} onClick={() => { onSetCover?.(item.draftId, coverNote.k); setCoverNote(null); }}>Undo</button>
              </p>
            )}
            <div data-lf-tap="title">
            <TitleLine key={`t-${item.draftId}`} title={item.title} onLeave={onLeaveCard} onSave={onSaveTitle ? async (v) => {
              const err = await onSaveTitle(item.draftId, v);
              // eBay's earlier answer was for the old title.
              if (!err) setEbayChecks((p) => (item.draftId in p ? { ...p, [item.draftId]: null } : p));
              return err;
            } : undefined} />
            </div>
            <div data-lf-tap="price">
            {/* One row (wraps on a very narrow phone): −5 / +5, price, lowest offer. */}
            <div className="flex flex-wrap items-end gap-2 mt-2">
            {priceCheck.price != null && (
              <div className="flex gap-1.5" data-testid="price-bump">
                {[-5, 5].map((by) => (
                  <button key={by} type="button" className="btn text-sm min-h-[48px] w-12 !px-0" aria-label={by < 0 ? "$5 less" : "$5 more"} disabled={savingPrice} onClick={() => changePrice(bumpPrice(priceCheck.price, by))}>
                    {by < 0 ? "−$5" : "+$5"}
                  </button>
                ))}
              </div>
            )}
            <PriceFloorFields
              idPrefix={`review-${item.draftId}`}
              className="flex-1 min-w-[208px]"
              compact
              price={priceInput}
              floor={floorInput}
              onPriceChange={changePrice}
              onFloorChange={(v) => { setFloorInput(v); setFloorTyped(true); setPriceError(null); }}
              floorFollows={!floorTyped}
              disabled={savingPrice}
            />
            </div>
            {eraFound && era && (
              <div className="mt-2 text-sm flex flex-wrap items-center gap-2" role="status" data-testid="era-price">
                {eraFound === "looking"
                  ? <span className="flex items-center gap-2" style={{ color: "var(--text-secondary)" }}><Loader2 className="w-4 h-4 animate-spin" /> Looking up {eraWords(era)} prices…</span>
                  : <>
                      <span className="flex-1 min-w-[180px]">{eraWords(era)} ones ask {formatMoney(eraFound.low)} to {formatMoney(eraFound.high)} ({eraFound.used} on eBay).</span>
                      {priceCheck.price !== eraFound.typical && (
                        <button type="button" className="btn text-sm min-h-[44px] px-3" disabled={savingPrice} onClick={() => changePrice(moneyText(eraFound.typical))}>Use {formatMoney(eraFound.typical)}</button>
                      )}
                    </>}
              </div>
            )}
            </div>
            {priceError && <span className="text-xs mt-1 block" style={{ color: "var(--danger)" }} role="alert">{priceError}</span>}
            <div className="flex items-center gap-2 mt-2" data-lf-tap="sku">
            {item.skuPhoto && <ProofThumb key={item.skuPhoto.src} photo={item.skuPhoto} label="SKU" className="w-12 h-12" onOpen={() => setProofAt(proof.length - 1)} />}
            <div className="flex-1 min-w-0">
            {skuInProblem ? null : skuLine}
            </div>
              <span className="shrink-0 text-xs rounded-full px-2 py-0.5" style={{ background: "var(--glass)", color: willList({ ...item }, decisions) ? "var(--success)" : "var(--text-secondary)" }}>
                {decisions[item.draftId] === "approve" ? "Approved" : decisions[item.draftId] === "hold" ? "Skipped" : item.ready ? "Ready" : "Needs a look"}
              </span>
            </div>
            {(item.flaws || item.measurements) && (
              <div className="mt-3 text-sm flex flex-col gap-1" data-testid="review-details">
                {item.flaws && <p><span className="font-semibold">Flaws:</span> {item.flaws}</p>}
                {item.measurements && <p style={{ color: "var(--text-secondary)" }}>{item.measurements}</p>}
              </div>
            )}
            {ebayCheck && (
              <p className="text-xs mt-2 flex items-start gap-1.5" data-testid="ebay-check" role="status"
                style={{ color: ebayCheck === "checking" ? "var(--text-tertiary)" : ebayCheck.ok ? "var(--success)" : "var(--danger)" }}>
                {ebayCheck === "checking"
                  ? <><Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> Checking with eBay…</>
                  : ebayCheck.ok
                    ? <><Check className="w-3.5 h-3.5 shrink-0" /> {ebayCheck.text}</>
                    : <><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> eBay would refuse this: {ebayCheck.text}</>}
              </p>
            )}
            {!item.problem && words.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1">
                {words.map((r) => (
                  <li key={r} className="text-xs flex items-start gap-1.5" style={{ color: "var(--warning-text)" }}>
                    <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" /> {r}
                  </li>
                ))}
              </ul>
            )}
            <StoreIntroHint className="mt-2" />
            {onEdit ? (
              <button type="button" data-lf-tap="fields" onClick={() => void leaveCard(() => onEdit(item.draftId))} className="text-sm underline mt-2 inline-flex items-center gap-1 min-h-[44px]" style={{ color: "var(--accent-text)" }}>
                <Pencil className="w-3 h-3" /> Fix other fields<span className="hidden lg:inline"> (E)</span>
              </button>
            ) : (
              <Link href={hrefFor(item.draftId)} data-lf-tap="fields" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); void leaveCard(() => router.push(hrefFor(item.draftId))); }} className="text-sm underline mt-2 inline-flex items-center gap-1 min-h-[44px]" style={{ color: "var(--accent-text)" }}>
                <Pencil className="w-3 h-3" /> Fix other fields in the editor<span className="hidden lg:inline"> (E)</span>
              </Link>
            )}
          </div>
        ) : (
          <div className="card w-full p-6 text-center">
            <p className="font-semibold">{pending > 0 ? "All reviewed so far" : "All reviewed"}</p>
            <p className="text-sm mt-1" style={{ color: "var(--text-secondary)" }}>
              {toList.length} item{toList.length === 1 ? "" : "s"} ready to list · {items.length - toList.length - sending} skipped or still need a look (they stay in Drafts).
            </p>
            {sending > 0 && (
              <p className="text-sm mt-2 flex items-center justify-center gap-2" role="status"><Loader2 className="w-4 h-4 animate-spin" /> {sending} on the way to eBay.</p>
            )}
            {pending > 0 && (
              <p className="text-sm mt-2 flex items-center justify-center gap-2" role="status" data-testid="review-pending">
                <Loader2 className="w-4 h-4 animate-spin" /> {pending} more still being read. They show up here.
              </p>
            )}
            {creditWaiting > 0 && <div className="text-sm mt-2"><CreditNote waiting={creditWaiting} /></div>}
            {unread > creditWaiting && (
              <button type="button" className="text-sm underline mt-2 min-h-[44px]" style={{ color: "var(--danger)" }} onClick={onClose}>
                {unread - creditWaiting} couldn&apos;t be read. {hasList ? "See all" : "Close"} to try {unread - creditWaiting === 1 ? "it" : "them"} again.
              </button>
            )}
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

      {item?.busy && (
        <div data-lf-tap="decide" className="px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] max-w-xl w-full mx-auto">
          <button type="button" className="btn w-full min-h-[52px] font-semibold" onClick={() => void leaveCard(advance)}>Next item</button>
        </div>
      )}
      {item && !item.busy && (
        <div data-lf-tap="decide" className="grid grid-cols-2 gap-3 px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] max-w-xl w-full mx-auto">
          <button type="button" className="btn min-h-[52px] font-semibold" onClick={() => void decide("hold")} disabled={savingPrice}>
            <X className="w-4 h-4" /> Skip <span className="hidden lg:inline text-xs opacity-60">←</span>
          </button>
          <button type="button" className="btn btn-primary min-h-[52px] font-semibold" onClick={() => void decide("approve")} disabled={savingPrice}>
            {savingPrice ? <Loader2 className="w-4 h-4 animate-spin" /> : listOne ? <Send className="w-4 h-4" /> : <Check className="w-4 h-4" />} {listOne ? "List it now" : "Approve"} <span className="hidden lg:inline text-xs opacity-70">Enter</span>
          </button>
{index === 0 && (<p className="col-span-2 text-center text-xs" style={{ color: "var(--text-tertiary)" }}>
            <span className="lg:hidden">Approved items list when you finish. Skipped ones stay in Drafts. Swipe right to approve, left to skip.</span>
            <span className="hidden lg:inline">Approved items list when you finish · Enter / → approve · ← skip · E editor · Esc close</span>
          </p>)}
        </div>
      )}
    </div>
  );
}

// Round 5 #8: best time to list from the seller's own sales (once per page load).
let bestTimeCache: Promise<BestTime | null> | null = null;
function useBestTime(): BestTime | null {
  const [best, setBest] = useState<BestTime | null>(null);
  useEffect(() => {
    let live = true;
    bestTimeCache ??= fetch("/api/sales/sold-times")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { soldAts?: string[] } | null) => (d?.soldAts ? bestListTime(d.soldAts) : null))
      .catch(() => null);
    bestTimeCache.then((b) => { if (live) setBest(b); });
    return () => { live = false; };
  }, []);
  return best;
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
  const best = useBestTime();
  const base = scheduleQuickPicks(now);
  const bestPick = best ? bestTimePick(best, now) : null;
  const picks = bestPick && !base.some((p) => p.at.getTime() === bestPick.at.getTime()) ? [bestPick, ...base] : base;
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
      {best && <p className="text-xs mt-2" style={{ color: "var(--text-secondary)" }} data-testid="best-time-why">{bestTimeWhy(best)}</p>}
      <label className="block text-xs mt-3" style={{ color: "var(--text-secondary)" }}>
        Or pick a time
        <input type="datetime-local" className="input w-full mt-1 min-h-[44px]" value={customTime}
          min={toLocalInputValue(new Date(now.getTime() + 15 * 60_000))} max={toLocalInputValue(max)}
          onChange={(e) => onCustom(e.target.value)} />
      </label>
      {check && !check.ok && <p className="text-xs mt-2" role="alert" style={{ color: "var(--danger)" }}>{check.error}</p>}
      <p className="text-xs mt-2" style={{ color: "var(--text-tertiary)" }}>eBay holds them and puts them live then. Scheduling is free. Up to 3 weeks ahead.</p>
      <button type="button" className="btn btn-primary w-full min-h-[48px] mt-3" disabled={!check?.ok || busy}
        onClick={() => check?.ok && onConfirm(check.iso)}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarClock className="w-4 h-4" />}
        {check?.ok ? ` Schedule ${count} for ${formatScheduled(check.iso, now)}` : ` Schedule ${count}`}
      </button>
      <button type="button" className="btn w-full min-h-[44px] mt-2" onClick={onBack}>Back</button>
    </div>
  );
}

/**
 * The card's big photo. React reuses the same <img> from card to card (a key
 * stacked two items' photos, Dec 18), and iPhone Safari keeps painting the
 * OLD picture until the new one arrives, and keeps it for good when the new
 * one fails on a weak signal (Dec 20, 2026: the Chicago Bears card showed
 * the Astros shirt from another card). So the picture is hidden until THIS
 * card's photo has loaded, and says so plainly if it can't load.
 */
function MainPhoto({ src, alts }: { src: string; alts?: Array<string | null | undefined> }) {
  const chain = useMemo(() => sourceChain(src, alts), [src, alts]);
  const [state, setState] = useState<{ for: string; status: "loading" | "ok" | "failed" }>({ for: src, status: "loading" });
  const status = state.for === src ? state.status : "loading";
  if (state.for !== src) setState({ for: src, status: "loading" });
  const failover = nextSourceOnError(chain);
  return (
    <div className="relative flex-1 min-w-0 h-full rounded-xl overflow-hidden" style={{ background: "var(--glass)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- storage URL */}
      <img data-testid="review-main-photo" data-view-photo src={src} alt="Main photo (tap to view)" draggable={false} decoding="async" fetchPriority="high"
        className="w-full h-full object-contain cursor-zoom-in"
        style={{ visibility: status === "ok" ? "visible" : "hidden" }}
        onLoad={(e) => { if (chain.includes(e.currentTarget.getAttribute("src") ?? "")) setState({ for: src, status: "ok" }); }}
        onError={(e) => {
          const now = e.currentTarget.getAttribute("src") ?? "";
          if (!chain.includes(now)) return;
          if (chain.indexOf(now) + 1 >= chain.length) setState({ for: src, status: "failed" });
          else failover(e);
        }} />
      {status !== "ok" && (
        <div data-view-photo className="absolute inset-0 flex items-center justify-center text-xs text-center px-4" style={{ color: "var(--text-secondary)" }} data-testid="review-main-photo-status">
          {status === "failed" ? "Photo didn't load (weak signal?). Tap to open it." : <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading photo" />}
        </div>
      )}
    </div>
  );
}

/** The tag or SKU photo beside what was read from it. Tapping only looks. Gone when no copy loads. */
function ProofThumb({ photo, label, className, onOpen }: { photo: ProofPhoto; label: string; className: string; onOpen: () => void }) {
  const chain = sourceChain(photo.src, photo.alts);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <button type="button" onClick={onOpen} aria-label={`Look at the ${label} photo`} data-testid={`proof-${label.toLowerCase()}`}
      data-lf-tap="photos" className={`relative shrink-0 rounded-lg overflow-hidden ${className}`} style={{ background: "var(--glass)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview or storage URL */}
      <img src={photo.src} alt={`${label} photo`} draggable={false} decoding="async" className="w-full h-full object-cover"
        onError={(e) => {
          const now = e.currentTarget.getAttribute("src") ?? "";
          if (chain.indexOf(now) + 1 >= chain.length) setFailed(true);
          else nextSourceOnError(chain)(e);
        }} />
    </button>
  );
}

const CHIP = "text-sm rounded-full px-3 min-h-[44px] border max-w-full";
const chipStyle = (empty: boolean) => ({ background: "var(--glass)", borderColor: empty ? "var(--warning-border)" : "var(--glass-line)", color: empty ? "var(--warning-text)" : "var(--text-primary)" });

/** Brand, size and condition: tap to fix. Size is eBay's own list when the category has one. */
function FactChips({ item, onSave, onLeave }: { item: ReviewItem; onSave?: (patch: QuickFacts) => Promise<string | null>; onLeave: OnLeave }) {
  const [editing, setEditing] = useState<"brand" | "size" | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (patch: QuickFacts): Promise<string | null> => {
    if (!onSave) return null;
    setSaving(true);
    const e = await onSave(patch);
    setSaving(false);
    setErr(e);
    if (!e) setEditing(null);
    return e;
  };
  // A brand or size typed but not saved is saved when the card is left. An
  // emptied box isn't: clearing the brand takes a tap on Save.
  const typed = text.replace(/\s+/g, " ").trim();
  const unsaved = !!editing && !!typed && typed !== (item[editing] ?? "");
  useEffect(() => onLeave(() => (editing && unsaved ? save({ [editing]: typed }) : Promise.resolve(null))));
  if (!onSave) {
    const facts = [item.brand && `Brand: ${item.brand}`, item.size && `Size: ${item.size}`, item.condition].filter((c): c is string => !!c);
    if (!facts.length) return null;
    return (
      <div className="flex flex-wrap gap-1.5" data-testid="review-chips">
        {facts.map((c) => <span key={c} className="text-xs rounded-full px-2 py-0.5" style={{ background: "var(--glass)" }}>{c}</span>)}
      </div>
    );
  }
  if (editing) {
    const label = editing === "brand" ? "Brand" : "Size";
    const submit = () => {
      if (typed === (item[editing] ?? "")) { setEditing(null); setErr(null); return; }
      void save({ [editing]: typed });
    };
    return (
      <div className="flex-1 min-w-0" data-testid="review-fact-edit" data-own-keys>
        <label className="text-xs font-semibold block mb-1" htmlFor={`fact-${item.draftId}`}>{label}</label>
        <input
          id={`fact-${item.draftId}`} autoFocus value={text} disabled={saving} className="input w-full text-base py-2"
          placeholder={editing === "brand" ? "Blank = Unbranded" : "e.g. L"}
          onChange={(e) => { setText(e.target.value); setErr(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } if (e.key === "Escape") { e.preventDefault(); setEditing(null); setErr(null); } }}
        />
        {err && <span className="text-xs mt-1 block" style={{ color: "var(--danger)" }} role="alert">{err}</span>}
        <div className="flex gap-2 mt-2">
          <button type="button" className="btn btn-primary min-h-[44px] px-4" disabled={saving} onClick={submit}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}</button>
          <button type="button" className="btn min-h-[44px] px-3" disabled={saving} onClick={() => { setEditing(null); setErr(null); }}>Cancel</button>
        </div>
      </div>
    );
  }
  const era = eraOfTitle(item.title, item.brand);
  // Only a question, and only while the title has no era.
  const hint = !era && item.eraHint ? item.eraHint : null;
  const edit = (f: "brand" | "size") => { setText(item[f] ?? ""); setErr(null); setEditing(f); };
  const pick = (label: string, value: string, options: readonly string[], onPick: (v: string) => void) => (
    <select aria-label={label} className={`${CHIP} appearance-none truncate`} style={chipStyle(!value)} value={value} disabled={saving}
      onChange={(e) => { if (e.target.value && e.target.value !== value) onPick(e.target.value); }}>
      {!options.includes(value) && <option value={value}>{value ? (label === "Size" ? `Size: ${value}` : value) : `${label}?`}</option>}
      {options.map((o) => <option key={o} value={o}>{label === "Size" ? `Size: ${o}` : o}</option>)}
    </select>
  );
  return (
    <div className="min-w-0" data-testid="review-chips" data-own-keys>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={`${CHIP} truncate`} style={chipStyle(!item.brand)} disabled={saving} onClick={() => edit("brand")} aria-label="Change brand">
          {item.brand ? `Brand: ${item.brand}` : "Brand?"}
        </button>
        {item.sizeOptions?.length
          ? pick("Size", item.size ?? "", item.sizeOptions, (v) => void save({ size: v }))
          : <button type="button" className={`${CHIP} truncate`} style={chipStyle(!item.size)} disabled={saving} onClick={() => edit("size")} aria-label="Change size">{item.size ? `Size: ${item.size}` : "Size?"}</button>}
        {pick("Condition", item.condition ?? "", ALL_CONDITIONS, (v) => void save({ condition: v }))}
        <select aria-label="Era" data-testid="review-era" className={`${CHIP} appearance-none truncate`} style={chipStyle(false)} value={era} disabled={saving}
          onChange={(e) => void save({ era: e.target.value })}>
          <option value="">{era ? "No era" : "Era: none"}</option>
          {ERAS.map((o) => <option key={o} value={o}>{eraWords(o)}</option>)}
        </select>
      </div>
      {hint && (
        <button type="button" data-testid="review-era-hint" disabled={saving} onClick={() => void save({ era: hint.era })}
          className="mt-2 rounded-lg px-3 py-2 min-h-[44px] text-sm text-left w-full"
          style={{ background: "var(--glass)", border: "1px dashed var(--glass-line)" }}>
          <span className="font-semibold">{eraWords(hint.era)}? Tap to add.</span> <span style={{ color: "var(--text-secondary)" }}>{hint.why}</span>
        </button>
      )}
      {err && <span className="text-xs mt-1 block" style={{ color: "var(--danger)" }} role="alert">{err}</span>}
    </div>
  );
}

/** Registers "save what's typed" for the card; returns the un-register. */
type OnLeave = (save: () => Promise<string | null>) => () => void;

const TITLE_SAVE_MS = 500;

/**
 * The title, fixable in place (tap ✎). It saves by itself (Dec 24, Sel): half
 * a second after the last key, when the card is left and when the app is
 * hidden. Done only closes the box; Undo puts the title from before back.
 */
function TitleLine({ title, onSave, onLeave }: { title: string; onSave?: (title: string) => Promise<string | null>; onLeave: OnLeave }) {
  const [shown, setShown] = useState(title);
  const [prev, setPrev] = useState(title);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [err, setErr] = useState<string | null>(null);
  if (prev !== title) { setPrev(title); if (!editing) setShown(title); }
  // before = when the box opened, saved = last one that got through, want = what's typed.
  const edit = useRef<{ before: string; saved: string; want: string; timer: number | null; running: Promise<string | null> | null } | null>(null);
  const onSaveRef = useRef(onSave);
  useEffect(() => { onSaveRef.current = onSave; }, [onSave]);

  // One save at a time, always ending on the newest text.
  const push = useCallback((): Promise<string | null> => {
    const ed = edit.current;
    if (!ed) return Promise.resolve(null);
    if (ed.timer !== null) { window.clearTimeout(ed.timer); ed.timer = null; }
    if (ed.running) return ed.running;
    if (ed.want === ed.saved) return Promise.resolve(null);
    const run = async () => {
      setStatus("saving");
      while (ed.want !== ed.saved) {
        const v = ed.want;
        const e = await onSaveRef.current?.(v);
        if (e) { setErr(e); setStatus("idle"); return e; }
        ed.saved = v;
        setShown(v);
      }
      setErr(null);
      setStatus("saved");
      return null;
    };
    ed.running = run().finally(() => { ed.running = null; });
    return ed.running;
  }, []);

  useEffect(() => onLeave(push), [onLeave, push]);
  // A brand or size fix rewrites the title too: an open box with nothing
  // unsaved in it follows, so it never puts the older title back.
  useEffect(() => {
    const ed = edit.current;
    if (!ed || ed.running || ed.want !== ed.saved || ed.saved === title) return;
    ed.saved = ed.want = title;
    setText(title);
    setShown(title);
  }, [title]);
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void push(); };
    const now = () => void push();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", now);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", now);
      void push(); // the card went away some other way
    };
  }, [push]);

  const type = (raw: string) => {
    const v = raw.replace(/\n/g, " ");
    setText(v);
    setErr(null);
    setStatus("idle");
    const ed = edit.current;
    if (!ed) return;
    // An empty box is never a title: it keeps the one from before.
    ed.want = v.replace(/\s+/g, " ").trim().slice(0, 80) || ed.before;
    if (ed.timer !== null) window.clearTimeout(ed.timer);
    ed.timer = window.setTimeout(() => void push(), TITLE_SAVE_MS);
  };
  const close = async () => {
    if (await push()) return; // not saved: keep the box open with the reason
    edit.current = null;
    setEditing(false);
    setErr(null);
  };
  const undo = () => {
    if (edit.current) edit.current.want = edit.current.before;
    void close();
  };
  if (editing) {
    return (
      <div data-testid="review-title-edit" data-own-keys>
        <textarea
          autoFocus rows={3} maxLength={80} value={text} aria-label="Title"
          className="input w-full text-base font-semibold leading-snug resize-none"
          onFocus={(e) => e.currentTarget.scrollIntoView({ block: "center", behavior: "smooth" })}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void close(); } if (e.key === "Escape") { e.preventDefault(); undo(); } }}
        />
        <TitleCounter title={text} className="!text-left" />
        {err && <span className="text-xs block" style={{ color: "var(--danger)" }} role="alert">{err} Tap Done to try again, or Undo to keep the title from before.</span>}
        <div className="flex items-center gap-2 mt-1">
          <button type="button" className="btn btn-primary min-h-[44px] px-4" onClick={() => void close()}>Done</button>
          <button type="button" className="btn min-h-[44px] px-3" onClick={undo}>Undo</button>
          {!err && <span className="text-xs" style={{ color: "var(--text-secondary)" }} role="status" data-testid="title-status">
            {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Saves by itself"}
          </span>}
        </div>
      </div>
    );
  }
  return (
    <>
      <button
        type="button" data-testid="review-title" disabled={!onSave}
        onClick={() => {
          edit.current = { before: shown, saved: shown, want: shown, timer: null, running: null };
          setText(shown); setEditing(true); setErr(null); setStatus("idle");
        }}
        className="text-left font-semibold leading-snug w-full"
        aria-label={onSave ? `Title: ${shown}. Tap to change` : undefined}
      >
        {shown}
        {onSave && <Pencil className="inline w-3.5 h-3.5 ml-1.5 align-baseline" style={{ color: "var(--text-secondary)" }} />}
      </button>
      <TitleCounter title={shown} className="!text-left" />
    </>
  );
}

/** "SKU 1755 ✎" under the title: confirm at a glance, fix in place. */
function SkuLine({ sku, suggest, onSave, onLeave }: { sku: string | null | undefined; suggest?: string | null; onSave?: (sku: string, take?: boolean) => Promise<SkuSaveResult>; onLeave: OnLeave }) {
  const [shown, setShown] = useState<string | null | undefined>(sku);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The SKU is on another draft that isn't listed: offer to move it here.
  const [canTake, setCanTake] = useState(false);
  const [prevSku, setPrevSku] = useState(sku);
  if (prevSku !== sku) { setPrevSku(sku); if (!editing) setShown(sku); }
  const save = async (take?: boolean): Promise<string | null> => {
    const v = text.trim();
    if (v && !/^[A-Za-z0-9]{1,50}$/.test(v)) { setErr("Letters and numbers only."); return "Letters and numbers only."; }
    if (!onSave) return null;
    setSaving(true);
    const e = await onSave(v, take);
    setSaving(false);
    if (e) {
      if (typeof e === "string") { setErr(e); setCanTake(false); }
      else { setErr(e.error); setCanTake(e.canTake); }
      return typeof e === "string" ? e : e.error;
    }
    setShown(v || null);
    setEditing(false);
    setErr(null);
    setCanTake(false);
    return null;
  };
  // A number typed but not saved is saved when the card is left (Dec 24).
  // An emptied box isn't: it keeps the SKU it had.
  const typed = editing && !!text.trim() && text.trim() !== (shown ?? "");
  useEffect(() => onLeave(() => (typed ? save() : Promise.resolve(null))));
  if (shown === undefined && !onSave) return null;
  if (editing) {
    return (
      <div className="mt-2" data-testid="review-sku-edit" data-own-keys>
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">SKU</span>
          <input
            autoFocus inputMode="numeric" value={text} disabled={saving} aria-label="SKU"
            onChange={(e) => { setText(e.target.value); setErr(null); setCanTake(false); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } if (e.key === "Escape") { e.preventDefault(); setEditing(false); } }}
            className="input flex-1 min-w-0 text-base py-2"
          />
          <button type="button" className="btn btn-primary min-h-[44px] px-3" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
          </button>
          <button type="button" className="btn min-h-[44px] px-3" disabled={saving} onClick={() => { setEditing(false); setErr(null); setCanTake(false); }}>Cancel</button>
        </div>
        {err && <span className="text-xs mt-1 block" style={{ color: canTake ? "var(--warning-text)" : "var(--danger)" }} role="alert">{err}</span>}
        {canTake && (
          <button type="button" data-testid="review-sku-take" className="btn btn-primary w-full min-h-[44px] mt-2" disabled={saving} onClick={() => void save(true)}>
            Use {text.trim()} here (takes it off that draft)
          </button>
        )}
      </div>
    );
  }
  // No SKU, but the run says what it should be (speed review, Dec 18): one
  // tap to use it. Never filled in by itself.
  if (!shown && suggest && onSave) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2" data-own-keys>
        <button
          type="button" data-testid="review-sku-suggest" disabled={saving}
          onClick={async () => {
            setSaving(true);
            const e = await onSave(suggest);
            setSaving(false);
            if (e) { setText(suggest); setEditing(true); setErr(typeof e === "string" ? e : e.error); setCanTake(typeof e === "string" ? false : e.canTake); return; }
            setShown(suggest);
          }}
          className="inline-flex items-center gap-2 rounded-lg px-3 min-h-[44px] text-base font-semibold"
          style={{ background: "var(--warning-bg)", color: "var(--warning-text)", border: "1px solid var(--warning-border)" }}
          aria-label={`No SKU. Use ${suggest}?`}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          SKU {suggest}? Tap to use it
        </button>
        <button type="button" className="tap text-sm underline" style={{ color: "var(--text-secondary)" }} onClick={() => { setText(""); setEditing(true); setErr(null); }}>
          Type another
        </button>
      </div>
    );
  }
  return (
    <button
      type="button" data-testid="review-sku" disabled={!onSave}
      onClick={() => { setText(shown ?? ""); setEditing(true); setErr(null); }}
      className="inline-flex items-center gap-2 rounded-lg px-3 min-h-[44px] text-base font-semibold"
      style={{ background: "var(--glass)", color: shown ? undefined : "var(--warning-text)" }}
      aria-label={shown ? `SKU ${shown}. Tap to change` : "No SKU. Tap to add one"}
    >
      {shown === undefined ? <><Loader2 className="w-4 h-4 animate-spin" /> SKU</> : shown ? <>SKU {shown}</> : <><AlertTriangle className="w-4 h-4" /> No SKU</>}
      {onSave && <Pencil className="w-3.5 h-3.5" style={{ color: "var(--text-secondary)" }} />}
    </button>
  );
}
