// Buy or skip (advisor idea 7): a rag-house helper. Pure.
// "I found a <brand> <kind>: is it worth buying?" Answered ONLY from the
// seller's own sales and own live listings (eBay API License 9.5: eBay
// content isn't used to suggest prices). Sell-through = how many like it
// sold vs. how many like it are still sitting.
import { ownSalesSummary, similarity, MIN_SCORE, type OwnSale, type OwnSummary } from "@/lib/own-sales-pricing";

export interface BuyQuery { brand: string; kind: string; words: string }
export interface LiveItem { title: string; brand: string | null; itemType: string | null; price: number; listedAt: string | null }

export interface BuyAnswer {
  verdict: "buy" | "maybe" | "skip" | "unknown";
  headline: string;
  reasons: string[];
  sold: OwnSummary | null;
  liveSimilar: number;
  liveAvgDays: number | null;
  sellThrough: number | null;
}

/** Thresholds (Sel sources at under ~$5 an item). */
export const BUY_MIN_MEDIAN = 15;
export const SKIP_MAX_MEDIAN = 10;
export const BUY_MAX_DAYS = 60;

const clean = (s: unknown, max = 60) => (typeof s === "string" ? s.replace(/<[^>]*>/g, "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const usd = (x: number) => `$${x.toFixed(x % 1 ? 2 : 0)}`;
const singular = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "").replace(/(es|s)$/, "");

export function parseBuyQuery(o: unknown): BuyQuery | null {
  const b = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  const q = { brand: clean(b.brand), kind: clean(b.kind), words: clean(b.words, 120) };
  return q.brand || q.kind || q.words ? q : null;
}

/** The seller's own item-type spelling for a typed kind ("hoodie" -> "Hoodies"), else the typed kind. */
const KIND_ALIASES: Record<string, string> = { tee: "tshirt", t: "tshirt", shirt: "tshirt", sweatshirt: "hoodie", jean: "jean", coat: "coatsjacket", jacket: "coatsjacket" };

export function matchItemType(kind: string, known: Array<string | null>): string {
  const raw = singular(kind);
  const k = KIND_ALIASES[raw] && known.some((t) => t && singular(t).includes(KIND_ALIASES[raw])) ? KIND_ALIASES[raw] : raw;
  if (!k) return "";
  for (const t of known) if (t && singular(t) === k) return t;
  for (const t of known) if (t && (singular(t).includes(k) || k.includes(singular(t))) && singular(t).length >= 3) return t;
  return kind;
}

export function buyOrSkip(q: BuyQuery, sales: OwnSale[], live: LiveItem[], now = Date.now()): BuyAnswer {
  const itemType = matchItemType(q.kind, [...sales.map((s) => s.itemType), ...live.map((l) => l.itemType)]);
  const oq = { title: [q.brand, q.kind, q.words].filter(Boolean).join(" "), brand: q.brand, itemType, size: "" };
  const sold = ownSalesSummary(oq, sales, 5);
  const liveHits = live.filter((l) => similarity(oq, { listingId: "", title: l.title, price: l.price, soldAt: "", listedAt: l.listedAt, brand: l.brand, itemType: l.itemType, size: null }) >= MIN_SCORE);
  const ages = liveHits.map((l) => (l.listedAt ? (now - Date.parse(l.listedAt)) / 86_400_000 : NaN)).filter((d) => Number.isFinite(d) && d >= 0);
  const liveAvgDays = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : null;
  const n = sold?.count ?? 0;
  const sellThrough = n + liveHits.length ? Math.round((n / (n + liveHits.length)) * 100) / 100 : null;
  const reasons: string[] = [];
  if (sold) reasons.push(`You sold ${n} like this for ${usd(sold.low)}–${usd(sold.high)} (middle ${usd(sold.median)})${sold.avgDaysToSell !== null ? `, in about ${sold.avgDaysToSell} days` : ""}.`);
  if (liveHits.length) reasons.push(`${liveHits.length} like it ${liveHits.length === 1 ? "is" : "are"} still live${liveAvgDays !== null ? `, up ${liveAvgDays} days on average` : ""}.`);
  const base = { sold, liveSimilar: liveHits.length, liveAvgDays, sellThrough, reasons };

  if (!sold) {
    if (liveHits.length >= 3) return { ...base, verdict: "skip", headline: `Skip: ${liveHits.length} like this are listed and none has sold.` };
    return { ...base, verdict: "unknown", headline: "Not enough of your own sales to say. Your call.", reasons: reasons.length ? reasons : ["You haven't sold anything like this yet."] };
  }
  const slow = sold.avgDaysToSell !== null && sold.avgDaysToSell > BUY_MAX_DAYS;
  if (sold.median < SKIP_MAX_MEDIAN || (sellThrough !== null && sellThrough < 0.15)) {
    return { ...base, verdict: "skip", headline: sold.median < SKIP_MAX_MEDIAN ? `Skip: these sell for only about ${usd(sold.median)}.` : "Skip: most like this are still sitting unsold." };
  }
  if (sold.median >= BUY_MIN_MEDIAN && !slow && (sellThrough === null || sellThrough >= 0.3)) {
    return { ...base, verdict: "buy", headline: `Buy: these sell for about ${usd(sold.median)}${sold.avgDaysToSell !== null ? ` in ~${sold.avgDaysToSell} days` : ""}.` };
  }
  return { ...base, verdict: "maybe", headline: slow ? `Maybe: they sell (about ${usd(sold.median)}) but slowly.` : `Maybe: they sell for about ${usd(sold.median)}. Buy it cheap.` };
}

/** Vision prompt for a photo of a find (tag or garment). */
export const BUY_PHOTO_PROMPT = `This is a photo of a clothing item at a thrift sorting table, maybe its tag. Return JSON only: {"brand": brand name or "" if not readable, "kind": one or two words for the garment type like "t-shirt", "hoodie", "jacket", "jeans", "words": up to 6 words that would be in an eBay title (print, team, theme, material, era), no sizes}.`;

export function parsePhotoRead(raw: unknown): BuyQuery | null {
  return parseBuyQuery(raw);
}
