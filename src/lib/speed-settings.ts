// Speed plan settings (migration 054: app_settings.speed_settings jsonb).
import { parseNotificationsPatch, resolveNotifications, storeNotifications, type StoredNotifications } from "@/lib/notifications";
// One JSON column so later phases add keys without another migration.
// Missing column / row / key = the defaults below. Pure: parse + merge.
import { parseLotUnder, LOT_UNDER_DEFAULT } from "@/lib/lots";
import { isStorePlan, type StorePlan } from "@/lib/listing-fees";
import { parseCardStats, parseSkuCardMode, type CardStats, type SkuCardMode } from "@/lib/sku-markers";
import { parseGroupLearn, type GroupLearn } from "@/lib/split-check";

export interface SpeedSettings {
  /** SKU-card split: auto (first or last, learned) is ON by default (Sel, Dec 3). */
  skuCardMode: SkuCardMode;
  /** Learned: how many batches had the card first / last. Server-maintained. */
  skuCardStats: CardStats;
  /** Learned from "It's fine" / fixes on flagged grouping spots. Server-maintained; missing = none yet. */
  groupLearn?: GroupLearn;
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
  /** Vacation mode: the day the seller is back (YYYY-MM-DD, their time zone). While set, automations are paused; the hourly cron switches them back on that day. */
  vacationUntil: string | null;
  /** Plan item 28: leave positive feedback for buyers by itself (hourly sync). OFF by default. */
  autoBuyerFeedback: boolean;
  /** The comment used for that feedback (max 500, eBay's limit). */
  buyerFeedbackText: string;
  /** Speed plan P3-2: per item type (tee, polo, jacket…), what is always the same. */
  templates: Record<string, ItemTemplate>;
  /** Item costs (Dec 10, Sel chose Off for his store): off = cost boxes hidden, profit "after eBay fees"; per_haul = one total per sourcing trip (Business → Hauls); per_item = a cost box on every item (default). */
  costTracking: CostTracking;
  /** "List it or lot it": items priced under this $ get a "Lot it?" tag (0 = off). Default $10. */
  lotUnder: number;
  /** eBay Store plan for the listing-fee guard; null = read it from eBay. */
  storePlan: StorePlan | null;
  /** Round 5: price drops of this many dollars or less (never below the floor, never on $150+ items) go through without asking. 0 = ask for every drop (default). */
  smallDropAuto: number;
  /** Round 5: listing goal per week for the Home pace card (0 = off). */
  listGoal: number;
  /** Notifications (roundup setup): only what differs from the chosen style; see notifications.ts. */
  notifications: StoredNotifications;
}

export type CostTracking = "off" | "per_haul" | "per_item";
export const COST_TRACKING_LABELS: Record<CostTracking, string> = { off: "Off", per_haul: "Per haul", per_item: "Per item" };

export interface ItemTemplate {
  /** Floor % for this type (else the general one). */
  floorPercent?: number;
  storeCategoryId?: string;
  storeCategoryName?: string;
  /** Item specifics that are always the same for this type, e.g. Department: Men. Only fill empty ones. */
  specifics?: Record<string, string>;
}

export const SMALL_DROP_MAX = 10;
export const LIST_GOAL_DEFAULT = 20;
export const LIST_GOAL_MAX = 500;

export const SPEED_DEFAULTS: SpeedSettings = {
  skuCardMode: "auto",
  skuCardStats: { first: 0, last: 0 },
  autoStart: true,
  floorPercent: 80,
  autoListReady: false,
  defaultCosts: {},
  automationsPaused: false,
  vacationUntil: null,
  autoBuyerFeedback: false,
  buyerFeedbackText: "Great buyer, quick payment. Thank you!",
  templates: {},
  costTracking: "per_item",
  lotUnder: LOT_UNDER_DEFAULT,
  storePlan: null,
  smallDropAuto: 0,
  listGoal: LIST_GOAL_DEFAULT,
  notifications: { preset: "recommended" },
};


function parseSmallDrop(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return 0;
  return Math.min(SMALL_DROP_MAX, Math.round(n * 100) / 100);
}

function parseListGoal(v: unknown): number {
  if (v === undefined) return LIST_GOAL_DEFAULT;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return 0;
  return Math.min(LIST_GOAL_MAX, Math.round(n));
}

/** Longest vacation Listflow will hold automations for. */
export const VACATION_MAX_DAYS = 60;

export function isVacationDate(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
}

/** The seller's return day has come (localDate = today in their time zone, YYYY-MM-DD). */
export function vacationOver(s: Pick<SpeedSettings, "vacationUntil">, localDate: string): boolean {
  return !!s.vacationUntil && localDate >= s.vacationUntil;
}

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
    ...(o.groupLearn ? { groupLearn: parseGroupLearn(o.groupLearn) } : {}),
    autoStart: o.autoStart === false ? false : true,
    floorPercent: Math.min(FLOOR_PERCENT_MAX, Math.max(FLOOR_PERCENT_MIN, pct)),
    autoListReady: o.autoListReady === true,
    defaultCosts: parseCosts(o.defaultCosts),
    automationsPaused: o.automationsPaused === true,
    vacationUntil: isVacationDate(o.vacationUntil) ? o.vacationUntil : null,
    autoBuyerFeedback: o.autoBuyerFeedback === true,
    buyerFeedbackText: typeof o.buyerFeedbackText === "string" && o.buyerFeedbackText.trim() && o.buyerFeedbackText.length <= 500 ? o.buyerFeedbackText.trim() : SPEED_DEFAULTS.buyerFeedbackText,
    templates: parseTemplates(o.templates),
    costTracking: o.costTracking === "off" || o.costTracking === "per_haul" ? o.costTracking : "per_item",
    lotUnder: o.lotUnder === undefined ? LOT_UNDER_DEFAULT : parseLotUnder(o.lotUnder),
    storePlan: isStorePlan(o.storePlan) ? o.storePlan : null,
    smallDropAuto: parseSmallDrop(o.smallDropAuto),
    listGoal: parseListGoal(o.listGoal),
    notifications: storeNotifications(resolveNotifications(o.notifications)),
  };
}

/** Validates a PATCH body (only known keys; skuCardStats is server-owned). */
export function speedPatch(body: unknown): { values: Partial<SpeedSettings> } | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Nothing to save." };
  const b = body as Record<string, unknown>;
  const values: Partial<SpeedSettings> = {};
  if ("skuCardMode" in b) {
    if (!["auto", "first", "last", "off"].includes(String(b.skuCardMode))) return { error: "SKU photo: pick Automatic, First, Last or Off." };
    values.skuCardMode = b.skuCardMode as SkuCardMode;
  }
  if ("autoStart" in b) {
    if (typeof b.autoStart !== "boolean") return { error: "autoStart must be true or false." };
    values.autoStart = b.autoStart;
  }
  if ("floorPercent" in b) {
    const n = Number(b.floorPercent);
    if (!Number.isFinite(n) || n < FLOOR_PERCENT_MIN || n > FLOOR_PERCENT_MAX) return { error: `Lowest offer must be ${FLOOR_PERCENT_MIN}–${FLOOR_PERCENT_MAX}% of the price.` };
    values.floorPercent = Math.round(n);
  }
  if ("autoListReady" in b) {
    if (typeof b.autoListReady !== "boolean") return { error: "autoListReady must be true or false." };
    values.autoListReady = b.autoListReady;
  }
  if ("automationsPaused" in b) {
    if (typeof b.automationsPaused !== "boolean") return { error: "automationsPaused must be true or false." };
    values.automationsPaused = b.automationsPaused;
    // Turning the pause off by hand ends a vacation too.
    if (b.automationsPaused === false && !("vacationUntil" in b)) values.vacationUntil = null;
  }
  if ("vacationUntil" in b) {
    if (b.vacationUntil === null) values.vacationUntil = null;
    else {
      if (!isVacationDate(b.vacationUntil)) return { error: "Pick the day you're back." };
      const days = (Date.parse(`${b.vacationUntil}T12:00:00Z`) - Date.now()) / 86_400_000;
      if (days < 0) return { error: "Pick a day after today." };
      if (days > VACATION_MAX_DAYS + 1) return { error: `Vacation mode can run up to ${VACATION_MAX_DAYS} days.` };
      values.vacationUntil = b.vacationUntil;
      values.automationsPaused = true;
    }
  }
  if ("autoBuyerFeedback" in b) {
    if (typeof b.autoBuyerFeedback !== "boolean") return { error: "autoBuyerFeedback must be true or false." };
    values.autoBuyerFeedback = b.autoBuyerFeedback;
  }
  if ("buyerFeedbackText" in b) {
    const t = typeof b.buyerFeedbackText === "string" ? b.buyerFeedbackText.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() : "";
    if (!t || t.length > 500) return { error: "Feedback text must be 1-500 characters." };
    values.buyerFeedbackText = t;
  }
  if ("costTracking" in b) {
    if (b.costTracking !== "off" && b.costTracking !== "per_haul" && b.costTracking !== "per_item") return { error: "Item costs: pick Off, Per haul or Per item." };
    values.costTracking = b.costTracking;
  }
  if ("lotUnder" in b) {
    const n = typeof b.lotUnder === "number" ? b.lotUnder : Number(b.lotUnder);
    if (!Number.isFinite(n) || n < 0 || n > 100) return { error: "Lot line: type a dollar amount from 0 to 100 (0 turns lot ideas off)." };
    values.lotUnder = parseLotUnder(n);
  }
  if ("storePlan" in b) {
    if (b.storePlan !== null && !isStorePlan(b.storePlan)) return { error: "Pick your eBay Store plan." };
    values.storePlan = b.storePlan as StorePlan | null;
  }
  if ("smallDropAuto" in b) {
    const n = typeof b.smallDropAuto === "number" ? b.smallDropAuto : Number(b.smallDropAuto);
    if (!Number.isFinite(n) || n < 0 || n > SMALL_DROP_MAX) return { error: `Small drops: type a dollar amount from 0 to ${SMALL_DROP_MAX} (0 = always ask).` };
    values.smallDropAuto = parseSmallDrop(n);
  }
  if ("listGoal" in b) {
    const n = typeof b.listGoal === "number" ? b.listGoal : Number(b.listGoal);
    if (!Number.isFinite(n) || n < 0 || n > LIST_GOAL_MAX) return { error: `Weekly goal: type a number from 0 to ${LIST_GOAL_MAX} (0 turns it off).` };
    values.listGoal = Math.round(n);
  }
  if ("notifications" in b) {
    const n = parseNotificationsPatch(b.notifications);
    if (!n.ok) return { error: n.error };
    values.notifications = n.value;
  }
  if ("templates" in b) {
    if (!b.templates || typeof b.templates !== "object" || Array.isArray(b.templates)) return { error: "Templates must be a list of item type → template." };
    values.templates = parseTemplates(b.templates);
  }
  if ("defaultCosts" in b) {
    if (!b.defaultCosts || typeof b.defaultCosts !== "object" || Array.isArray(b.defaultCosts)) return { error: "Default costs must be a list of item type → cost." };
    values.defaultCosts = parseCosts(b.defaultCosts);
  }
  if (!Object.keys(values).length) return { error: "Nothing to save." };
  return { values };
}

/** Default cost for an item type (exact type, else its last word: "graphic t-shirt" -> "t-shirt"). null = none set. */
export function defaultCostFor(s: Pick<SpeedSettings, "defaultCosts"> & { costTracking?: CostTracking }, itemType: unknown): number | null {
  if (s.costTracking && s.costTracking !== "per_item") return null; // costs off / per haul: no per-item cost
  const k = costKey(itemType);
  if (!k) return null;
  if (s.defaultCosts[k] !== undefined) return s.defaultCosts[k];
  const last = k.split(" ").pop()!;
  return s.defaultCosts[last] ?? null;
}

function parseTemplate(v: unknown): ItemTemplate | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const t: ItemTemplate = {};
  const pct = Number(o.floorPercent);
  if (o.floorPercent !== undefined && o.floorPercent !== null && o.floorPercent !== "" && Number.isFinite(pct)) t.floorPercent = Math.min(FLOOR_PERCENT_MAX, Math.max(FLOOR_PERCENT_MIN, Math.round(pct)));
  if (typeof o.storeCategoryId === "string" && /^\d{1,20}$/.test(o.storeCategoryId)) {
    t.storeCategoryId = o.storeCategoryId;
    if (typeof o.storeCategoryName === "string") t.storeCategoryName = o.storeCategoryName.slice(0, 200);
  }
  if (o.specifics && typeof o.specifics === "object" && !Array.isArray(o.specifics)) {
    const sp: Record<string, string> = {};
    for (const [k, val] of Object.entries(o.specifics as Record<string, unknown>).slice(0, 20)) {
      const name = k.trim().slice(0, 65);
      const value = typeof val === "string" ? val.trim().slice(0, 65) : "";
      if (name && value) sp[name] = value;
    }
    if (Object.keys(sp).length) t.specifics = sp;
  }
  return Object.keys(t).length ? t : null;
}

function parseTemplates(v: unknown): Record<string, ItemTemplate> {
  const out: Record<string, ItemTemplate> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>).slice(0, 40)) {
    const key = costKey(k);
    const t = parseTemplate(raw);
    if (key && t) out[key] = t;
  }
  return out;
}

/** Template for an item type (exact type, else its last word), or null. */
export function templateFor(s: Pick<SpeedSettings, "templates">, itemType: unknown): ItemTemplate | null {
  const k = costKey(itemType);
  if (!k) return null;
  return s.templates[k] ?? s.templates[k.split(" ").pop()!] ?? null;
}

/** Pure: an analysed item with its template's fixed specifics filled in (never overwrites what the AI read). */
export function applyTemplateSpecifics<T extends { itemSpecifics?: Record<string, string[]> | null }>(r: T, t: ItemTemplate | null): T {
  if (!t?.specifics) return r;
  const cur = { ...(r.itemSpecifics ?? {}) };
  let changed = false;
  for (const [name, value] of Object.entries(t.specifics)) {
    const have = cur[name];
    if (have && have.some((x) => x.trim())) continue;
    cur[name] = [value];
    changed = true;
  }
  return changed ? { ...r, itemSpecifics: cur } : r;
}

/** Floor % for an item: its type's template, else the general setting. */
export function floorPercentFor(s: Pick<SpeedSettings, "templates" | "floorPercent">, itemType: unknown): number {
  return templateFor(s, itemType)?.floorPercent ?? s.floorPercent;
}
