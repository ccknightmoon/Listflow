"use client";

// Offer advisor pieces for the Offers page (Dec 17, 2026): the verdict pill,
// the past-sales line, the floor-to-asking bar and the sheet that shows the
// exact past sales used (with "Not like this one").
import Sheet from "@/components/Sheet";
import { Shirt, ChevronRight } from "lucide-react";
import type { OfferComps } from "@/lib/offer-comps";
import { VERDICT_LABEL, type OfferVerdict } from "@/lib/offer-suggest";
import { barPositions, pastSalesLine, TIER_LABEL, CONFIDENCE_LABEL } from "@/lib/offer-advice";

// No red: it would make Decline look like the expected answer.
const VERDICT_COLOR: Record<OfferVerdict, string> = {
  good: "var(--success)",
  fair: "#5b7a99",
  low: "var(--warning-border)",
  too_low: "var(--text-tertiary)",
};

export function VerdictPill({ verdict }: { verdict: OfferVerdict }) {
  const c = VERDICT_COLOR[verdict];
  return (
    <span data-testid="offer-verdict" className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide"
      style={{ background: `color-mix(in srgb, ${c} 16%, var(--bg-surface))`, color: c, border: `1px solid color-mix(in srgb, ${c} 40%, transparent)` }}>
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

export function PastSalesLine({ comps, onOpen }: { comps: OfferComps | null; onOpen: () => void }) {
  if (!comps) return null;
  const line = pastSalesLine(comps);
  if (!line) {
    return (
      <div className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }} data-testid="offer-past-sales">
        <p>{comps.emptyReason ?? "No past sales like this yet"}</p>
        {comps.kindLine && <p className="mt-0.5">Your {comps.kindLine.kindLabel} usually sell for ${comps.kindLine.p25 ?? comps.kindLine.low}–${comps.kindLine.p75 ?? comps.kindLine.high} ({comps.kindLine.count} sales)</p>}
      </div>
    );
  }
  return (
    <button type="button" onClick={onOpen} className="w-full text-left mt-1 tap" data-testid="offer-past-sales">
      <span className="flex items-center gap-1 text-xs font-medium">
        {line} <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--text-tertiary)" }} />
      </span>
      <span className="block text-[11px]" style={{ color: "var(--text-tertiary)" }}>
        {comps.tier && comps.confidence ? `${TIER_LABEL[comps.tier]} · ${CONFIDENCE_LABEL[comps.confidence]}` : "Only one sale, so it doesn't change the advice"}
      </span>
    </button>
  );
}

/** Floor-to-asking bar with the past-sales range shaded and a dot for the offer. Only for "Sure" data. */
export function PriceBar({ comps, floor, asking, offer }: { comps: OfferComps | null; floor: number | null; asking: number | null; offer: number | null }) {
  if (!comps?.summary || comps.confidence !== "sure") return null;
  const low = comps.summary.p25 ?? comps.summary.low, high = comps.summary.p75 ?? comps.summary.high;
  const p = barPositions({ floor, asking, offer, low, high });
  if (!p) return null;
  return (
    <div className="mt-2" aria-hidden data-testid="offer-bar">
      <div className="relative h-2 rounded-full" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
        <div className="absolute top-0 bottom-0 rounded-full" style={{ left: `${p.low * 100}%`, width: `${Math.max(2, (p.high - p.low) * 100)}%`, background: "color-mix(in srgb, var(--success) 35%, transparent)" }} />
        <div className="absolute w-3 h-3 rounded-full -top-[3px]" style={{ left: `calc(${p.offer * 100}% - 6px)`, background: "var(--accent)", border: "2px solid var(--bg-surface)" }} />
      </div>
      <div className="flex justify-between text-[10px] mt-0.5" style={{ color: "var(--text-tertiary)" }}>
        <span>{floor != null ? `Floor $${floor.toFixed(2)}` : ""}</span>
        <span>Your sales</span>
        <span>{asking != null ? `Asking $${asking.toFixed(2)}` : ""}</span>
      </div>
    </div>
  );
}

export function PastSalesSheet({ open, onClose, comps, excluded, onExclude, onRestore }: {
  open: boolean;
  onClose: () => void;
  comps: OfferComps | null;
  excluded: readonly string[];
  onExclude: (listingId: string) => void;
  onRestore: () => void;
}) {
  const rows = comps?.matches.length ? comps.matches : comps?.single ? [comps.single] : [];
  return (
    <Sheet open={open} onClose={onClose} desktop="drawer" title="Your past sales like this">
      {comps && (
        <div className="flex flex-col gap-3 pb-4">
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {comps.ruleLabel ?? "Same brand and kind · last 12 months"}. Only your own sales. Only items that are the same kind and brand count, never a different kind.
          </p>
          {rows.map((m) => (
            <div key={`${m.listingId}-${m.soldAt}`} className="flex items-start gap-3" data-testid="past-sale-row">
              {m.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.thumbnail} alt="" loading="lazy" className="w-12 h-12 rounded-md object-cover shrink-0" />
              ) : (
                <div className="w-12 h-12 rounded-md flex items-center justify-center shrink-0" style={{ background: "var(--bg-page)" }}><Shirt className="w-5 h-5" style={{ color: "var(--text-tertiary)" }} /></div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">{m.title}</p>
                <p className="text-xs font-semibold mt-0.5">
                  {m.approx ? "about " : ""}${m.price.toFixed(2)} <span className="font-normal" style={{ color: "var(--text-tertiary)" }}>· sold {new Date(m.soldAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
                </p>
                <p className="text-[11px] mt-0.5" style={{ color: "var(--text-tertiary)" }}>{m.reasons.join(" · ")}{m.approx ? " · price is the listing price" : ""}</p>
              </div>
              {comps.tier && (
                <button type="button" className="text-[11px] font-medium px-2 min-h-[36px] rounded-lg shrink-0 tap" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} onClick={() => onExclude(m.listingId)}>
                  Not like this one
                </button>
              )}
            </div>
          ))}
          {excluded.length > 0 && (
            <button type="button" className="text-xs underline self-start" onClick={onRestore}>Put back the {excluded.length} you took out</button>
          )}
          {comps.nearMisses.length > 0 && (
            <div className="pt-2" style={{ borderTop: "1px solid var(--border)" }}>
              <p className="text-xs font-semibold mb-1">Left out on purpose</p>
              {comps.nearMisses.map((n) => (
                <p key={`${n.listingId}-${n.soldAt}`} className="text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>{n.title} · ${n.price.toFixed(2)} · {n.why}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
