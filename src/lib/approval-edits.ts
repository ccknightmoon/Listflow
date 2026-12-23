// Changing amounts on an ask-first request before approving it (Dec 11,
// 2026, Sel: "Build all of it", advisor plan). Pure: used by the Approvals
// card (live totals) and by the server (what is really sent). Guard rails
// are the same everywhere: never below the floor/cost minimum the plan
// worked out, never more than the $ cap per step, never a raise, offers
// whole % from eBay's 5% minimum.
import { EBAY_MIN_OFFER_PERCENT, offerPriceFor, safeDiscount } from "@/lib/auto-offers";
import type { LadderStep } from "@/lib/aging";

export type DropChoice = "lighter" | "planned" | "deeper";
export const DROP_CHOICES: Array<{ id: DropChoice; label: string }> = [
  { id: "lighter", label: "Lighter" },
  { id: "planned", label: "Planned" },
  { id: "deeper", label: "Deeper" },
];
export const OFFER_CHOICES = [5, 10, 15, 20] as const;
/** A hand-typed drop this much below today's price asks "Are you sure?" once. */
export const BIG_DROP_SHARE = 0.3;

const toC = (n: number) => Math.round(n * 100);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** % off the original price for a choice. Lighter = half the step (min 1), Deeper = step + 5 (max 60). */
export function choicePercent(stepPercent: number, choice: DropChoice): number {
  if (choice === "lighter") return Math.max(1, Math.round(stepPercent / 2));
  if (choice === "deeper") return Math.min(60, stepPercent + 5);
  return stepPercent;
}

export interface DropAction { from: number; to: number; percent: number; basePrice: number | null; lowest: number | null }

export function readDropAction(a: Record<string, unknown> | null | undefined): DropAction | null {
  const from = num(a?.from), to = num(a?.to), percent = num(a?.percent);
  if (from == null || to == null || percent == null) return null;
  return { from, to, percent, basePrice: num(a?.basePrice), lowest: num(a?.lowest) };
}

/** Can this item take Lighter/Deeper/typed prices? (Older requests lack the limits.) */
export const dropEditable = (d: DropAction | null): d is DropAction & { basePrice: number; lowest: number } => !!d && d.basePrice != null && d.lowest != null;

/**
 * New price for a choice, or null when the choice would not lower the price
 * at all (e.g. Lighter on an item already below that). Planned = the plan.
 */
export function dropTarget(d: DropAction, choice: DropChoice): number | null {
  if (choice === "planned" || !dropEditable(d)) return d.to;
  let c = Math.floor((toC(d.basePrice) * (100 - choicePercent(d.percent, choice))) / 100);
  if (c < toC(d.lowest)) c = toC(d.lowest);
  return c >= toC(d.from) ? null : c / 100;
}

/** Checks a typed price. Returns the cleaned price or the reason it can't be used. */
export function checkTypedPrice(d: DropAction, price: unknown): { price: number } | { error: string } {
  const p = num(price);
  if (p == null || p <= 0) return { error: "Type a price." };
  const c = toC(p);
  if (!dropEditable(d)) return c === toC(d.to) ? { price: d.to } : { error: "This one can only go at the planned price." };
  if (c >= toC(d.from)) return { error: `Must be lower than today's $${d.from.toFixed(2)}.` };
  if (c < toC(d.lowest)) return { error: `Lowest allowed: $${d.lowest.toFixed(2)}.` };
  return { price: c / 100 };
}

export const bigDrop = (from: number, to: number) => from > 0 && (from - to) / from > BIG_DROP_SHARE;

export interface OfferAction { price: number; offerPrice: number; discountPercent: number; minAllowed: number | null }

export function readOfferAction(a: Record<string, unknown> | null | undefined): OfferAction | null {
  const price = num(a?.price), offerPrice = num(a?.offerPrice), d = num(a?.discountPercent);
  if (price == null || offerPrice == null || d == null) return null;
  return { price, offerPrice, discountPercent: d, minAllowed: num(a?.minAllowed) };
}

/** Offer at a chosen % (stopped at the floor/cost), or null when even 5% would go below it. */
export function offerAt(o: OfferAction, percent: number): { discountPercent: number; offerPrice: number } | null {
  if (o.minAllowed == null) return toC(percent) === toC(o.discountPercent) ? { discountPercent: o.discountPercent, offerPrice: o.offerPrice } : null;
  const d = safeDiscount(o.price, percent, o.minAllowed);
  return d == null ? null : { discountPercent: d, offerPrice: offerPriceFor(o.price, d) };
}

export const validOfferPercent = (p: unknown): p is number => typeof p === "number" && Number.isInteger(p) && p >= EBAY_MIN_OFFER_PERCENT && p <= 30;

/** What the seller asked for on the card. */
export interface ApproveEdits {
  choice?: DropChoice;
  /** itemId -> typed price (price drops). Wins over `choice`. */
  prices?: Record<string, number>;
  /** One % for every offer on the card. */
  offerPercent?: number;
}

export function parseApproveEdits(v: unknown): ApproveEdits | { error: string } {
  if (v == null) return {};
  if (typeof v !== "object") return { error: "Bad changes." };
  const o = v as Record<string, unknown>;
  const out: ApproveEdits = {};
  if (o.choice !== undefined && o.choice !== null) {
    if (o.choice !== "lighter" && o.choice !== "planned" && o.choice !== "deeper") return { error: "Bad choice." };
    out.choice = o.choice;
  }
  if (o.prices !== undefined && o.prices !== null) {
    if (typeof o.prices !== "object" || Array.isArray(o.prices)) return { error: "Bad prices." };
    const prices: Record<string, number> = {};
    for (const [k, p] of Object.entries(o.prices as Record<string, unknown>)) {
      if (!/^[0-9a-f-]{36}$/i.test(k)) return { error: "Bad item." };
      const n = num(p);
      if (n == null || n <= 0 || n > 1_000_000) return { error: "Bad price." };
      prices[k] = Math.round(n * 100) / 100;
    }
    if (Object.keys(prices).length > 500) return { error: "Too many prices." };
    out.prices = prices;
  }
  if (o.offerPercent !== undefined && o.offerPercent !== null) {
    if (!validOfferPercent(o.offerPercent)) return { error: "Offers must be 5% to 30%, whole numbers." };
    out.offerPercent = o.offerPercent;
  }
  return out;
}

/**
 * The action to actually send for one approved item. `send` = the price
 * (drops) or the % (offers) to use; `skip` = this choice doesn't change the
 * item (left out, nothing sent); `error` = a typed price that breaks a rule.
 */
export function applyEdits(kind: string, itemId: string, action: Record<string, unknown>, edits: ApproveEdits):
  | { action: Record<string, unknown> }
  | { skip: string }
  | { error: string } {
  if (kind === "price_drops") {
    const d = readDropAction(action);
    if (!d) return { action };
    const typed = edits.prices?.[itemId];
    if (typed != null) {
      const r = checkTypedPrice(d, typed);
      if ("error" in r) return { error: r.error };
      return { action: { ...action, sendTo: r.price, edited: "price" } };
    }
    if (!edits.choice || edits.choice === "planned") return { action };
    const t = dropTarget(d, edits.choice);
    if (t == null) return { skip: "Lighter wouldn't lower this one, so it was left as it is." };
    return { action: { ...action, sendTo: t, edited: edits.choice } };
  }
  if (kind === "watcher_offers" && edits.offerPercent != null) {
    const o = readOfferAction(action);
    if (!o) return { action };
    if (toC(edits.offerPercent) === toC(o.discountPercent)) return { action };
    const r = offerAt(o, edits.offerPercent);
    if (!r) return { skip: "That offer would go below your lowest offer or cost, so it wasn't sent." };
    return { action: { ...action, sendPercent: r.discountPercent, sendOfferPrice: r.offerPrice, edited: "percent" } };
  }
  return { action };
}

/** Live totals for the card while the seller changes amounts. */
export function dropTotals(items: Array<{ id: string; action: Record<string, unknown> }>, edits: ApproveEdits): { count: number; from: number; to: number; giveUp: number; unchanged: number } {
  let count = 0, from = 0, to = 0, unchanged = 0;
  for (const it of items) {
    const r = applyEdits("price_drops", it.id, it.action, edits);
    const d = readDropAction(it.action);
    if (!d) continue;
    if ("skip" in r) { unchanged++; continue; }
    const t = "action" in r ? num(r.action.sendTo) ?? d.to : d.to;
    count++; from += d.from; to += t;
  }
  return { count, from: toC(from) / 100, to: toC(to) / 100, giveUp: toC(from - to) / 100, unchanged };
}

export function offerTotals(items: Array<{ id: string; action: Record<string, unknown> }>, percent: number | null): { count: number; sales: number; giveUp: number; atFloor: number } {
  let count = 0, sales = 0, give = 0, atFloor = 0;
  for (const it of items) {
    const o = readOfferAction(it.action);
    if (!o) continue;
    const r = percent == null ? { offerPrice: o.offerPrice } : offerAt(o, percent);
    if (!r) { atFloor++; continue; }
    count++; sales += r.offerPrice; give += o.price - r.offerPrice;
  }
  return { count, sales: toC(sales) / 100, giveUp: toC(give) / 100, atFloor };
}

// ------------------------------------------------------------ Settings ladder
export type LadderPreset = "gentle" | "recommended" | "faster";
export const LADDER_PRESETS: Record<LadderPreset, { label: string; steps: LadderStep[] }> = {
  gentle: { label: "Gentle", steps: [{ days: 30, percent: 5 }, { days: 45, percent: 10 }, { days: 60, percent: 15 }] },
  recommended: { label: "Recommended", steps: [{ days: 30, percent: 10 }, { days: 45, percent: 15 }, { days: 60, percent: 20 }] },
  faster: { label: "Faster", steps: [{ days: 30, percent: 15 }, { days: 45, percent: 20 }, { days: 60, percent: 30 }] },
};

export function ladderPreset(steps: LadderStep[] | null | undefined): LadderPreset | "custom" {
  for (const [k, v] of Object.entries(LADDER_PRESETS) as Array<[LadderPreset, { steps: LadderStep[] }]>) {
    if (steps && steps.length === v.steps.length && steps.every((s, i) => s.days === v.steps[i].days && s.percent === v.steps[i].percent)) return k;
  }
  return "custom";
}

/** "A $30 item: $27.00 at 30 days, $25.50 at 45, $24.00 at 60." */
export function ladderExample(steps: LadderStep[], price = 30): string {
  const parts = steps.map((s, i) => `$${(Math.floor(price * (100 - s.percent)) / 100).toFixed(2)} at ${s.days}${i === 0 ? " days" : ""}`);
  return `A $${price} item: ${parts.join(", ")}.`;
}

/** After approving a different amount: which setting to offer "from now on". */
export function fromNowOnOffer(kind: string, edits: ApproveEdits, current: { ladder?: LadderStep[] | null; offerPercent?: number | null }): { label: string; patch: Record<string, unknown> } | null {
  if (kind === "watcher_offers" && edits.offerPercent != null && edits.offerPercent !== current.offerPercent) {
    return { label: `Use ${edits.offerPercent}% for offers from now on?`, patch: { autoOffers: { percent: edits.offerPercent } } };
  }
  if (kind === "price_drops" && edits.choice && edits.choice !== "planned") {
    const now = ladderPreset(current.ladder);
    const next: LadderPreset | null = edits.choice === "deeper" ? (now === "gentle" ? "recommended" : now === "recommended" ? "faster" : null) : (now === "faster" ? "recommended" : now === "recommended" ? "gentle" : null);
    if (!next) return null;
    return { label: `Switch price drops to ${LADDER_PRESETS[next].label} (${LADDER_PRESETS[next].steps.map((s) => s.percent).join("/")}% off) from now on?`, patch: { aging: { steps: LADDER_PRESETS[next].steps } } };
  }
  return null;
}
