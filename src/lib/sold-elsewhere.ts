// Plan item 24: "Sold on another site". Pure validation + tested.
export const SOLD_ELSEWHERE_PLACES = ["poshmark", "mercari", "depop", "etsy", "in_person", "other"] as const;
export type SoldElsewherePlace = (typeof SOLD_ELSEWHERE_PLACES)[number];
export const SOLD_ELSEWHERE_LABEL: Record<SoldElsewherePlace, string> = {
  poshmark: "Poshmark", mercari: "Mercari", depop: "Depop", etsy: "Etsy", in_person: "In person", other: "Somewhere else",
};

export function parseSoldElsewhere(b: unknown): { ok: true; place: SoldElsewherePlace; price: number | null } | { ok: false; error: string } {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  if (!SOLD_ELSEWHERE_PLACES.includes(o.place as SoldElsewherePlace)) return { ok: false, error: "Pick where it sold." };
  let price: number | null = null;
  if (o.price !== undefined && o.price !== null && o.price !== "") {
    const p = Number(o.price);
    if (!Number.isFinite(p) || p < 0 || p > 100_000) return { ok: false, error: "Check the price." };
    price = Math.round(p * 100) / 100;
  }
  return { ok: true, place: o.place as SoldElsewherePlace, price };
}

/** eBay EndItem answers that mean the listing is already gone. */
export const ALREADY_ENDED = /invalid item|already ended|cannot be ended|not found|does not exist/i;
