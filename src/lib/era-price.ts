// "Vintage 90s ones like it ask $24 to $60" on the review card, looked up
// once the seller has said the item is vintage (Dec 29, 2026). The first
// price was found before anyone knew its age: the three biggest price
// changes in the Dec 27 batch (30 -> 250, 28 -> 98, 70 -> 100) were all
// items whose era the seller added. A suggestion only: the price changes
// when the seller taps it. Browser-safe.
import { apiFetch } from "@/lib/api";
import type { CompSummary } from "@/lib/comp-weighting";

/** Fewer than this many look-alikes for sale = say nothing. */
export const ERA_COMPS_MIN = 5;

export interface EraPrice { low: number; typical: number; high: number; used: number }

/** null = not enough to go by. */
export function eraPriceFrom(s: Pick<CompSummary, "low" | "typical" | "high" | "used" | "confidence"> | null | undefined): EraPrice | null {
  if (!s || s.used < ERA_COMPS_MIN || s.confidence === "low" || !(s.typical > 0)) return null;
  return { low: s.low, typical: s.typical, high: s.high, used: s.used };
}

export async function fetchEraPrice(item: { draftId: string; title: string; brand?: string | null; size?: string | null; condition?: string | null }): Promise<EraPrice | null> {
  try {
    const r = await apiFetch<{ summary?: CompSummary | null }>("/api/pricing/comps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftId: item.draftId, title: item.title, brand: item.brand, size: item.size, condition: item.condition, useImage: false, era: true }),
      timeoutMs: 15_000,
    });
    return eraPriceFrom(r.summary);
  } catch {
    return null; // a price hint is never worth an error on the card
  }
}
