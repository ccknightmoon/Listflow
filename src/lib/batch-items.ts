// The items of one batch for the Batches screen (Dec 16, Sel: "when I click
// on it, it doesn't show anything"): SKU, title, picture and where it stands,
// lowest SKU first. Pure, tested.
import { inSkuOrder } from "@/lib/sku-order";

export interface BatchItemRow {
  id: string;
  custom_sku: string | null;
  title: string | null;
  thumbnail_url: string | null;
  ebay_listing_id: string | null;
  ebay_scheduled_for?: string | null;
}

export interface BatchItem {
  draftId: string;
  sku: string | null;
  title: string;
  thumbnail: string | null;
  status: "listed" | "scheduled" | "sold" | "ended" | "draft";
  /** Title/picture/status read from eBay just now (false = Listflow's copy). */
  live?: boolean;
  url: string | null;
}

export function batchItems(rows: BatchItemRow[]): BatchItem[] {
  const items = rows.map((r): BatchItem => ({
    draftId: r.id,
    sku: r.custom_sku?.trim() || null,
    title: r.title?.trim() || "Untitled",
    thumbnail: r.thumbnail_url ?? null,
    status: r.ebay_listing_id ? "listed" : r.ebay_scheduled_for ? "scheduled" : "draft",
    url: r.ebay_listing_id ? `https://www.ebay.com/itm/${r.ebay_listing_id}` : null,
  }));
  return inSkuOrder(items.map((_, i) => i), (i) => items[i].sku).map((i) => items[i]);
}

/** Draft ids a saved in-app batch made (its draftIds map). */
export function sessionDraftIds(state: unknown): string[] {
  const ids = (state as { draftIds?: Record<string, unknown> } | null)?.draftIds;
  if (!ids || typeof ids !== "object") return [];
  return [...new Set(Object.values(ids).filter((x): x is string => typeof x === "string" && x.length > 0))];
}

/** What eBay shows for a listed item, just read (GetItem). */
export interface LiveFace {
  title: string;
  pictures: string[];
  status: string;
  quantitySold: number;
  startTime: string | null;
}

/** The item as it's live on eBay right now (Dec 16, Sel: "only what is actually listed and how it's exactly listed"). */
export function withLive(item: BatchItem, live: LiveFace, now = Date.now()): BatchItem {
  const ended = live.status === "Completed" || live.status === "Ended";
  const notStarted = !ended && !!live.startTime && Date.parse(live.startTime) > now;
  return {
    ...item,
    title: live.title?.trim() || item.title,
    thumbnail: live.pictures[0] ?? item.thumbnail,
    status: ended ? (live.quantitySold > 0 ? "sold" : "ended") : notStarted ? "scheduled" : "listed",
    live: true,
  };
}
