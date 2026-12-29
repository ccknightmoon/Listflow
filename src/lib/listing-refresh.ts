// "Refresh listing" (Dec 2026, Sel: "refresh the whole listing so that it's
// upgraded and improved" — listings made before the title-quality +
// description-tighten code, or any live item).
//
// Pure part: the title and description the CURRENT logic makes, the
// per-field plan shown in the preview (title, description, specifics,
// measurements, package, condition text, store category, category, price,
// photos), the checks on what the seller ticked, and which fields go into
// the ReviseFixedPriceItem call. Nothing here talks to eBay or the database:
// listing-refresh-server.ts builds the plan and only sends after the seller
// confirms in the preview. Never auto-sends.
import { fitTitle, isTemplateHtml, plainSummary, type Aspects, type Measurement } from "@/lib/item-specifics";
import type { PackageFields } from "@/lib/shipping-presets";
import { ensureSubjectInTitle, seoTitle } from "@/lib/seo-title";
import { isBlankBrand, titleSubject } from "@/lib/title-subject";
import { tightenSummary } from "@/lib/description-tighten";
import { ebayTitleLength, EBAY_TITLE_MAX } from "@/lib/title-length";

/** First production deploy with title-quality + description-tighten (Vercel, main 46ed704). */
export const TITLE_QUALITY_LIVE_AT = "2026-12-02T04:03:28.000Z";

/** What a cheap photo read says about the print (only for printed items). */
export interface PrintRead {
  printedText: string;
  subject: string;
  /** One factual sentence, names/years exactly as printed. */
  description: string;
  tieDye: boolean;
}

export interface RefreshDraft {
  title?: string | null;
  brand?: string | null;
  size?: string | null;
  color?: string | null;
  item_type?: string | null;
  style?: string | null;
  pattern?: string | null;
  theme?: string | null;
  vintage?: string | null;
  year_manufactured?: string | null;
  description?: string | null;
  item_specifics?: unknown;
  imported_from_ebay_at?: string | null;
}

export interface RefreshResult {
  title: string;
  description: string;
  subject: string;
  titleChanged: boolean;
  descriptionChanged: boolean;
  /** Short plain-English notes for the preview ("Title kept: nothing printed to lead with"). */
  notes: string[];
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function storedAspects(d: RefreshDraft): Aspects {
  const raw = (d.item_specifics && typeof d.item_specifics === "object" ? (d.item_specifics as { aspects?: unknown }).aspects : null) ?? {};
  const out: Aspects = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      const vals = v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim());
      if (vals.length) out[k] = vals;
    }
  }
  // Older drafts may only have the columns.
  const fill = (k: string, v: string | null | undefined) => { if (!out[k]?.length && str(v)) out[k] = [str(v)]; };
  fill("Brand", d.brand);
  fill("Size", d.size);
  fill("Color", d.color);
  fill("Type", d.item_type);
  fill("Pattern", d.pattern);
  return out;
}

/** Listings brought in from the eBay app (not made in Listflow). */
export function isImported(d: Pick<RefreshDraft, "imported_from_ebay_at">): boolean {
  return !!d.imported_from_ebay_at;
}

/** HTML that isn't Listflow's template: an eBay-made description, sent back as-is. */
function isForeignHtml(desc: string | null | undefined): boolean {
  return !!desc && /<[a-z][^>]*>/i.test(desc) && !isTemplateHtml(desc);
}

/**
 * Worth a photo read? Only printed things (graphic tees, sweatshirts, hats
 * with a print): the print is what the new title leads with. Plain items
 * (polos, jackets) keep the brand-first title and need no AI.
 */
export function looksPrinted(d: RefreshDraft): boolean {
  const a = storedAspects(d);
  const text = [d.pattern, d.style, d.theme, ...(a["Pattern"] ?? []), ...(a["Style"] ?? []), ...(a["Theme"] ?? []), ...(a["Features"] ?? [])].map(str).join(" ");
  if (/graphic|print|logo|band|music|movie|tv|sports|team|tour|concert|cartoon|character|humor|slogan/i.test(text)) return true;
  if (a["Team"]?.length || a["Band"]?.length || a["Artist"]?.length || a["Character"]?.length || a["Movie"]?.length) return true;
  // "1991 Wrigley Field ..." — a year in the title usually comes from a print.
  return /\b(19[5-9]\d|20[0-3]\d)\b/.test(str(d.title)) && /shirt|tee|sweat|hoodie|hat|cap|jersey/i.test(`${d.title} ${d.item_type}`);
}

/** Parse the photo-read answer (strict JSON schema, but never trust it blindly). */
export function parsePrintRead(raw: unknown): PrintRead | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: PrintRead = {
    printedText: str(r.printedText).slice(0, 400),
    subject: str(r.subject).slice(0, 120),
    description: str(r.description).slice(0, 300),
    tieDye: r.tieDye === true || r.tieDye === "true",
  };
  return out.printedText || out.subject || out.description ? out : null;
}

/** Vintage only with evidence (same rule as analysis): Vintage=Yes plus a decade/year/date. */
function vintageEvidence(d: RefreshDraft, a: Aspects): boolean {
  const yes = /^y/i.test(a["Vintage"]?.[0] ?? str(d.vintage));
  return yes && !!(a["Decade"]?.length || str(d.year_manufactured) || a["Year Manufactured"]?.length);
}

/**
 * The title the current logic makes. Listflow items: rebuilt from the stored
 * specifics, subject first (seoTitle). eBay-app imports (thin specifics,
 * their own wording): only the subject is put first and a blank-tee brand
 * moved out of the lead (ensureSubjectInTitle). Nothing printed = the old
 * title is kept (the plain-item format didn't change).
 */
export function refreshTitle(d: RefreshDraft, print: PrintRead | null): { title: string; subject: string; note: string | null } {
  const old = str(d.title);
  const a = storedAspects(d);
  const subject = titleSubject({ subject: print?.subject, printedText: print?.printedText, aspects: a });
  if (!subject) {
    // Only fix a blank-tee brand leading the title.
    const brand = a["Brand"]?.[0];
    if (brand && isBlankBrand(brand) && old.toLowerCase().startsWith(brand.toLowerCase())) {
      const rest = old.slice(brand.length).trim();
      const t = fitTitle(`${rest} ${brand}`);
      return { title: t, subject: "", note: `Moved “${brand}” (a blank-shirt tag) to the end.` };
    }
    return { title: old, subject: "", note: "Title kept: nothing printed to lead with." };
  }
  if (isImported(d)) {
    return { title: ensureSubjectInTitle(old, subject, a["Brand"]?.[0]), subject, note: null };
  }
  const titleAspects: Aspects = { ...a };
  if (print?.tieDye) titleAspects["Features"] = [...(a["Features"] ?? []), "Tie Dye"];
  const ev = vintageEvidence(d, a);
  const composed = seoTitle(titleAspects, { subject, vintage: ev, era: null, singleStitch: (a["Features"] ?? []).some((f) => /single stitch/i.test(f)) });
  const title = composed.split(" ").length >= 4 ? ensureSubjectInTitle(composed, subject, a["Brand"]?.[0]) : ensureSubjectInTitle(old, subject, a["Brand"]?.[0]);
  return { title, subject, note: null };
}

/**
 * The stored (plain) description the current logic makes: the measurements
 * line kept, the summary cut to ONE factual sentence that agrees with the
 * print (a "2002" on a "2005" shirt is dropped). A photo read's own sentence
 * is used when it passes the same check. eBay-made HTML stays as it is (the
 * store intro is still added once, at send time).
 */
export function refreshDescription(d: RefreshDraft, print: PrintRead | null, newTitle: string): string {
  const desc = d.description ?? "";
  if (isForeignHtml(desc) || isTemplateHtml(desc)) return desc;
  const a = storedAspects(d);
  const ctx = {
    reference: [newTitle, print?.printedText, print?.subject, ...Object.values(a).flat()].filter(Boolean).join(" "),
    vintageEvidence: vintageEvidence(d, a),
  };
  const measLine = desc.split(/\n+/).map((l) => l.trim()).find((l) => /^Measurements:/i.test(l)) ?? "";
  const summary = (print?.description ? tightenSummary(print.description, ctx) : "") || tightenSummary(plainSummary(desc), ctx);
  return [measLine, summary].filter(Boolean).join("\n\n");
}

export function refreshListing(d: RefreshDraft, print: PrintRead | null): RefreshResult {
  const t = refreshTitle(d, print);
  const description = refreshDescription(d, print, t.title);
  const notes = [t.note].filter((n): n is string => !!n);
  if (ebayTitleLength(t.title) > EBAY_TITLE_MAX) notes.push(`Title is over ${EBAY_TITLE_MAX} characters — shorten it before updating.`);
  return {
    title: t.title,
    description,
    subject: t.subject,
    titleChanged: t.title !== str(d.title),
    descriptionChanged: description !== (d.description ?? ""),
    notes,
  };
}

// ------------------------------------------------------------------ photo read --

export const REFRESH_READ_PROMPT = `These are photos of ONE clothing item a reseller is selling on eBay, numbered from 0 in the order shown.
Answer ONLY with a JSON object:
{
  "printedText": "every word/number printed, screen-printed or embroidered on the item itself (not the tag), front AND back (band/artist, tour/album, years, team, slogans), exactly as spelled, blocks separated by ' / '. Empty if nothing is printed.",
  "subject": "what a buyer would search for to find THIS print: band/artist + tour/album + year (e.g. 'Dave Matthews Band Stand Up 2005'), movie/TV/character, team, event, place or company. Exact names and spelling from the print; 'Tour' only if the print says tour or lists tour dates. Never the blank-shirt tag brand (Fruit of the Loom, Gildan, Hanes...). Empty if nothing meaningful is printed.",
  "description": "ONE short factual sentence (max ~20 words) saying what the item is, using names and years EXACTLY as printed. No sales talk, no guesses about where it is from, never 'vintage'.",
  "tieDye": "true only if the fabric itself is tie-dyed, else false",
  "tapePhotos": "array of the photo numbers that show a measuring tape laid on the item; [] if none",
  "measurements": { "pitToPit": "TOPS armpit to armpit in inches from the tape, e.g. '22'", "length": "TOPS collar seam to hem", "sleeve": "TOPS shoulder seam to cuff", "shoulder": "TOPS seam to seam", "waist": "BOTTOMS full waist (double a flat reading)", "inseam": "BOTTOMS crotch to hem", "rise": "BOTTOMS", "legOpening": "BOTTOMS hem width flat" },
  "measurementConfidence": "object with the SAME keys you filled in measurements, each 0-1: how sure you are of the number where the tape meets the garment edge. Below 0.6 = guessed."
}
Leave measurements empty (and tapePhotos []) when no tape is visible. Never guess a number.`;

/**
 * Photos for the read. Print only: the first two (front, usually the back)
 * at low detail. With measurements to look for: up to 6 more, sharper, since
 * the tape has to be legible.
 */
export function refreshReadImages(photoUrls: string[], wantMeasurements: boolean): Array<{ url: string; detail: "low" | "high" }> {
  const ok = photoUrls.filter((u) => typeof u === "string" && /^(https?:\/\/|\/api\/photos\/)/.test(u));
  const head = ok.slice(0, 2).map((url) => ({ url, detail: "low" as const }));
  return wantMeasurements ? [...head, ...ok.slice(2, 8).map((url) => ({ url, detail: "high" as const }))] : head;
}

// ------------------------------------------------------- brand / size fix list --

/** Brand values that mean "nobody filled it in" (eBay accepts Unbranded, but it hides a real brand). */
const NO_BRAND = new Set(["", "unbranded", "unknown", "none", "n/a", "na", "no brand", "generic", "does not apply"]);
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

export function isMissingBrand(brand: string | null | undefined): boolean {
  return NO_BRAND.has(clean(brand).toLowerCase());
}
export function isMissingSize(size: string | null | undefined): boolean {
  const s = clean(size).toLowerCase();
  return !s || s === "unknown" || s === "n/a" || s === "na" || s === "does not apply";
}

/** What the fix list looks for on one item (draft columns, then its saved eBay specifics). */
export function fixNeeds(d: { brand?: string | null; size?: string | null; item_specifics?: unknown }): { brand: boolean; size: boolean } {
  const a = (d.item_specifics && typeof d.item_specifics === "object" ? (d.item_specifics as { aspects?: Record<string, unknown> }).aspects : null) ?? {};
  const first = (k: string) => (Array.isArray(a[k]) ? clean((a[k] as unknown[])[0]) : "");
  return {
    brand: isMissingBrand(d.brand) && isMissingBrand(first("Brand")),
    size: isMissingSize(d.size) && isMissingSize(first("Size")),
  };
}

export const REFRESH_TAG_PROMPT = `
Also add these keys, read ONLY from the brand/size tag or label sewn into the item (usually a close-up photo near the end):
  "tagBrand": "the brand name exactly as printed on the tag, e.g. 'Carhartt', 'Levi's'. Empty if no tag is shown or it isn't readable. Never guess from the style or the print.",
  "tagSize": "the size exactly as printed on the tag, e.g. 'L', 'XL', '32x30', '10'. Empty if not shown or not readable. Never guess from the look of the item."`;

/** The tag read, cleaned: only real values (never "Unbranded"/"Unknown"), eBay's 65-character limit. */
export function parseTagRead(raw: Record<string, unknown> | null | undefined): { brand?: string; size?: string } {
  if (!raw) return {};
  const brand = clean(raw.tagBrand).slice(0, 65);
  const size = clean(raw.tagSize).slice(0, 30);
  return {
    ...(brand && !isMissingBrand(brand) && /[a-z]/i.test(brand) ? { brand } : {}),
    ...(size && !isMissingSize(size) ? { size } : {}),
  };
}

export interface FixRow extends CandidateRow {
  brand: string | null;
  size: string | null;
  item_specifics: unknown;
  suggested_price: number | string | null;
}

/** Fix list: live items missing a brand or size, most valuable first, then the oldest. All pre-checked. */
export function fixCandidates(rows: FixRow[]): Array<Candidate & { missing: Array<"brand" | "size">; price: number | null }> {
  return rows
    .filter((r) => !!r.ebay_listing_id && !r.sold_at && !markedNoTag(r.item_specifics))
    .map((r) => {
      const n = fixNeeds(r);
      const missing = [...(n.brand ? ["brand" as const] : []), ...(n.size ? ["size" as const] : [])];
      const p = Number(r.suggested_price);
      return { r, missing, price: Number.isFinite(p) && p > 0 ? p : null };
    })
    .filter((x) => x.missing.length > 0)
    .sort((a, b) => (b.price ?? 0) - (a.price ?? 0) || (Date.parse(a.r.ebay_listed_at ?? "") || 0) - (Date.parse(b.r.ebay_listed_at ?? "") || 0))
    .map(({ r, missing, price }) => ({
      id: r.id,
      sku: r.custom_sku,
      title: r.title ?? "",
      thumbnail: r.thumbnail_url,
      listingId: String(r.ebay_listing_id),
      listedAt: r.ebay_listed_at,
      imported: isImported(r),
      selectedByDefault: true,
      missing,
      price,
    }));
}

// --------------------------------------------------------------- bulk helpers --

export interface CandidateRow {
  id: string;
  custom_sku: string | null;
  title: string | null;
  thumbnail_url: string | null;
  ebay_listing_id: string | null;
  ebay_listed_at: string | null;
  imported_from_ebay_at: string | null;
  sold_at: string | null;
}

export interface Candidate {
  id: string;
  sku: string | null;
  title: string;
  thumbnail: string | null;
  listingId: string;
  listedAt: string | null;
  imported: boolean;
  /** Pre-checked in the bulk list: Listflow-made only (imports need an explicit tick). */
  selectedByDefault: boolean;
}

/** Live items listed before `before`; imports only when asked for, never pre-checked. */
export function refreshCandidates(rows: CandidateRow[], opts: { before: string; includeImported: boolean }): Candidate[] {
  const cutoff = Date.parse(opts.before);
  return rows
    .filter((r) => !!r.ebay_listing_id && !r.sold_at)
    .filter((r) => {
      const t = r.ebay_listed_at ? Date.parse(r.ebay_listed_at) : NaN;
      // An import with no listed date counts as "before" (made in the eBay app earlier).
      return Number.isFinite(t) ? t < cutoff : isImported(r);
    })
    .filter((r) => opts.includeImported || !isImported(r))
    .map((r) => ({
      id: r.id,
      sku: r.custom_sku,
      title: r.title ?? "",
      thumbnail: r.thumbnail_url,
      listingId: String(r.ebay_listing_id),
      listedAt: r.ebay_listed_at,
      imported: isImported(r),
      selectedByDefault: !isImported(r),
    }));
}

/** eBay normalises whitespace in descriptions; compare loosely. */
export function sameHtml(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
  return n(a) === n(b);
}

/** Trading "call usage limit" (518) and friends: wait and try again later. */
export function isEbayRateLimit(errors: Array<{ code?: string; short?: string; long?: string }>): boolean {
  return errors.some((e) => e.code === "518" || e.code === "21919144" || /usage limit|rate limit|too many requests/i.test(`${e.short ?? ""} ${e.long ?? ""}`));
}

// ------------------------------------------------------------------- the plan --


export type ChangeKey = "title" | "brandSize" | "description" | "specifics" | "measurements" | "package" | "condition" | "storeCategory" | "category" | "price" | "photos";

/** Order the preview shows them in (and the bulk summary uses). */
export const CHANGE_ORDER: ChangeKey[] = ["title", "brandSize", "description", "specifics", "measurements", "package", "condition", "storeCategory", "photos", "category", "price"];

/** Ticked by default unless listed here: price and category need a deliberate tick. */
export const OFF_BY_DEFAULT: ReadonlySet<ChangeKey> = new Set(["price", "category"]);

export interface PlanChange {
  key: ChangeKey;
  label: string;
  /** For the bulk summary: "Title", "4 specifics", "weight"... */
  short: string;
  before: string;
  after: string;
  /** Extra lines (specifics added/changed, measurements filled...). */
  detail?: string[];
  defaultOn: boolean;
  /** Why it matters / caution ("eBay may refuse a category change on a listing with sales"). */
  note?: string;
}

/** What the seller may tick; each key's value is what gets applied. */
export interface RefreshChanges {
  title?: string;
  /** Brand and/or size read from the tag photo (fix list). Saved on the item's own brand/size. */
  brandSize?: { brand?: string; size?: string };
  description?: string;
  specifics?: Aspects;
  measurements?: Measurement[];
  package?: PackageFields;
  condition?: boolean;
  storeCategory?: { id: string; name: string };
  category?: { id: string; path: string };
  price?: number;
  photos?: { urls: string[]; originals?: Record<string, string> };
}

export interface RefreshPlan {
  draftId: string;
  listingId: string;
  sku: string | null;
  imported: boolean;
  /** Live listing fingerprint when planned: the update refuses if eBay changed since. */
  baseHash: string | null;
  changes: PlanChange[];
  /** The values behind each change (send back only the ticked ones). */
  proposal: RefreshChanges;
  /** Rendered descriptions for the preview. */
  beforeHtml: string;
  afterHtml: string;
  photoUrls: string[];
  notes: string[];
  aiUsed: number;
}

const sortKeys = (a: Aspects) => Object.keys(a).sort((x, y) => x.localeCompare(y));
const joinVals = (v: string[] | undefined) => (v ?? []).join(", ");

/** Specifics that would be added, changed or removed on eBay ("+ Department: Men", "Size: M → Medium", "− Season: …"). */
export function specificsDiff(before: Aspects, after: Aspects): string[] {
  const lower = new Map(Object.keys(before).map((k) => [k.toLowerCase(), k]));
  const out: string[] = [];
  for (const k of sortKeys(after)) {
    const prevKey = lower.get(k.toLowerCase());
    const prev = prevKey ? before[prevKey] : undefined;
    const now = joinVals(after[k]);
    if (!now) continue;
    if (!prev || !prev.length) out.push(`+ ${k}: ${now}`);
    else if (joinVals(prev).toLowerCase() !== now.toLowerCase()) out.push(`${k}: ${joinVals(prev)} → ${now}`);
  }
  const afterLower = new Set(Object.keys(after).map((k) => k.toLowerCase()));
  for (const k of sortKeys(before)) if (!afterLower.has(k.toLowerCase()) && joinVals(before[k])) out.push(`− ${k}: ${joinVals(before[k])}`);
  return out;
}

export function measurementText(m: Measurement): string {
  const label: Record<Measurement["key"], string> = {
    pitToPit: "Pit to pit", length: "Length", sleeve: "Sleeve", shoulder: "Shoulder", waist: "Waist", inseam: "Inseam", rise: "Rise", legOpening: "Leg opening", hip: "Hip",
  };
  return `${label[m.key] ?? m.key}: ${m.inches}"`;
}

/** Only fill measurements that are missing; never overwrite one already there. */
export function fillMeasurements(current: Measurement[], read: Measurement[]): Measurement[] {
  const have = new Set(current.map((m) => m.key));
  return [...current, ...read.filter((m) => !have.has(m.key))];
}

export function packageText(p: PackageFields | null | undefined): string {
  if (!p || !Object.keys(p).length) return "Estimated from the item type";
  const parts: string[] = [];
  if (p.weightOz) parts.push(p.weightOz >= 16 ? `${Math.floor(p.weightOz / 16)} lb ${Math.round(p.weightOz % 16)} oz` : `${Math.round(p.weightOz)} oz`);
  if (p.lengthIn && p.widthIn && p.heightIn) parts.push(`${p.lengthIn}×${p.widthIn}×${p.heightIn} in`);
  if (p.packageType) parts.push(p.packageType === "MAILING_BOX" ? "box" : "padded envelope");
  return parts.join(", ");
}

/** "Title, description, 4 specifics, weight" (ticked changes, preview order). */
export function summarizeChanges(changes: Array<Pick<PlanChange, "key" | "short">>, ticked?: ReadonlySet<ChangeKey>): string {
  const list = CHANGE_ORDER.map((k) => changes.find((c) => c.key === k)).filter((c): c is PlanChange => !!c && (!ticked || ticked.has(c.key)));
  if (!list.length) return "Already up to date";
  const s = list.map((c) => c.short).join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function defaultTicks(changes: Array<Pick<PlanChange, "key" | "defaultOn">>): Set<ChangeKey> {
  return new Set(changes.filter((c) => c.defaultOn).map((c) => c.key));
}

/** The proposal limited to the ticked keys (what the client sends back). */
export function pickChanges(proposal: RefreshChanges, ticked: Iterable<ChangeKey>): RefreshChanges {
  const out: RefreshChanges = {};
  for (const k of ticked) if (proposal[k] !== undefined) (out as Record<string, unknown>)[k] = proposal[k];
  return out;
}

// ------------------------------------------------------- checking the request --

/**
 * Validates what the seller ticked (never trust the browser): title ≤ 80,
 * plain-text description, specifics/measurements/package shapes, numeric
 * ids, a price above the item's own offer floor, and photos that are either
 * already on this item or the seller's own uploads.
 */
export function checkChanges(
  raw: unknown,
  ctx: { userId: string; currentPhotos: string[]; floor: number | null; isOwnPhoto: (u: string) => boolean },
): { ok: true; changes: RefreshChanges } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Nothing to update." };
  const r = raw as Record<string, unknown>;
  const out: RefreshChanges = {};
  if (r.title !== undefined) {
    if (typeof r.title !== "string" || !r.title.trim()) return { ok: false, error: "Title can't be empty." };
    const n = ebayTitleLength(r.title);
    if (n > EBAY_TITLE_MAX) return { ok: false, error: `Title is ${n} characters — eBay allows ${EBAY_TITLE_MAX}.` };
    out.title = r.title.replace(/\s+/g, " ").trim();
  }
  if (r.brandSize !== undefined) {
    const b = r.brandSize as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, error: "Brand/size is malformed." };
    const v = parseTagRead({ tagBrand: b.brand, tagSize: b.size });
    if (!v.brand && !v.size) return { ok: false, error: "Brand/size is empty." };
    out.brandSize = v;
  }
  if (r.description !== undefined) {
    if (typeof r.description !== "string" || r.description.length > 20_000) return { ok: false, error: "Description is too long." };
    out.description = r.description;
  }
  if (r.specifics !== undefined) {
    if (!r.specifics || typeof r.specifics !== "object" || Array.isArray(r.specifics)) return { ok: false, error: "Item specifics are malformed." };
    const a: Aspects = {};
    for (const [k, v] of Object.entries(r.specifics as Record<string, unknown>).slice(0, 80)) {
      if (!k.trim() || !Array.isArray(v)) continue;
      const vals = v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 65)).filter(Boolean).slice(0, 30);
      if (vals.length) a[k.trim().slice(0, 65)] = vals;
    }
    out.specifics = a;
  }
  if (r.measurements !== undefined) {
    if (!Array.isArray(r.measurements)) return { ok: false, error: "Measurements are malformed." };
    const keys = new Set(["pitToPit", "length", "sleeve", "shoulder", "waist", "inseam", "rise", "legOpening", "hip"]);
    out.measurements = (r.measurements as Array<Record<string, unknown>>)
      .filter((m) => m && keys.has(String(m.key)) && typeof m.inches === "number" && m.inches > 0 && m.inches < 100)
      .map((m) => ({ key: m.key as Measurement["key"], inches: Math.round((m.inches as number) * 4) / 4, approx: m.approx === true }))
      .slice(0, 12);
  }
  if (r.package !== undefined) {
    const p = r.package as Record<string, unknown> | null;
    if (!p || typeof p !== "object") return { ok: false, error: "Package is malformed." };
    const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? v : undefined);
    const pkg: PackageFields = {};
    if (num(p.weightOz, 2400)) pkg.weightOz = p.weightOz as number;
    if (p.packageType === "MAILING_BOX" || p.packageType === "PARCEL_OR_PADDED_ENVELOPE") pkg.packageType = p.packageType;
    for (const k of ["lengthIn", "widthIn", "heightIn"] as const) if (num(p[k], 120)) pkg[k] = p[k] as number;
    if (!pkg.weightOz) return { ok: false, error: "Package needs a weight." };
    out.package = pkg;
  }
  if (r.condition !== undefined) out.condition = r.condition === true;
  if (r.storeCategory !== undefined) {
    const c = r.storeCategory as Record<string, unknown> | null;
    if (!c || typeof c.id !== "string" || !/^\d{1,19}$/.test(c.id) || typeof c.name !== "string") return { ok: false, error: "Store category is malformed." };
    out.storeCategory = { id: c.id, name: c.name.slice(0, 200) };
  }
  if (r.category !== undefined) {
    const c = r.category as Record<string, unknown> | null;
    if (!c || typeof c.id !== "string" || !/^\d{1,12}$/.test(c.id)) return { ok: false, error: "Category is malformed." };
    out.category = { id: c.id, path: typeof c.path === "string" ? c.path.slice(0, 300) : "" };
  }
  if (r.price !== undefined) {
    const p = r.price;
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0.99 || p > 100_000) return { ok: false, error: "Price must be at least $0.99." };
    if (ctx.floor !== null && p <= ctx.floor) return { ok: false, error: `Price must stay above your lowest offer ($${ctx.floor.toFixed(2)}).` };
    out.price = Math.round(p * 100) / 100;
  }
  if (r.photos !== undefined) {
    const ph = r.photos as Record<string, unknown> | null;
    const urls = ph && Array.isArray(ph.urls) ? ph.urls : null;
    if (!urls || !urls.length || urls.length > 24 || urls.some((u) => typeof u !== "string")) return { ok: false, error: "Photos are malformed." };
    const current = new Set(ctx.currentPhotos);
    for (const u of urls as string[]) if (!current.has(u) && !ctx.isOwnPhoto(u)) return { ok: false, error: "A photo isn't one of yours." };
    const originals: Record<string, string> = {};
    for (const [k, v] of Object.entries((ph!.originals as Record<string, unknown> | undefined) ?? {})) {
      if (typeof v === "string" && (urls as string[]).includes(k) && current.has(v)) originals[k] = v;
    }
    out.photos = { urls: urls as string[], ...(Object.keys(originals).length ? { originals } : {}) };
  }
  if (!Object.keys(out).length) return { ok: false, error: "Tick at least one change." };
  return { ok: true, changes: out };
}

/** The draft as it will be after the ticked changes (in memory; used to build what eBay gets). */
export function composeDraft<T extends Record<string, unknown>>(draft: T, c: RefreshChanges): T {
  const next: Record<string, unknown> = { ...draft };
  if (c.title !== undefined) next.title = c.title;
  if (c.description !== undefined) next.description = c.description;
  if (c.specifics || c.measurements || c.category) {
    const stored = (draft.item_specifics && typeof draft.item_specifics === "object" ? draft.item_specifics : {}) as Record<string, unknown>;
    next.item_specifics = {
      ...stored,
      ...(c.specifics ? { aspects: c.specifics } : {}),
      ...(c.measurements ? { measurements: c.measurements } : {}),
      ...(c.category ? { categoryId: c.category.id, categoryPath: c.category.path, categoryNeedsReview: false } : {}),
    };
  }
  if (c.brandSize) {
    if (c.brandSize.brand) next.brand = c.brandSize.brand;
    if (c.brandSize.size) next.size = c.brandSize.size;
    // The item's own brand/size drive eBay's Brand/Size: drop stale saved ones ("Unbranded").
    const stored = (next.item_specifics && typeof next.item_specifics === "object" ? next.item_specifics : null) as Record<string, unknown> | null;
    const aspects = stored && stored.aspects && typeof stored.aspects === "object" ? { ...(stored.aspects as Record<string, unknown>) } : null;
    if (stored && aspects) {
      if (c.brandSize.brand) delete aspects["Brand"];
      if (c.brandSize.size) delete aspects["Size"];
      next.item_specifics = { ...stored, aspects };
    }
  }
  if (c.package) next.package_override = c.package;
  if (c.storeCategory) { next.store_category_id = c.storeCategory.id; next.store_category_name = c.storeCategory.name; }
  if (c.price !== undefined) next.suggested_price = c.price;
  if (c.photos) {
    next.photo_urls = c.photos.urls;
    next.thumbnail_url = c.photos.urls[0] ?? null;
    if (c.photos.originals) next.photo_originals = { ...((draft.photo_originals as Record<string, string> | null) ?? {}), ...c.photos.originals };
  }
  return next as T;
}

/** The database update for the ticked changes (same columns composeDraft touches). */
export function draftPatch(composed: Record<string, unknown>, c: RefreshChanges): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (c.title !== undefined) p.title = composed.title;
  if (c.description !== undefined) p.description = composed.description;
  if (c.specifics || c.measurements || c.category || c.brandSize) p.item_specifics = composed.item_specifics;
  if (c.brandSize?.brand) p.brand = composed.brand;
  if (c.brandSize?.size) p.size = composed.size;
  if (c.package) p.package_override = composed.package_override;
  if (c.storeCategory) { p.store_category_id = composed.store_category_id; p.store_category_name = composed.store_category_name; }
  if (c.price !== undefined) p.suggested_price = composed.suggested_price;
  if (c.photos) {
    p.photo_urls = composed.photo_urls;
    p.thumbnail_url = composed.thumbnail_url;
    if (c.photos.originals) p.photo_originals = composed.photo_originals;
  }
  return p;
}

export interface BuiltParts {
  title: string;
  descriptionHtml: string;
  aspects: Record<string, string[]>;
  conditionDescription: string | null;
  package: { weightOz: number; lengthIn: number; widthIn: number; heightIn: number; packageType?: string } | null;
  pictureUrls: string[];
  categoryId?: string;
  bestOffer?: { enabled: boolean; autoDecline?: number; autoAccept?: number } | null;
}

/**
 * Only the ticked fields go to eBay (ReviseFixedPriceItem changes what it's
 * given and keeps the rest): item number, watchers, sales, quantity and
 * policies are never sent; price (and the offer floor that must stay under
 * it) only when the price was ticked.
 */
export function reviseFields(c: RefreshChanges, built: BuiltParts, live: { conditionId: number | null; specifics?: Record<string, string[]> }): {
  title: string; descriptionHtml: string; aspects?: Record<string, string[]>; conditionId?: number; conditionDescription?: string;
  package?: BuiltParts["package"]; storeCategoryId?: string; categoryId?: string; pictureUrls?: string[]; price?: number; bestOffer?: BuiltParts["bestOffer"];
} {
  const out: ReturnType<typeof reviseFields> = { title: "", descriptionHtml: "" };
  if (c.title !== undefined) out.title = built.title;
  // Measurements and specifics show in the description too.
  if (c.description !== undefined || c.measurements) out.descriptionHtml = built.descriptionHtml;
  if (c.specifics || c.category) out.aspects = built.aspects;
  else if (c.brandSize) {
    // Brand/size alone: eBay's current specifics with only Brand/Size replaced.
    const a: Record<string, string[]> = { ...(live.specifics ?? {}) };
    if (c.brandSize.brand && built.aspects["Brand"]?.length) a["Brand"] = built.aspects["Brand"];
    if (c.brandSize.size && built.aspects["Size"]?.length) a["Size"] = built.aspects["Size"];
    out.aspects = a;
  }
  if (c.condition && live.conditionId && live.conditionId >= 2000 && built.conditionDescription) {
    out.conditionId = live.conditionId;
    out.conditionDescription = built.conditionDescription;
  }
  if (c.package && built.package) out.package = built.package;
  if (c.storeCategory) out.storeCategoryId = c.storeCategory.id;
  if (c.category) out.categoryId = c.category.id;
  if (c.photos && built.pictureUrls.length) out.pictureUrls = built.pictureUrls;
  if (c.price !== undefined) { out.price = c.price; out.bestOffer = built.bestOffer ?? undefined; }
  return out;
}

/** Nothing in the request would change the live listing (a retry after a lost answer). */
export function nothingToSend(fields: ReturnType<typeof reviseFields>, live: { title: string; descriptionHtml: string }): boolean {
  const extra = Object.keys(fields).filter((k) => k !== "title" && k !== "descriptionHtml" && (fields as Record<string, unknown>)[k] !== undefined);
  if (extra.length) return false;
  const titleSame = !fields.title || fields.title === live.title;
  const descSame = !fields.descriptionHtml || sameHtml(fields.descriptionHtml, live.descriptionHtml);
  return titleSame && descSame;
}

// ---- Round 5: "Add measurements" fix list (Dec 11, 2026) ----

export interface MeasureRow extends FixRow {
  item_type: string | null;
  description: string | null;
}

const MEASURE_WORDS = /\b(pit|armpit|p2p|chest|length|waist|inseam|rise|shoulders?)\b[^0-9<]{0,20}\d{1,2}(\.\d+)?/i;

/** Does the item already show measurements (saved, or written in its description, plain or HTML)? */
export function hasMeasurements(r: { item_specifics?: unknown; description?: string | null }): boolean {
  const st = r.item_specifics && typeof r.item_specifics === "object" ? (r.item_specifics as { measurements?: unknown }).measurements : null;
  if (Array.isArray(st) && st.length) return true;
  const text = (r.description ?? "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ");
  return MEASURE_WORDS.test(text);
}

/** Live clothing (tops, dresses, bottoms) with no measurements anywhere, most valuable first then oldest. Items marked "no tag"/skipped stay in; nothing is pre-filtered by tags. */
export function measureCandidates(rows: MeasureRow[], allowed: (itemType: string | null, title: string | null) => boolean): Array<Candidate & { missing: Array<"measurements">; price: number | null }> {
  return rows
    .filter((r) => !!r.ebay_listing_id && !r.sold_at && allowed(r.item_type, r.title) && !hasMeasurements(r))
    .map((r) => { const p = Number(r.suggested_price); return { r, price: Number.isFinite(p) && p > 0 ? p : null }; })
    .sort((a, b) => (b.price ?? 0) - (a.price ?? 0) || (Date.parse(a.r.ebay_listed_at ?? "") || 0) - (Date.parse(b.r.ebay_listed_at ?? "") || 0))
    .map(({ r, price }) => ({
      id: r.id, sku: r.custom_sku, title: r.title ?? "", thumbnail: r.thumbnail_url, listingId: String(r.ebay_listing_id),
      listedAt: r.ebay_listed_at, imported: isImported(r), selectedByDefault: true, missing: ["measurements" as const], price,
    }));
}

/** The seller said this item has no tag: leave it out of the brand & size fix list. */
export function markedNoTag(itemSpecifics: unknown): boolean {
  return !!itemSpecifics && typeof itemSpecifics === "object" && (itemSpecifics as { noTag?: unknown }).noTag === true;
}
