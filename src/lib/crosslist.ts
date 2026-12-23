// Safe cross-listing helpers (Phase 3): copy-ready text + a fee-aware price
// for Poshmark, Mercari, Depop and Etsy. Listflow NEVER posts to those sites (no
// bots, no browser automation -- Poshmark forbids it and it risks the
// account). Sel pastes the text and uploads the photos himself.
//
// Fee baselines (Nov 2026; they change -- check each site before relying
// on them): Poshmark $2.95 under $15, else 20%. Mercari ~10% of the total.
// Depop ~3.3% + $0.45 payment processing. Etsy (US): 6.5% transaction +
// 3% + $0.25 payment processing + $0.20 listing fee.

/**
 * Cross-listing is paused (Sel: not now): the draft editor hides it, except
 * for an item already marked as listed somewhere else, so it can still be
 * unticked. The take-down reminders after a sale keep working.
 */
export const CROSSLIST_PAUSED = true;
export function showCrossList(listedOn: readonly Platform[] | undefined, paused: boolean = CROSSLIST_PAUSED): boolean {
  return !paused || (listedOn?.length ?? 0) > 0;
}

export type Platform = "poshmark" | "mercari" | "depop" | "etsy";
export const PLATFORMS: Platform[] = ["poshmark", "mercari", "depop", "etsy"];

export const PLATFORM_INFO: Record<Platform, { name: string; titleMax: number; descMax: number; sellUrl: string; feeNote: string }> = {
  poshmark: { name: "Poshmark", titleMax: 80, descMax: 1500, sellUrl: "https://poshmark.com/create-listing", feeNote: "$2.95 under $15, else 20%" },
  mercari: { name: "Mercari", titleMax: 80, descMax: 1000, sellUrl: "https://www.mercari.com/sell/", feeNote: "about 10% of the total" },
  depop: { name: "Depop", titleMax: 80, descMax: 1000, sellUrl: "https://www.depop.com/products/create/", feeNote: "about 3.3% + $0.45" },
  // Etsy (strong for vintage; items must be 20+ years old to be "vintage" there).
  etsy: { name: "Etsy", titleMax: 140, descMax: 5000, sellUrl: "https://www.etsy.com/your/shops/me/listing-editor/create", feeNote: "6.5% + 3% + $0.25 payment + $0.20 listing" },
};

/** What the seller keeps from a sale at `price` on the platform. */
export function netAfterFees(platform: Platform, price: number): number {
  let fee: number;
  if (platform === "poshmark") fee = price < 15 ? 2.95 : price * 0.2;
  else if (platform === "mercari") fee = price * 0.1;
  else if (platform === "etsy") fee = price * 0.095 + 0.45;
  else fee = price * 0.033 + 0.45;
  return Math.round((price - fee) * 100) / 100;
}

/** Lowest price (to the cent) whose net reaches `targetNet`. */
export function priceForNet(platform: Platform, targetNet: number): number {
  if (!(targetNet > 0)) return 0;
  let p: number;
  if (platform === "poshmark") p = targetNet + 2.95 < 15 ? targetNet + 2.95 : targetNet / 0.8;
  else if (platform === "mercari") p = targetNet / 0.9;
  else if (platform === "etsy") p = (targetNet + 0.45) / 0.905;
  else p = (targetNet + 0.45) / 0.967;
  let c = Math.ceil(p * 100);
  while (netAfterFees(platform, c / 100) < targetNet) c++;
  while (c > 1 && netAfterFees(platform, (c - 1) / 100) >= targetNet) c--;
  return c / 100;
}

export interface CrossItem {
  title: string;
  description: string | null;
  price: number | null; // eBay price
  ebayFeePercent: number;
  floor: number | null;
  cost: number | null;
  brand?: string | null;
  size?: string | null;
  condition?: string | null;
  flaws?: string | null;
  photoUrls: string[];
}

export interface CrossDraft {
  platform: Platform;
  title: string;
  description: string;
  price: number;
  breakEven: number;
  keeps: number;
  warning: string | null;
}

export function stripHtml(html: string | null | undefined): string {
  return (html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function clip(s: string, n: number) {
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…";
}

export function buildCrossDraft(platform: Platform, it: CrossItem): CrossDraft {
  const info = PLATFORM_INFO[platform];
  const ebayNet = it.price ? it.price * (1 - it.ebayFeePercent / 100) : 0;
  const minNet = Math.max(it.cost ?? 0, it.floor ? it.floor * (1 - it.ebayFeePercent / 100) : 0, 0.01);
  const breakEven = priceForNet(platform, minNet);
  const price = Math.max(priceForNet(platform, ebayNet || minNet), breakEven);
  const lines = [
    stripHtml(it.description),
    it.size ? `Size: ${it.size}` : "",
    it.condition ? `Condition: ${it.condition}` : "",
    it.flaws ? `Flaws: ${it.flaws}` : "",
  ].filter(Boolean);
  let description = lines.join("\n\n");
  if (platform === "depop") {
    const tags = [it.brand, "vintage", it.size].filter(Boolean).map((t) => `#${String(t).toLowerCase().replace(/[^a-z0-9]/g, "")}`).filter((t) => t.length > 2);
    if (tags.length) description += `\n\n${[...new Set(tags)].slice(0, 5).join(" ")}`;
  }
  let warning: string | null = null;
  if (platform === "poshmark" && price < 15) warning = "Under $15 Poshmark keeps a flat $2.95 — often not worth it for cheap items.";
  if (!it.cost && !it.floor) warning = (warning ? warning + " " : "") + "No cost or lowest offer on this item, so the break-even is a guess.";
  return { platform, title: clip(it.title, info.titleMax), description: clip(description, info.descMax), price, breakEven, keeps: netAfterFees(platform, price), warning };
}

export function normalizePlatforms(v: unknown): Platform[] | null {
  if (!Array.isArray(v) || v.length > PLATFORMS.length) return null;
  const out = [...new Set(v)].filter((x): x is Platform => PLATFORMS.includes(x as Platform));
  return out.length === v.length ? out : null;
}

/** "Remove it from Poshmark and Depop" for a sold item, or null. */
export function delistReminder(platforms: Platform[] | null | undefined): string | null {
  const names = (platforms ?? []).map((p) => PLATFORM_INFO[p]?.name).filter(Boolean);
  if (!names.length) return null;
  return `Remove it from ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`} now so it can't sell twice.`;
}
