// Shipping presets by item type (Settings → Shipping presets). A preset is
// what Sel actually ships a tee / polo / hoodie / jeans / jacket at: weight
// and package. On the review cards the detected garment type picks a preset
// that FILLS EMPTY package fields only; anything typed per item wins, and an
// item with nothing filled keeps the old estimate (shipping.ts).
//
// eBay policies: Listflow lists with calculated shipping only
// (shipping.ts LISTING_SHIPPING_MODE) against the seller's own business
// policy, and always sends ShippingPackageDetails (weight + size + type).
// Calculated policies need exactly that; flat-rate/free policies ignore it.
// So presets only change the declared package, never the policy, and the
// package types offered are the three Listflow already sends
// (CALCULATED_PACKAGE_TYPES), so the "untyped" retry still works.
import { CALCULATED_PACKAGE_TYPES, MAX_PACKAGE_OZ } from "@/lib/shipping";

export type PackageType = (typeof CALCULATED_PACKAGE_TYPES)[number];

export const PACKAGE_LABELS: Record<PackageType, string> = {
  PACKAGE_THICK_ENVELOPE: "Thick envelope / poly mailer",
  PARCEL_OR_PADDED_ENVELOPE: "Padded envelope / parcel",
  MAILING_BOX: "Box",
};

export interface PackageSpec {
  weightOz: number;
  packageType: PackageType;
  lengthIn: number;
  widthIn: number;
  heightIn: number;
}

export interface ShippingPreset extends PackageSpec {
  key: string;
  label: string;
  /** Words in the item type / title that pick this preset (more specific presets come first). */
  terms: string[];
}

export interface ShippingPresetSettings {
  enabled: boolean;
  presets: ShippingPreset[];
}

const ENV: Pick<PackageSpec, "packageType" | "lengthIn" | "widthIn" | "heightIn"> = { packageType: "PACKAGE_THICK_ENVELOPE", lengthIn: 12, widthIn: 9, heightIn: 1 };
const PADDED: typeof ENV = { packageType: "PARCEL_OR_PADDED_ENVELOPE", lengthIn: 14, widthIn: 10, heightIn: 3 };
const BOX: typeof ENV = { packageType: "MAILING_BOX", lengthIn: 14, widthIn: 10, heightIn: 4 };
const BIG_BOX: typeof ENV = { packageType: "MAILING_BOX", lengthIn: 16, widthIn: 12, heightIn: 6 };

/** Sel's numbers (Dec 2026) + sensible neighbours. Order = match priority. */
export const DEFAULT_PRESETS: ShippingPreset[] = [
  { key: "coat", label: "Coat / parka", terms: ["coat", "parka", "puffer", "overcoat", "trench"], weightOz: 56, ...BIG_BOX },
  { key: "jacket", label: "Jacket", terms: ["jacket", "blazer", "bomber", "windbreaker", "varsity"], weightOz: 40, ...BOX },
  { key: "hoodie", label: "Hoodie / sweatshirt", terms: ["hoodie", "sweatshirt", "crewneck sweatshirt", "pullover"], weightOz: 24, ...PADDED },
  { key: "sweater", label: "Sweater / cardigan", terms: ["sweater", "cardigan"], weightOz: 20, ...PADDED },
  { key: "jeans", label: "Jeans", terms: ["jeans", "denim pants"], weightOz: 24, ...PADDED },
  { key: "pants", label: "Pants", terms: ["pants", "pant", "trousers", "chinos", "cargo", "joggers", "sweatpants"], weightOz: 16, ...PADDED },
  { key: "jersey", label: "Jersey", terms: ["jersey"], weightOz: 12, ...ENV },
  { key: "shorts", label: "Shorts", terms: ["shorts"], weightOz: 10, ...ENV },
  { key: "polo", label: "Polo", terms: ["polo"], weightOz: 10, ...ENV },
  { key: "buttonup", label: "Button-up shirt", terms: ["button-up", "button-down", "button up", "button down", "flannel", "dress shirt"], weightOz: 10, ...ENV },
  { key: "tee", label: "T-shirt / tee", terms: ["t-shirt", "tshirt", "tee", "tank top", "tank"], weightOz: 8, ...ENV },
  { key: "hat", label: "Hat / cap", terms: ["hat", "cap", "beanie"], weightOz: 8, ...PADDED },
];

export const PRESETS_DEFAULT: ShippingPresetSettings = { enabled: true, presets: DEFAULT_PRESETS };

const isType = (v: unknown): v is PackageType => (CALCULATED_PACKAGE_TYPES as readonly string[]).includes(v as string);
const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 100) / 100 : null;
};

/** One package spec, validated (weight 1 oz – 70 lb, sides 1–108 in). null = invalid. */
export function parsePackageSpec(v: unknown): PackageSpec | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const weightOz = num(o.weightOz, 1, MAX_PACKAGE_OZ);
  const lengthIn = num(o.lengthIn, 1, 108), widthIn = num(o.widthIn, 1, 108), heightIn = num(o.heightIn, 1, 108);
  if (weightOz == null || lengthIn == null || widthIn == null || heightIn == null || !isType(o.packageType)) return null;
  return { weightOz: Math.ceil(weightOz), packageType: o.packageType, lengthIn, widthIn, heightIn };
}

/** Stored value (app_settings.shipping_presets) → settings. Missing/junk = defaults, ON. */
export function presetsFromRow(raw: unknown): ShippingPresetSettings {
  if (!raw || typeof raw !== "object") return PRESETS_DEFAULT;
  const o = raw as { enabled?: unknown; presets?: unknown };
  const saved = new Map<string, PackageSpec>();
  if (Array.isArray(o.presets)) for (const p of o.presets) {
    const key = (p as { key?: unknown })?.key;
    const spec = parsePackageSpec(p);
    if (typeof key === "string" && spec) saved.set(key, spec);
  }
  return {
    enabled: o.enabled !== false,
    presets: DEFAULT_PRESETS.map((d) => ({ ...d, ...(saved.get(d.key) ?? {}) })),
  };
}

/** PATCH body → what's stored (only key + spec per preset). */
export function parsePresetsBody(body: unknown): { value: { enabled: boolean; presets: Array<PackageSpec & { key: string }> } } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Body must be an object." };
  const b = body as { enabled?: unknown; presets?: unknown };
  if (b.enabled !== undefined && typeof b.enabled !== "boolean") return { error: "enabled must be true or false." };
  const presets: Array<PackageSpec & { key: string }> = [];
  for (const p of Array.isArray(b.presets) ? b.presets : []) {
    const key = (p as { key?: unknown })?.key;
    const def = DEFAULT_PRESETS.find((d) => d.key === key);
    if (!def) return { error: `Unknown preset "${String(key)}".` };
    const spec = parsePackageSpec(p);
    if (!spec) return { error: `${def.label}: weight must be 1 oz – 70 lb and each side 1–108 in.` };
    presets.push({ key: def.key, ...spec });
  }
  return { value: { enabled: b.enabled !== false, presets } };
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The preset for a detected garment: item type first, then the title. null = none fits. */
export function presetFor(itemType: string | null | undefined, title: string | null | undefined, s: ShippingPresetSettings): ShippingPreset | null {
  if (!s.enabled) return null;
  for (const text of [itemType, title]) {
    if (!text) continue;
    const hit = s.presets.find((p) => p.terms.some((t) => new RegExp(`(^|[^a-z])${esc(t)}(e?s)?([^a-z]|$)`, "i").test(text)));
    if (hit) return hit;
  }
  return null;
}

/** Per-item package fields (all optional; empty = not set). */
export type PackageFields = Partial<PackageSpec>;

/**
 * Fill ONLY the empty fields from the preset. Anything already there (typed
 * by Sel, or saved before) is kept. Returns the merged fields and which
 * ones came from the preset.
 */
export function fillFromPreset(current: PackageFields | null | undefined, preset: ShippingPreset | null): { fields: PackageFields; filled: Array<keyof PackageSpec> } {
  const fields: PackageFields = { ...(current ?? {}) };
  const filled: Array<keyof PackageSpec> = [];
  if (!preset) return { fields, filled };
  for (const k of ["weightOz", "packageType", "lengthIn", "widthIn", "heightIn"] as const) {
    const v = fields[k];
    if (v === undefined || v === null || (typeof v === "number" && !Number.isFinite(v))) {
      (fields as Record<string, unknown>)[k] = preset[k];
      filled.push(k);
    }
  }
  return { fields, filled };
}

/** What the lb / oz boxes show for an ounce value ("" when empty). */
export function splitOz(oz: number | null | undefined): { lb: string; oz: string } {
  if (!oz || !Number.isFinite(oz) || oz <= 0) return { lb: "", oz: "" };
  const lb = Math.floor(oz / 16);
  return { lb: lb ? String(lb) : "", oz: String(Math.round(oz - lb * 16)) };
}

/** Typed lb + oz boxes → total ounces (null = empty). Ounces count at most 15. */
export function ozFromBoxes(lb: string, oz: string): number | null {
  const total = (Number(lb.replace(/\D/g, "")) || 0) * 16 + Math.min(15, Number(oz.replace(/\D/g, "")) || 0);
  return total > 0 ? Math.min(MAX_PACKAGE_OZ, total) : null;
}

/**
 * A weight far above the preset for the item's type (over 3x and 2 lb more),
 * e.g. a tee at 5 lb 12 oz: the card asks to check it before listing.
 */
export function weightLooksOff(weightOz: number | null | undefined, preset: { weightOz: number; label: string } | null): string | null {
  if (!preset || !weightOz || !Number.isFinite(weightOz)) return null;
  if (weightOz > preset.weightOz * 3 && weightOz - preset.weightOz >= 32) return `${formatOz(weightOz)} is heavy for a ${preset.label.split(" / ")[0].toLowerCase()} (usually ${formatOz(preset.weightOz)}). Check the weight.`;
  return null;
}

/** "1 lb 8 oz" / "10 oz". */
export function formatOz(oz: number): string {
  const lb = Math.floor(oz / 16), rest = Math.round(oz - lb * 16);
  return lb ? `${lb} lb${rest ? ` ${rest} oz` : ""}` : `${rest} oz`;
}

/**
 * What to declare to eBay for this item: its own complete package fields
 * when set (drafts.package_override), else null = the old estimate
 * (buildPackageWeightAndSize). A partial override (weight only) keeps the
 * estimated box but uses the typed weight.
 */
export function declaredPackage(override: unknown, estimate: { weightOz: number; packageType?: string; lengthIn: number; widthIn: number; heightIn: number }): { weightOz: number; packageType?: string; lengthIn: number; widthIn: number; heightIn: number } {
  if (!override || typeof override !== "object") return estimate;
  const o = override as Record<string, unknown>;
  const w = num(o.weightOz, 1, MAX_PACKAGE_OZ);
  const full = parsePackageSpec(o);
  if (full) return full;
  return w != null ? { ...estimate, weightOz: Math.ceil(w) } : estimate;
}

/** An item's package fields for saving: what was typed, plus the preset for its type in the empty ones. null = nothing (estimate). */
export function packageOverrideFor(item: { packageOverride?: PackageFields | null; itemType?: string | null; suggestedTitle?: string | null }, s: ShippingPresetSettings): PackageFields | null {
  const { fields } = fillFromPreset(item.packageOverride, presetFor(item.itemType, item.suggestedTitle, s));
  const out = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null)) as PackageFields;
  return Object.keys(out).length ? out : null;
}

// ------------------------------------------------ weights learned from edits --
// Dec 13, 2026 (Sel picked "Build all five"): Sel changed the package on 5 of
// 16 items. When the seller keeps typing a different weight for one kind of
// item, new items of that kind start at the weight they use.

export interface WeightSample {
  itemType: string | null;
  title: string | null;
  weightOz: number;
}

export interface LearnedWeight {
  weightOz: number;
  /** The preset's own weight before learning. */
  fromOz: number;
  /** How many recent items it's based on. */
  n: number;
}

/** Recent items of one kind looked at (newest first). */
export const LEARN_LAST = 5;
/** Items needed, and the share of them that must disagree with the preset (same direction). */
export const LEARN_MIN = 3;
export const LEARN_SHARE = 0.6;

/**
 * Presets with each weight moved to what the seller actually uses lately.
 * `samples` newest first, one per saved item (its package weight). A
 * preset changes only when at least LEARN_MIN of its last LEARN_LAST items
 * AND LEARN_SHARE of them were heavier (or all lighter) than the preset;
 * the new weight is the middle of those.
 */
export function learnPresetWeights(s: ShippingPresetSettings, samples: WeightSample[]): { settings: ShippingPresetSettings; learned: Record<string, LearnedWeight> } {
  const learned: Record<string, LearnedWeight> = {};
  if (!s.enabled) return { settings: s, learned };
  const byKey = new Map<string, number[]>();
  for (const x of samples) {
    if (!Number.isFinite(x.weightOz) || x.weightOz < 1 || x.weightOz > MAX_PACKAGE_OZ) continue;
    const p = presetFor(x.itemType, x.title, s);
    if (!p) continue;
    const list = byKey.get(p.key) ?? [];
    if (list.length < LEARN_LAST) list.push(Math.ceil(x.weightOz));
    byKey.set(p.key, list);
  }
  const presets = s.presets.map((p) => {
    const ws = byKey.get(p.key) ?? [];
    if (ws.length < LEARN_MIN) return p;
    const heavier = ws.filter((w) => w > p.weightOz), lighter = ws.filter((w) => w < p.weightOz);
    const side = heavier.length >= lighter.length ? heavier : lighter;
    if (side.length < LEARN_MIN || side.length / ws.length < LEARN_SHARE) return p;
    const sorted = [...side].sort((a, b) => a - b);
    const mid = sorted[Math.floor((sorted.length - 1) / 2)];
    learned[p.key] = { weightOz: mid, fromOz: p.weightOz, n: ws.length };
    return { ...p, weightOz: mid };
  });
  return { settings: { ...s, presets }, learned };
}
