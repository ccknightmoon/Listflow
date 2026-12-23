// Aging stock (Phase 2). Pure helpers: age buckets for the Aging board and
// the price-drop ladder planner. No eBay, no DB.
//
// Ladder safety (tested):
//  * Off unless the seller switched it on (settings.enabled).
//  * Each step applies once per listing: 30 d -10%, then at 45 d -15%, ...
//    The % is taken off the price the listing had BEFORE the first drop
//    (base price), so steps don't compound.
//  * Never raises a price. Never below cost, eBay's $0.99, or the Best
//    Offer floor -- and stays ABOVE the floor (eBay rejects a price at or
//    under the auto-decline floor). Clamped up to the minimum; skipped if
//    that isn't lower than today's price.
//  * Items with neither a floor nor a cost use the seller's default floor
//    (% of the base price, Settings; recommended 70% under $50, 75% over),
//    or are skipped when that's off.
//  * One step per item per run, at least STEP_GAP_DAYS apart, so an old item
//    walks down the ladder instead of jumping to the deepest step (Dec 9).
//    Oldest items first.
//  * A "pending" log row (written before eBay is called) counts as applied,
//    unless the listing is still at that row's old price (the call never
//    reached eBay) -- so a run cut off mid-way never cuts an item twice.
import { MIN_PRICE } from "@/lib/price-floor";

export interface LadderStep { days: number; percent: number }
export const DEFAULT_STEPS: LadderStep[] = [{ days: 30, percent: 10 }, { days: 45, percent: 15 }, { days: 60, percent: 20 }, { days: 90, percent: 25 }, { days: 120, percent: 30 }];
export const MAX_DROPS_PER_RUN = 25;
/** Days between two drops on the same item. */
export const STEP_GAP_DAYS = 14;
/** In "mixed" mode, steps from this age go out as an eBay sale. */
export const SALE_FROM_DAYS = 90;
/**
 * Days between steps that go out as an eBay sale: the 14-day sale plus 30
 * days back at full price, so the crossed-out "was" price is one buyers
 * really saw (eBay's pricing terms; Florida's deceptive-pricing law).
 * Back-to-back sales every 14 days would make the "was" price fake.
 */
export const SALE_GAP_DAYS = 14 + 30;

/** True when this ladder step would run as an eBay sale (not a quiet price cut). */
export function isSaleStep(mode: AgingSettings["mode"], stepDays: number): boolean {
  return mode === "sale" || (mode === "mixed" && stepDays >= SALE_FROM_DAYS);
}

/** Default floor for items with no floor and no cost: % of the base price. null = off. */
export function defaultFloorFor(basePrice: number, pct: DefaultFloorPct | null): number | null {
  if (!pct) return null;
  const p = basePrice < 50 ? pct.under50 : pct.over50;
  return Math.round(basePrice * p) / 100;
}
export interface DefaultFloorPct { under50: number; over50: number }
export const RECOMMENDED_DEFAULT_FLOOR: DefaultFloorPct = { under50: 70, over50: 75 };

export interface AgingSettings {
  enabled: boolean;
  /** mixed = quiet drops under SALE_FROM_DAYS, an eBay sale from then (review item 24). */
  mode: "price" | "sale" | "mixed";
  steps: LadderStep[];
  /** Floor for items with no floor/cost (null = skip them). */
  defaultFloor?: DefaultFloorPct | null;
  /** Biggest cut in one step, in dollars (null = no cap). Review round 3. */
  maxStepDollars?: number | null;
  /** Items with WATCHERS_FIRST+ watchers get an offer to watchers before a price cut (when offers are on). */
  watchersFirst?: boolean;
}

/** Watchers needed before "offer first, cut later" applies. */
export const WATCHERS_FIRST = 3;
/** Recommended cap per step: a $1,499.99 item lost $250 in one step on Dec 9. */
export const RECOMMENDED_MAX_STEP_DOLLARS = 50;
export const AGING_DEFAULTS: AgingSettings = { enabled: false, mode: "price", steps: DEFAULT_STEPS, defaultFloor: RECOMMENDED_DEFAULT_FLOOR };

/** Valid ladder: 1..5 steps, days 7..365 ascending, percent 5..50 ascending. */
export function parseSteps(v: unknown): LadderStep[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > 5) return null;
  const out: LadderStep[] = [];
  for (const s of v) {
    const d = Number((s as LadderStep)?.days), p = Number((s as LadderStep)?.percent);
    if (!Number.isInteger(d) || !Number.isInteger(p) || d < 7 || d > 365 || p < 5 || p > 50) return null;
    const prev = out[out.length - 1];
    if (prev && (d <= prev.days || p <= prev.percent)) return null;
    out.push({ days: d, percent: p });
  }
  return out;
}

/** Stored {under50, over50} (50-95 each) or false = off; missing = recommended. */
export function parseDefaultFloor(v: unknown): DefaultFloorPct | null {
  if (v === false) return null;
  const o = (v && typeof v === "object" ? v : null) as Record<string, unknown> | null;
  if (o && (o.enabled === false)) return null;
  const ok = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 50 && x <= 95;
  if (o && ok(o.under50) && ok(o.over50)) return { under50: o.under50 as number, over50: o.over50 as number };
  return { ...RECOMMENDED_DEFAULT_FLOOR };
}

export function agingSettingsFromRow(r: Record<string, unknown> | null | undefined): AgingSettings {
  if (!r) return { ...AGING_DEFAULTS };
  return {
    enabled: r.price_drops_enabled === true,
    mode: r.price_drop_mode === "sale" ? "sale" : r.price_drop_mode === "mixed" ? "mixed" : "price",
    steps: parseSteps(r.price_drop_steps) ?? DEFAULT_STEPS,
    defaultFloor: parseDefaultFloor(r.automation_default_floor),
    maxStepDollars: r.price_drop_max_step === null ? null : typeof r.price_drop_max_step === "number" && r.price_drop_max_step > 0 ? r.price_drop_max_step : RECOMMENDED_MAX_STEP_DOLLARS,
  };
}

export interface AgingItem {
  listingId: string;
  title: string;
  price: number | null;
  listedAt: string | null;
  draftId: string | null;
  floor: number | null;
  cost: number | null;
  watchCount?: number | null;
  /** An offer to watchers went out in the last 14 days. */
  offeredRecently?: boolean;
}

export interface PastDrop {
  stepDays: number;
  basePrice: number;
  /** "pending" = written before eBay was called; absent = done. */
  status?: "done" | "pending";
  fromPrice?: number | null;
  toPrice?: number | null;
  at?: string | null;
  /** This step ran as an eBay sale (markdown), not a quiet price cut. */
  sale?: boolean;
}

export type DropSkip = "too_new" | "step_done" | "too_soon" | "no_price" | "no_floor_or_cost" | "at_floor" | "in_season" | "off_season" | "has_watchers";

/**
 * Seasonal (review item 29): coats and jackets sell best in late fall and
 * winter, so they're held at full price October to December and drop
 * again from January.
 */
const OUTERWEAR = /\b(jacket|coat|parka|puffer|anorak|peacoat|overcoat|windbreaker|bomber|trench)s?\b/i;
export function inSeasonHold(title: string, now: number): boolean {
  const m = new Date(now).getUTCMonth(); // 0 = Jan
  return m >= 9 && OUTERWEAR.test(title);
}

/**
 * Seasonal push (review round 3, upgrade 3). Two holds, US seasons:
 *  * in season = buyers are shopping it now: keep full price (cold-weather
 *    wear Oct-Dec, summer wear May-Jul);
 *  * off season = a cut won't sell it now, it just gives money away: wait
 *    (cold-weather wear May-Aug, summer wear Nov-Feb).
 * Everything else follows the ladder as before.
 */
const WARM_WEAR = /\b(jacket|coat|parka|puffer|anorak|peacoat|overcoat|windbreaker|bomber|trench|sweater|sweatshirt|hoodie|flannel|fleece|cardigan|thermal|beanie|scarf|gloves|turtleneck|pullover)s?\b/i;
const SUMMER_WEAR = /\b(shorts|swim\w*|bikini|tank top|sundress|sandals?|hawaiian|aloha|board ?shorts)\b/i;
export function seasonHold(title: string, now: number): "in_season" | "off_season" | null {
  const m = new Date(now).getUTCMonth(); // 0 = Jan
  if (WARM_WEAR.test(title)) return m >= 9 ? "in_season" : m >= 4 && m <= 7 ? "off_season" : null;
  if (SUMMER_WEAR.test(title)) return m >= 4 && m <= 6 ? "in_season" : m >= 10 || m <= 1 ? "off_season" : null;
  return null;
}

/** History that really happened: drops a pending row never got to eBay are left out. */
export function appliedHistory(history: PastDrop[], currentPrice: number | null): PastDrop[] {
  return history.filter((h) => {
    if (h.status !== "pending") return true;
    if (currentPrice == null || h.fromPrice == null) return true;
    // Still at the old price (and not at the new one): the call never reached eBay.
    return !(toC(currentPrice) === toC(h.fromPrice) && toC(currentPrice) !== toC(h.toPrice ?? -1));
  });
}

export interface PlannedDrop {
  listingId: string;
  draftId: string | null;
  title: string;
  stepDays: number;
  percent: number;
  basePrice: number;
  from: number;
  to: number;
  limitedBy: "floor" | "cost" | "minimum" | null;
  /** Lowest price this item may go to (floor/cost/$0.99 and the $ cap per step). */
  lowest?: number;
  /** Set when the item had no floor/cost and the seller's default floor was used. */
  defaultFloor?: number | null;
}

const toC = (n: number) => Math.round(n * 100);
const fromC = (c: number) => c / 100;

export function ageDays(listedAt: string | null, now: number): number | null {
  if (!listedAt) return null;
  const t = Date.parse(listedAt);
  return Number.isFinite(t) ? Math.floor((now - t) / 86_400_000) : null;
}

/** Lowest price allowed for a price DROP (cents). Floor must stay strictly below the price. */
export function dropMinCents(floor: number | null, cost: number | null): { min: number; by: "floor" | "cost" | "minimum" } {
  let min = toC(MIN_PRICE);
  let by: "floor" | "cost" | "minimum" = "minimum";
  if (typeof floor === "number" && Number.isFinite(floor) && floor > 0 && toC(floor) + 1 > min) { min = toC(floor) + 1; by = "floor"; }
  if (typeof cost === "number" && Number.isFinite(cost) && cost > 0 && toC(cost) > min) { min = toC(cost); by = "cost"; }
  return { min, by };
}

export function planPriceDrops(
  settings: AgingSettings,
  items: AgingItem[],
  past: Map<string, PastDrop[]>,
  now: number,
): { drops: PlannedDrop[]; skipped: Array<{ listingId: string; title: string; reason: DropSkip }> } {
  const drops: PlannedDrop[] = [];
  const skipped: Array<{ listingId: string; title: string; reason: DropSkip }> = [];
  if (!settings.enabled) return { drops, skipped };
  const steps = [...settings.steps].sort((a, b) => a.days - b.days);
  // Oldest first, so the daily cap goes to the stalest stock; among items of
  // the same age, ones people are watching first (interest but no sale =
  // a price problem, review item 30).
  const ordered = [...items].sort((a, b) =>
    ((ageDays(b.listedAt, now) ?? -1) - (ageDays(a.listedAt, now) ?? -1)) || ((b.watchCount ?? 0) - (a.watchCount ?? 0)));
  for (const it of ordered) {
    const skip = (reason: DropSkip) => skipped.push({ listingId: it.listingId, title: it.title, reason });
    const age = ageDays(it.listedAt, now);
    const reached = age == null ? [] : steps.filter((s) => age >= s.days);
    if (!reached.length) { skip("too_new"); continue; }
    const history = appliedHistory(past.get(it.listingId) ?? [], it.price);
    const lastDays = history.reduce((m, h) => Math.max(m, h.stepDays), 0);
    const step = reached.find((s) => s.days > lastDays);
    if (!step) { skip("step_done"); continue; }
    const lastAt = history.reduce((m, h) => Math.max(m, h.at ? Date.parse(h.at) || 0 : 0), 0);
    // After an eBay sale, the next sale waits until the item has been back
    // at full price for 30 days, so the next "was" price is a real one.
    const lastWasSale = history.length > 0 && !!history[history.length - 1].sale;
    const gapDays = lastWasSale && isSaleStep(settings.mode, step.days) ? SALE_GAP_DAYS : STEP_GAP_DAYS;
    if (lastAt && now - lastAt < gapDays * 86_400_000) { skip("too_soon"); continue; }
    if (it.price == null || !Number.isFinite(it.price) || it.price <= MIN_PRICE) { skip("no_price"); continue; }
    const season = seasonHold(it.title, now);
    if (season) { skip(season); continue; }
    // Interest but no sale: an offer to the watchers first (when offers are
    // on); the cut waits until one has gone out.
    if (settings.watchersFirst && (it.watchCount ?? 0) >= WATCHERS_FIRST && !it.offeredRecently) { skip("has_watchers"); continue; }
    const base = history.length ? history[0].basePrice : it.price;
    const hasFloor = typeof it.floor === "number" && it.floor > 0;
    const hasCost = typeof it.cost === "number" && it.cost > 0;
    const floor = hasFloor ? it.floor : hasCost ? null : defaultFloorFor(base, settings.defaultFloor ?? null);
    if (!hasFloor && !hasCost && floor == null) { skip("no_floor_or_cost"); continue; }
    const fromC0 = toC(it.price);
    let toCents = Math.floor((toC(base) * (100 - step.percent)) / 100);
    const { min, by } = dropMinCents(floor, it.cost);
    let limitedBy: PlannedDrop["limitedBy"] = null;
    if (toCents < min) { toCents = min; limitedBy = by; }
    const cap = settings.maxStepDollars;
    if (typeof cap === "number" && cap > 0 && fromC0 - toCents > toC(cap)) toCents = fromC0 - toC(cap);
    if (toCents >= fromC0) { skip("at_floor"); continue; }
    const lowest = typeof cap === "number" && cap > 0 ? Math.max(min, fromC0 - toC(cap)) : min;
    drops.push({ listingId: it.listingId, draftId: it.draftId, title: it.title, stepDays: step.days, percent: step.percent, basePrice: fromC(toC(base)), from: it.price, to: fromC(toCents), lowest: fromC(lowest), limitedBy, defaultFloor: !hasFloor && !hasCost ? floor : null });
    if (drops.length >= MAX_DROPS_PER_RUN) break;
  }
  return { drops, skipped };
}

export const DROP_SKIP_LABELS: Record<DropSkip, string> = {
  too_new: "Not old enough for the first step",
  step_done: "This step was already applied",
  too_soon: "Dropped recently (2 weeks between cuts; 30 days at full price between eBay sales)",
  no_price: "No price",
  no_floor_or_cost: "Needs a lowest offer or cost first",
  at_floor: "Already at its lowest offer/cost",
  in_season: "In season now (buyers are shopping it): full price for now",
  off_season: "Out of season: a cut won't sell it now, so it waits for its season",
  has_watchers: "People are watching: an offer to them goes first",
};

// ---------------------------------------------------------------- board

export const AGE_BUCKETS = [
  { id: "0-30", label: "0–30 days", min: 0, max: 30 },
  { id: "31-60", label: "31–60 days", min: 31, max: 60 },
  { id: "61-90", label: "61–90 days", min: 61, max: 90 },
  { id: "90+", label: "90+ days", min: 91, max: Infinity },
] as const;

export interface AgeBucket {
  id: string;
  label: string;
  count: number;
  listValue: number; // sum of prices
  costTiedUp: number; // sum of known costs
  missingCost: number;
  items: AgingItem[];
}

export function bucketByAge(items: AgingItem[], now: number): AgeBucket[] {
  const out: AgeBucket[] = AGE_BUCKETS.map((b) => ({ id: b.id, label: b.label, count: 0, listValue: 0, costTiedUp: 0, missingCost: 0, items: [] }));
  for (const it of items) {
    const a = ageDays(it.listedAt, now);
    if (a == null) continue;
    const i = AGE_BUCKETS.findIndex((b) => a >= b.min && a <= b.max);
    const b = out[i < 0 ? 0 : i];
    b.count++;
    b.listValue += it.price ?? 0;
    if (typeof it.cost === "number") b.costTiedUp += it.cost; else b.missingCost++;
    b.items.push(it);
  }
  for (const b of out) {
    b.listValue = Math.round(b.listValue * 100) / 100;
    b.costTiedUp = Math.round(b.costTiedUp * 100) / 100;
    b.items.sort((x, y) => (ageDays(y.listedAt, now) ?? 0) - (ageDays(x.listedAt, now) ?? 0));
  }
  return out;
}

/** Views vs sales hint: "many views, no sale = price"; "few views = title/photos". */
export function stuckHint(views: number | null | undefined, impressions: number | null | undefined, ageD: number | null): "price" | "title" | null {
  if (ageD == null || ageD < 14) return null;
  if (typeof views === "number" && views >= 25) return "price";
  if (typeof impressions === "number" && impressions < 100) return "title";
  if (typeof views === "number" && views < 5) return "title";
  return null;
}
