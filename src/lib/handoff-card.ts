// Items the server finished while the batch page was in the background come
// back as normal review cards (Sel, Dec 14, 2026), not a "Done on the server"
// line. Pure: turns the finished job into what the page sets for item i.
import type { AiResult } from "@/lib/ai-result";
import type { HandoffCardData } from "@/lib/jobs/client";

export interface HandoffCard {
  draftId: string;
  result: AiResult;
  /** The item's photo indices in the server's order (AI cover first), or null to keep the page's order. */
  order: number[] | null;
  price: string | null;
  floor: string | null;
  sku: string | null;
  cost: string | null;
  storeCategory: { id: string; name: string } | null;
}

/**
 * null = can't show it as a normal card (an older job without the card data,
 * or one that's being listed automatically): the page keeps the
 * "Done on the server · Open it" line for it.
 */
export function handoffCard(
  job: { draft_id: string | null; result: { price?: number; floor?: number | null; sku?: string | null; tagPhoto?: string; card?: HandoffCardData; autoList?: { scheduled?: boolean } | null } | null },
  group: number[],
  urlOf: (photoIdx: number) => string | undefined,
): HandoffCard | null {
  const r = job.result;
  const a = r?.card?.analysis;
  if (!job.draft_id || !r || !a || typeof a !== "object") return null;
  if (r.autoList?.scheduled) return null;
  const card = r.card!;
  const result = { ...(a as unknown as AiResult), ...(card.pricing ? { pricing: card.pricing } : {}) } as AiResult;
  const byUrl = new Map<string, number>();
  for (const idx of group) {
    const u = urlOf(idx);
    if (u) byUrl.set(u, idx);
  }
  // The tag photo, as this page's own photo number.
  const tag = r.tagPhoto ? byUrl.get(r.tagPhoto) : undefined;
  if (tag !== undefined) result.tagPhotoId = tag;
  // Server photo order -> this page's photo numbers (only when every photo maps).
  let order: number[] | null = null;
  if (Array.isArray(card.photoOrder) && card.photoOrder.length === group.length) {
    const mapped = card.photoOrder.map((u) => byUrl.get(u));
    if (mapped.every((x): x is number => typeof x === "number") && new Set(mapped).size === group.length) order = mapped as number[];
  }
  const money = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? String(n) : null);
  return {
    draftId: job.draft_id,
    result,
    order,
    price: money(r.price),
    floor: money(r.floor),
    sku: typeof r.sku === "string" && r.sku ? r.sku : null,
    cost: money(card.cost),
    storeCategory: card.storeCategory && card.storeCategory.id ? card.storeCategory : null,
  };
}
