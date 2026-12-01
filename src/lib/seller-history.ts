// "AI learns your history" (release/v3, Settings → AI → off by default):
// the seller's own past listings of the same brand / item type are given to
// the AI fill as a short context block (≤5 examples, ≤700 chars — cheap),
// and the card gets a hint ("You've listed 4 Nike hoodies, typical $32").
// Facts still come only from the photos; history only helps choose between
// values the photos already support and matches the seller's wording.
// "Learn my fixes" (learned-fixes.ts) keeps handling repeated corrections.

export interface HistoryRow {
  title: string | null;
  brand: string | null;
  item_type: string | null;
  suggested_price: number | null;
  sold_at: string | null;
  ebay_listing_id: string | null;
  item_specifics: Record<string, unknown> | null;
}

export interface HistoryContext {
  count: number;
  soldCount: number;
  typicalPrice: number | null;
  examples: Array<{ title: string; price: number | null; sold: boolean }>;
  /** Aspect values this seller used on at least 60% of 3+ similar items. */
  usual: Record<string, string>;
  promptBlock: string;
}

export type HistoryLookup = (q: { brand?: string | null; itemType?: string | null }) => HistoryContext | null;

export const MAX_EXAMPLES = 5;
export const MAX_BLOCK = 700;
const USUAL_KEYS = ["Department", "Fit", "Sleeve Length", "Neckline", "Style", "Material", "Size Type"];

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 100) / 100;
};

/** rows newest first. Only items the seller actually listed or sold count (not raw AI drafts). */
export function historyFor(rows: HistoryRow[], q: { brand?: string | null; itemType?: string | null }): HistoryContext | null {
  const brand = norm(q.brand);
  const type = norm(q.itemType);
  if ((!brand || brand === "unbranded") && !type) return null;
  const done = rows.filter((r) => r.ebay_listing_id || r.sold_at);
  let match = done.filter((r) => brand && brand !== "unbranded" && norm(r.brand) === brand && (!type || norm(r.item_type) === type));
  if (match.length < 2 && brand && brand !== "unbranded") match = done.filter((r) => norm(r.brand) === brand);
  if (match.length < 2 && type) match = done.filter((r) => norm(r.item_type) === type);
  if (!match.length) return null;
  const sold = match.filter((r) => r.sold_at && typeof r.suggested_price === "number");
  const priced = (sold.length >= 2 ? sold : match).map((r) => r.suggested_price).filter((p): p is number => typeof p === "number" && p > 0);
  const examples = match.slice(0, MAX_EXAMPLES).map((r) => ({ title: (r.title ?? "").slice(0, 80), price: r.suggested_price ?? null, sold: !!r.sold_at }));
  const usual: Record<string, string> = {};
  if (match.length >= 3) {
    for (const k of USUAL_KEYS) {
      const counts = new Map<string, number>();
      for (const r of match) {
        const v = (r.item_specifics?.[k] as unknown);
        const val = Array.isArray(v) ? v[0] : v;
        if (typeof val === "string" && val.trim()) counts.set(val.trim(), (counts.get(val.trim()) ?? 0) + 1);
      }
      for (const [v, c] of counts) if (c >= 3 && c / match.length >= 0.6) usual[k] = v;
    }
  }
  const lines = examples.map((e) => `- ${e.title}${e.price ? ` — $${e.price.toFixed(2)}${e.sold ? " (sold)" : ""}` : ""}`);
  const usualLine = Object.keys(usual).length ? `Usually: ${Object.entries(usual).map(([k, v]) => `${k}=${v}`).join(", ")}` : "";
  let block = ["SELLER'S OWN PAST LISTINGS (same brand/type) — wording/style reference only; facts must come from THIS item's photos:", ...lines, usualLine].filter(Boolean).join("\n");
  if (block.length > MAX_BLOCK) block = `${block.slice(0, MAX_BLOCK - 1)}…`;
  return { count: match.length, soldCount: sold.length, typicalPrice: median(priced), examples, usual, promptBlock: block };
}

export function historyHintText(h: Pick<HistoryContext, "count" | "soldCount" | "typicalPrice">): string {
  const what = h.soldCount ? `${h.count} like this before (${h.soldCount} sold)` : `${h.count} like this before`;
  return `You've listed ${what}${h.typicalPrice ? `, typical $${h.typicalPrice.toFixed(2)}` : ""}.`;
}
