// Browser side of the thank-you card: load settings + coupon, make the
// card pictures, build the PDF, hand it to the phone's share sheet (Jadens,
// Phomemo, Munbyn apps; AirPrint printers via Print) or save it.

import { couponSlipLines, type RepeatCoupon } from "@/lib/repeat-coupon";
import { cardContent, cardFromRow, type CardCoupon, type CardOrder, type ThankYouCardSettings } from "@/lib/thank-you-card";
import { cardsPdf, loadImage, logoBits, logoBox, renderCard, type RenderedCard } from "@/lib/thank-you-card-render";
import type { BwResult } from "@/lib/logo-bw";
import { backgroundPool, planBackgrounds, resolveBackground, type CardBackground } from "@/lib/card-patterns";

export function couponForCard(c: RepeatCoupon | null): CardCoupon | null {
  if (!c) return null;
  return { percent: c.percent, code: c.code, minSpend: c.minSpend, terms: couponSlipLines(c).terms };
}

export async function loadCardSetup(): Promise<{ settings: ThankYouCardSettings; coupon: RepeatCoupon | null; available: boolean; saved: boolean }> {
  const [s, c] = await Promise.all([
    fetch("/api/settings/thank-you-card").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch("/api/automation/repeat-coupon").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  return {
    settings: cardFromRow(s?.settings),
    coupon: (c?.coupon as RepeatCoupon | null) ?? null,
    available: s?.available !== false,
    saved: s?.saved === true,
  };
}

/** The settings' logo in black and white, sized for its layout (null = none / failed).
 *  `bg` = one card's background (placement is the same for every card, so one logo fits all). */
export async function cardLogo(s: ThankYouCardSettings, bg: CardBackground = s.background): Promise<BwResult | null> {
  if (!s.logo) return null;
  try {
    const img = await loadImage(s.logo.src);
    const box = logoBox(s.layout, s.logo.height, bg);
    const bits = logoBits(img, s.logo, box.w, box.h);
    return bits.width ? bits : null;
  } catch {
    return null;
  }
}

const LAST_KEY = "ty-bg-last";

/** Backgrounds for the next n printed cards (Mix it up / Take turns carry on from the last print on this phone). */
export function planCardBackgrounds(s: ThankYouCardSettings, n: number): { ids: string[]; last: string | null } {
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* private mode */ }
  return planBackgrounds(s.background, n, last);
}

/** Call after the cards are made for real printing (not the preview or test card). */
export function rememberLastBackground(last: string | null) {
  try { if (last) localStorage.setItem(LAST_KEY, last); } catch { /* private mode */ }
}

/** true when the cards will not all have the same pattern. */
export function backgroundsChange(s: ThankYouCardSettings): boolean {
  return (s.background.mode ?? "one") !== "one" && backgroundPool(s.background).length > 1;
}

/** Makes the cards, one per order. `backgrounds[k]` = card k's pattern id
 *  (from planCardBackgrounds; missing = the setting's own pattern). Gives the
 *  phone a breath between cards and can report progress. */
export async function makeCards(
  s: ThankYouCardSettings, coupon: RepeatCoupon | null, orders: CardOrder[],
  opts: { backgrounds?: string[]; onProgress?: (done: number, total: number) => void; cancelled?: () => boolean } = {},
): Promise<RenderedCard[]> {
  const ids = opts.backgrounds ?? planBackgrounds(s.background, orders.length, null).ids;
  const bgs = orders.map((_, k) => resolveBackground(s.background, ids[k] ?? ids[0] ?? "none"));
  const logo = await cardLogo(s, bgs[0] ?? s.background);
  const cc = couponForCard(coupon);
  const out: RenderedCard[] = [];
  for (let k = 0; k < orders.length; k++) {
    if (opts.cancelled?.()) break;
    if (k > 0) await new Promise((r) => setTimeout(r, 0));
    out.push(renderCard({ layout: s.layout, font: s.font, logo, content: cardContent(s, orders[k], cc), textScale: s.textScale, headlineScale: s.headlineScale, bold: s.boldText, background: bgs[k] }));
    opts.onProgress?.(k + 1, orders.length);
  }
  return out;
}

export function cardsFile(cards: RenderedCard[], s: ThankYouCardSettings, name = "thank-you-cards"): File {
  const blob = cardsPdf(cards, s.paper);
  return new File([blob], `${name}.pdf`, { type: "application/pdf" });
}

/** true when this device can hand a PDF to another app (iPhone/iPad/Android). */
export function canShareFiles(file: File): boolean {
  try {
    return typeof navigator !== "undefined" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Opens the share sheet. Call straight from a tap (the file must be ready). */
export async function shareCards(file: File): Promise<"shared" | "cancelled" | "failed"> {
  try {
    await navigator.share({ files: [file], title: "Thank-you cards" });
    return "shared";
  } catch (e) {
    return (e as Error)?.name === "AbortError" ? "cancelled" : "failed";
  }
}

/** Saves the PDF (Mac/PC: downloads; iPhone: opens it with Share/Print). */
export function saveCards(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
