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
//  * Items with neither a floor nor a cost are skipped.
import { MIN_PRICE } from "@/lib/price-floor";

export interface LadderStep { days: number; percent: number }
export const DEFAULT_STEPS: LadderStep[] = [{ days: 30, percent: 10 }, { days: 45, percent: 15 }, { days: 60, percent: 20 }];
export const MAX_DROPS_PER_RUN = 25;

export interface AgingSettings {
  enabled: boolean;
  mode: "price" | "sale";
  steps: LadderStep[];
}
export const AGING_DEFAULTS: AgingSettings = { enabled: false, mode: "price", steps: DEFAULT_STEPS };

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

export function agingSettingsFromRow(r: Record<string, unknown> | null | undefined): AgingSettings {
  if (!r) return { ...AGING_DEFAULTS };
  return {
    enabled: r.price_drops_enabled === true,
    mode: r.price_drop_mode === "sale" ? "sale" : "price",
    steps: parseSteps(r.price_drop_steps) ?? DEFAULT_STEPS,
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
}

export interface PastDrop { stepDays: number; basePrice: number }

export type DropSkip = "too_new" | "step_done" | "no_price" | "no_floor_or_cost" | "at_floor";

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
  for (const it of items) {
    const skip = (reason: DropSkip) => skipped.push({ listingId: it.listingId, title: it.title, reason });
    const age = ageDays(it.listedAt, now);
    const step = age == null ? undefined : [...steps].reverse().find((s) => age >= s.days);
    if (!step) { skip("too_new"); continue; }
    const history = past.get(it.listingId) ?? [];
    if (history.some((h) => h.stepDays >= step.days)) { skip("step_done"); continue; }
    if (it.price == null || !Number.isFinite(it.price) || it.price <= MIN_PRICE) { skip("no_price"); continue; }
    const hasFloor = typeof it.floor === "number" && it.floor > 0;
    const hasCost = typeof it.cost === "number" && it.cost > 0;
    if (!hasFloor && !hasCost) { skip("no_floor_or_cost"); continue; }
    const base = history.length ? history[0].basePrice : it.price;
    const fromC0 = toC(it.price);
    let toCents = Math.floor((toC(base) * (100 - step.percent)) / 100);
    const { min, by } = dropMinCents(it.floor, it.cost);
    let limitedBy: PlannedDrop["limitedBy"] = null;
    if (toCents < min) { toCents = min; limitedBy = by; }
    if (toCents >= fromC0) { skip("at_floor"); continue; }
    drops.push({ listingId: it.listingId, draftId: it.draftId, title: it.title, stepDays: step.days, percent: step.percent, basePrice: fromC(toC(base)), from: it.price, to: fromC(toCents), limitedBy });
    if (drops.length >= MAX_DROPS_PER_RUN) break;
  }
  return { drops, skipped };
}

export const DROP_SKIP_LABELS: Record<DropSkip, string> = {
  too_new: "Not old enough for the first step",
  step_done: "This step was already applied",
  no_price: "No price",
  no_floor_or_cost: "Needs a floor or cost first",
  at_floor: "Already at its floor/cost",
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
