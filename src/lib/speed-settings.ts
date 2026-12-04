// Speed plan settings (migration 054: app_settings.speed_settings jsonb).
// One JSON column so later phases add keys without another migration.
// Missing column / row / key = the defaults below. Pure: parse + merge.
import { parseCardStats, parseSkuCardMode, type CardStats, type SkuCardMode } from "@/lib/sku-markers";

export interface SpeedSettings {
  /** SKU-card split: auto (first or last, learned) is ON by default (Sel, Dec 3). */
  skuCardMode: SkuCardMode;
  /** Learned: how many batches had the card first / last. Server-maintained. */
  skuCardStats: CardStats;
  /** After a clean SKU split, start analysing right away (no Group / Analyze taps). */
  autoStart: boolean;
  /** Default Best Offer floor, % of price (Sel: 80). */
  floorPercent: number;
  /** Auto-list items that come out Ready, with a 10-minute Undo. OFF until Sel's first verified batch. */
  autoListReady: boolean;
  /** Optional default cost per item type (blank = none). Never required to list. */
  defaultCosts: Record<string, number>;
  /** One switch that stops every eBay-writing automation (offers, price drops, relists, bundles, auto-list, bulk floor). */
  automationsPaused: boolean;
}

export const SPEED_DEFAULTS: SpeedSettings = {
  skuCardMode: "auto",
  skuCardStats: { first: 0, last: 0 },
  autoStart: true,
  floorPercent: 80,
  autoListReady: false,
  defaultCosts: {},
  automationsPaused: false,
};

/** Undo window before an auto-listed item goes live. Not configurable (guardrail). */
export const AUTO_LIST_DELAY_MS = 10 * 60_000;
export const FLOOR_PERCENT_MIN = 50;
export const FLOOR_PERCENT_MAX = 95;
const MAX_COST = 10_000;

/** Item-type keys allowed in defaultCosts (lower-case words, e.g. "t-shirt", "jacket"). */
export function costKey(itemType: unknown): string | null {
  if (typeof itemType !== "string") return null;
  const k = itemType.trim().toLowerCase().replace(/\s+/g, " ");
  return /^[a-z0-9][a-z0-9 &/'-]{0,39}$/.test(k) ? k : null;
}

function parseCosts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>).slice(0, 60)) {
    const key = costKey(k);
    const n = typeof raw === "string" ? Number(raw) : raw;
    if (!key || typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_COST) continue;
    out[key] = Math.round(n * 100) / 100;
  }
  return out;
}

export function parseSpeedSettings(raw: unknown): SpeedSettings {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const pct = typeof o.floorPercent === "number" && Number.isFinite(o.floorPercent) ? Math.round(o.floorPercent) : SPEED_DEFAULTS.floorPercent;
  return {
    skuCardMode: parseSkuCardMode(o.skuCardMode),
    skuCardStats: parseCardStats(o.skuCardStats),
    autoStart: o.autoStart === false ? false : true,
    floorPercent: Math.min(FLOOR_PERCENT_MAX, Math.max(FLOOR_PERCENT_MIN, pct)),
    autoListReady: o.autoListReady === true,
    defaultCosts: parseCosts(o.defaultCosts),
    automationsPaused: o.automationsPaused === true,
  };
}

/** Validates a PATCH body (only known keys; skuCardStats is server-owned). */
export function speedPatch(body: unknown): { values: Partial<SpeedSettings> } | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Nothing to save." };
  const b = body as Record<string, unknown>;
  const values: Partial<SpeedSettings> = {};
  if ("skuCardMode" in b) {
    if (!["auto", "first", "last", "off"].includes(String(b.skuCardMode))) return { error: "SKU card: pick Automatic, First, Last or Off." };
    values.skuCardMode = b.skuCardMode as SkuCardMode;
  }
  if ("autoStart" in b) {
    if (typeof b.autoStart !== "boolean") return { error: "autoStart must be true or false." };
    values.autoStart = b.autoStart;
  }
  if ("floorPercent" in b) {
    const n = Number(b.floorPercent);
    if (!Number.isFinite(n) || n < FLOOR_PERCENT_MIN || n > FLOOR_PERCENT_MAX) return { error: `Offer floor must be ${FLOOR_PERCENT_MIN}–${FLOOR_PERCENT_MAX}% of the price.` };
    values.floorPercent = Math.round(n);
  }
  if ("autoListReady" in b) {
    if (typeof b.autoListReady !== "boolean") return { error: "autoListReady must be true or false." };
    values.autoListReady = b.autoListReady;
  }
  if ("automationsPaused" in b) {
    if (typeof b.automationsPaused !== "boolean") return { error: "automationsPaused must be true or false." };
    values.automationsPaused = b.automationsPaused;
  }
  if ("defaultCosts" in b) {
    if (!b.defaultCosts || typeof b.defaultCosts !== "object" || Array.isArray(b.defaultCosts)) return { error: "Default costs must be a list of item type → cost." };
    values.defaultCosts = parseCosts(b.defaultCosts);
  }
  if (!Object.keys(values).length) return { error: "Nothing to save." };
  return { values };
}

/** Default cost for an item type (exact type, else its last word: "graphic t-shirt" -> "t-shirt"). null = none set. */
export function defaultCostFor(s: Pick<SpeedSettings, "defaultCosts">, itemType: unknown): number | null {
  const k = costKey(itemType);
  if (!k) return null;
  if (s.defaultCosts[k] !== undefined) return s.defaultCosts[k];
  const last = k.split(" ").pop()!;
  return s.defaultCosts[last] ?? null;
}
