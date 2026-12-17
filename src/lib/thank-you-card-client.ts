// Browser side of the thank-you card: load settings + coupon, make the
// card pictures, build the PDF, hand it to the phone's share sheet (Jadens,
// Phomemo, Munbyn apps; AirPrint printers via Print) or save it.

import { couponSlipLines, type RepeatCoupon } from "@/lib/repeat-coupon";
import { cardContent, cardFromRow, type CardCoupon, type CardOrder, type ThankYouCardSettings } from "@/lib/thank-you-card";
import { cardsPdf, loadImage, logoBits, logoBox, renderCard, type RenderedCard } from "@/lib/thank-you-card-render";
import type { BwResult } from "@/lib/logo-bw";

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

/** The settings' logo in black and white, sized for its layout (null = none / failed). */
export async function cardLogo(s: ThankYouCardSettings): Promise<BwResult | null> {
  if (!s.logo) return null;
  try {
    const img = await loadImage(s.logo.src);
    const box = logoBox(s.layout, s.logo.height, s.background);
    const bits = logoBits(img, s.logo, box.w, box.h);
    return bits.width ? bits : null;
  } catch {
    return null;
  }
}

export async function makeCards(s: ThankYouCardSettings, coupon: RepeatCoupon | null, orders: CardOrder[]): Promise<RenderedCard[]> {
  const logo = await cardLogo(s);
  const cc = couponForCard(coupon);
  return orders.map((o) => renderCard({ layout: s.layout, font: s.font, logo, content: cardContent(s, o, cc), textScale: s.textScale, headlineScale: s.headlineScale, bold: s.boldText, background: s.background }));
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
