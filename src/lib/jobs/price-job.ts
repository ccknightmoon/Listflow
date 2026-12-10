// Bulk price changes on the server queue (Dec 2026): one "price" job per
// listing, so a 500-item price drop keeps going with the phone locked or the
// app closed. Same rules as /api/ebay/update-price: never under eBay's
// minimum, the item's cost, the per-item minimum the sheet sent, or (bulk)
// the Best Offer floor.
import type { Job, Outcome } from "./types";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { MIN_PRICE, priceFloor } from "@/lib/price-floor";
import { floorForNewPrice, floorFromPercent } from "@/lib/price-autopilot";
import { OFFER_FLOOR_ERROR } from "@/lib/offer-floor-error";

export interface PriceJobInput {
  listingId: string;
  to: number;
  from: number | null;
  draftId: string | null;
  minPrice: number | null;
  keepAboveOfferFloor: boolean;
  title: string;
  thumbnail: string | null;
}

export interface DraftPriceInfo { costBasis: number | null; offerFloor: number | null; sku: string | null }

export interface PriceJobDeps {
  ebayConnection(userId: string): Promise<EbayConnectionContext | null>;
  draftPriceInfo(userId: string, draftId: string): Promise<DraftPriceInfo | null>;
  revisePrice(connection: EbayConnectionContext, listingId: string, price: number, sku: string | null): Promise<{ ok: boolean; error?: string }>;
  /** Keeps the Listflow draft's price in step (best-effort). */
  /** floor: undefined = leave it; a number or null = set it (null = no Best Offer). */
  savePrice(userId: string, draftId: string, price: number, floor?: number | null): Promise<unknown>;
  /** Save only the Best Offer floor (eBay took a new floor, but not the price). */
  saveFloor?(userId: string, draftId: string, floor: number | null): Promise<unknown>;
  /** Puts a moved Best Offer floor on eBay (best-effort; absent = skip). */
  reviseFloor?(connection: EbayConnectionContext, listingId: string, floor: number | null): Promise<boolean>;
  /** After a raise: keep eBay's auto-accept at the same share of the price (best-effort; absent = skip). */
  afterRaise?(connection: EbayConnectionContext, listingId: string, from: number, to: number): Promise<unknown>;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const cents = (n: number) => Math.round(n * 100);

export function priceJobInput(input: Record<string, unknown>): PriceJobInput | null {
  const listingId = typeof input.listingId === "string" ? input.listingId : "";
  const to = num(input.to);
  if (!/^\d{9,15}$/.test(listingId) || to == null) return null;
  return {
    listingId,
    to,
    from: num(input.from),
    draftId: typeof input.draftId === "string" && input.draftId ? input.draftId : null,
    minPrice: num(input.minPrice),
    keepAboveOfferFloor: input.keepAboveOfferFloor === true,
    title: typeof input.title === "string" ? input.title.slice(0, 200) : "",
    thumbnail: typeof input.thumbnail === "string" ? input.thumbnail.slice(0, 1000) : null,
  };
}

/** Why this price can't be used, or null when it's fine. */
export function priceProblem(p: Pick<PriceJobInput, "to" | "minPrice" | "keepAboveOfferFloor">, info: DraftPriceInfo | null): string | null {
  if (cents(p.to) < cents(MIN_PRICE)) return `eBay's minimum price is $${MIN_PRICE.toFixed(2)}.`;
  const floor = priceFloor(info?.costBasis ?? null);
  if (info?.costBasis && cents(p.to) < cents(floor)) return `Price can't go below what you paid ($${floor.toFixed(2)}).`;
  if (p.minPrice != null && cents(p.to) < cents(p.minPrice)) return `Price can't go below your minimum ($${p.minPrice.toFixed(2)}).`;
  if (p.keepAboveOfferFloor && info?.offerFloor != null && cents(p.to) <= cents(info.offerFloor)) return `Price must stay above your Best Offer floor ($${info.offerFloor.toFixed(2)}).`;
  return null;
}

const isRate = (msg: string) => /rate limit|\b429\b|too many requests|call usage|usage limit|(?:error|code)\s*:?\s*518\b/i.test(msg);
const isTransient = (msg: string) => /fetch failed|network|timed? ?out|ECONN|ETIMEDOUT|socket hang up|\b50[0-4]\b|temporarily|system error|internal error/i.test(msg);

export async function processPrice(job: Job, deps: PriceJobDeps): Promise<Outcome> {
  const p = priceJobInput(job.input);
  if (!p) return { type: "dead", error: "This price change is missing its listing or price." };
  const shown = { title: p.title, thumbnail: p.thumbnail, from: p.from, to: p.to, listingId: p.listingId };
  const connection = await deps.ebayConnection(job.user_id).catch(() => null);
  if (!connection) return { type: "dead", error: "eBay isn't connected. Connect it in Settings, then retry.", result: shown };
  const info = p.draftId ? await deps.draftPriceInfo(job.user_id, p.draftId).catch(() => null) : null;
  const problem = priceProblem(p, info);
  if (problem) return { type: "dead", error: problem, result: shown };

  // A floor at or above the new price would auto-decline every offer and can
  // make eBay refuse the price drop: move it first (it's under the old price too).
  let floor = p.draftId && info?.offerFloor != null && cents(info.offerFloor) >= cents(p.to) ? floorForNewPrice(p.to, p.from ?? null, info.offerFloor, info.costBasis) : undefined;
  let floorMoved = floor !== undefined && deps.reviseFloor ? (await deps.reviseFloor(connection, p.listingId, floor).catch(() => false)) === true : false;
  let r: { ok: boolean; error?: string };
  try {
    r = await deps.revisePrice(connection, p.listingId, p.to, info?.sku ?? null);
    // A listing made in the eBay app can carry a floor Listflow never saw:
    // eBay refuses the drop because of it. Set a floor of 80% of the new price, then retry once.
    if (!r.ok && !floorMoved && deps.reviseFloor && OFFER_FLOOR_ERROR.test(r.error ?? "")) {
      const f2 = floorFromPercent(p.to, 80, info?.costBasis ?? null);
      // null would switch Best Offer off on eBay: never do that silently.
      if (f2 != null && (await deps.reviseFloor(connection, p.listingId, f2).catch(() => false)) === true) {
        floor = f2;
        floorMoved = true;
        r = await deps.revisePrice(connection, p.listingId, p.to, info?.sku ?? null);
      }
    }
  } catch (e) {
    const msg = (e as Error)?.message || "Couldn't reach eBay.";
    return { type: "retry", error: msg, rateLimited: isRate(msg) || !!(e as { isRateLimit?: boolean })?.isRateLimit };
  }
  if (r.ok) {
    if (deps.afterRaise && p.from != null && cents(p.to) > cents(p.from)) await deps.afterRaise(connection, p.listingId, p.from, p.to).catch(() => null);
    if (p.draftId) {
      // The draft keeps eBay's floor: the moved one only if eBay took it.
      await deps.savePrice(job.user_id, p.draftId, p.to, floorMoved ? floor : undefined).catch(() => null);
    }
    return { type: "done", result: shown };
  }
  // eBay took the new floor but not the price: the draft follows eBay's floor.
  if (floorMoved && p.draftId && floor !== undefined && deps.saveFloor) await deps.saveFloor(job.user_id, p.draftId, floor).catch(() => null);
  const error = r.error || "eBay didn't accept the price.";
  // eBay busy / limits / network: try again later. Anything else is about the
  // listing itself (retrying won't change it): straight to "needs a look".
  if (isRate(error)) return { type: "retry", error, rateLimited: true };
  if (isTransient(error)) return { type: "retry", error };
  return { type: "dead", error, result: shown };
}
