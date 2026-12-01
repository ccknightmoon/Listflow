// Duplicate catcher (release/v3): warns when a new item looks like one already
// in Listflow (draft, live or sold) — same picture (perceptual hash of the
// cover, drafts.photo_hash) and/or same title + brand + size. Only a warning:
// the seller can always "List anyway".
import { hammingHex } from "@/lib/photo-enhance";

export interface DupCandidate {
  title?: string | null;
  brand?: string | null;
  size?: string | null;
  photoHash?: string | null;
}

export interface DupRow {
  id: string;
  title: string | null;
  brand: string | null;
  size: string | null;
  photo_hash: string | null;
  ebay_listing_id: string | null;
  sold_at: string | null;
  custom_sku: string | null;
  thumbnail_url: string | null;
}

export interface DupMatch {
  id: string;
  title: string;
  sku: string | null;
  thumbnail: string | null;
  where: "draft" | "live" | "sold";
  reason: string;
  score: number;
}

/** Photos this close (bits of 64) are treated as the same picture. */
export const SAME_PHOTO_BITS = 6;
export const SIMILAR_PHOTO_BITS = 12;
/** Matches at or above this score stop "List" until the seller taps "List anyway"; weaker ones only warn. */
export const STRONG_DUPLICATE = 0.85;

const STOP = new Set(["the", "a", "an", "and", "of", "with", "for", "mens", "men's", "womens", "women's", "size", "vintage", "vtg", "t-shirt", "tee", "shirt"]);
export function titleTokens(t: string | null | undefined): Set<string> {
  return new Set(
    (t ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

export function titleSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const A = titleTokens(a), B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const sameText = (a: string | null | undefined, b: string | null | undefined) => !!norm(a) && norm(a) === norm(b);

/** Best matches first (max 3). `excludeId` = the item itself. */
export function findDuplicates(c: DupCandidate, rows: DupRow[], excludeId?: string | null): DupMatch[] {
  const out: DupMatch[] = [];
  for (const r of rows) {
    if (r.id === excludeId) continue;
    const bits = c.photoHash && r.photo_hash ? hammingHex(c.photoHash, r.photo_hash) : 64;
    const sim = titleSimilarity(c.title, r.title);
    const brand = sameText(c.brand, r.brand);
    const size = sameText(c.size, r.size);
    let score = 0;
    let reason = "";
    if (bits <= SAME_PHOTO_BITS) {
      score = 1 - bits / 64;
      reason = "same photo";
    } else if (bits <= SIMILAR_PHOTO_BITS && (brand || sim >= 0.5)) {
      score = 0.85;
      reason = "very similar photo";
    } else if (brand && size && sim >= 0.6) {
      score = 0.6 + sim * 0.3;
      reason = "same brand, size and title";
    } else if (sim >= 0.85 && (brand || size)) {
      score = 0.6;
      reason = "almost the same title";
    }
    if (!score) continue;
    out.push({
      id: r.id,
      title: r.title || "Untitled",
      sku: r.custom_sku,
      thumbnail: r.thumbnail_url,
      where: r.sold_at ? "sold" : r.ebay_listing_id ? "live" : "draft",
      reason,
      score: Math.round(score * 100) / 100,
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

export function duplicateMessage(m: DupMatch): string {
  const where = m.where === "live" ? "live on eBay" : m.where === "sold" ? "already sold" : "a draft";
  return `Looks like ${m.sku ? `SKU ${m.sku}` : `“${m.title}”`} (${where}): ${m.reason}.`;
}
