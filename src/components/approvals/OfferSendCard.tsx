"use client";

// Offers to watchers on Approvals (Jan 1, 2027): every item is already
// ticked and one tap sends them; untick an item to leave it out. The button
// says exactly what it does, so there's no second "Are you sure?" here.
import { useState } from "react";
import { Check, Loader2, Send } from "lucide-react";
import { OfferAmountEditor } from "@/components/approvals/AmountEditors";
import { offerAt, offerTotals, readOfferAction, type ApproveEdits } from "@/lib/approval-edits";
import { EBAY_STANDARD_FEE_PERCENT, estimateEbayFee } from "@/lib/ebay-fees";

export interface OfferItem { id: string; ebay_listing_id: string | null; title: string; action: Record<string, unknown>; decision: string; thumbnail?: string | null }

const SHOW_FIRST = 5;
const money = (n: number) => `$${n.toFixed(2)}`;

export default function OfferSendCard({ items, goodUntil, edits, busy, checking, onEdits, onSend, onSkipAll }: {
  items: OfferItem[];
  goodUntil: string | null;
  edits: ApproveEdits;
  busy: boolean;
  /** Asking eBay again who can get an offer: wait before sending. */
  checking: boolean;
  onEdits: (e: ApproveEdits) => void;
  onSend: (ids: string[], leftOut: string[]) => void;
  onSkipAll: () => void;
}) {
  const [out, setOut] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const pct = edits.offerPercent ?? null;
  const going = items.filter((i) => !out.has(i.id));
  const t = offerTotals(going, pct);
  const fees = going.reduce((a, i) => {
    const o = readOfferAction(i.action);
    const at = o && (pct == null ? o.offerPrice : offerAt(o, pct)?.offerPrice);
    return a + (at ? estimateEbayFee(at, EBAY_STANDARD_FEE_PERCENT) : 0);
  }, 0);
  const shown = all ? items : items.slice(0, SHOW_FIRST);

  return (
    <section className="card p-3" data-testid="proposal-watcher_offers">
      <h2 className="text-base font-semibold">{items.length} offer{items.length === 1 ? "" : "s"} ready to send</h2>
      <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
        People watching these items get a private offer. If all are taken: {money(t.sales)}, about {money(Math.max(0, t.sales - fees))} after eBay fees.
      </p>
      <button type="button" data-testid="send-offers" className="btn btn-primary w-full mt-3 text-base min-h-[48px]" disabled={busy || checking || !t.count} onClick={() => onSend(going.map((i) => i.id), [...out].filter((id) => items.some((i) => i.id === id)))}>
        {busy || checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        {checking ? "Checking who can get one right now…" : busy ? "Sending…" : `Send ${t.count} offer${t.count === 1 ? "" : "s"}`}
      </button>
      <p className="text-xs mt-1.5" style={{ color: "var(--text-tertiary)" }}>
        Goes to buyers right away and can&apos;t be undone. Each offer lasts 2 days and is never below your lowest offer or cost.
      </p>

      <ul className="mt-2 flex flex-col">
        {shown.map((i) => {
          const o = readOfferAction(i.action);
          const at = o ? (pct == null ? { discountPercent: o.discountPercent, offerPrice: o.offerPrice } : offerAt(o, pct)) : null;
          const on = !out.has(i.id);
          return (
            <li key={i.id} className="flex items-center gap-2" style={{ opacity: on ? 1 : 0.55 }}>
              <button type="button" role="checkbox" aria-checked={on} aria-label={`Send an offer on ${i.title}`} disabled={busy || checking} className="flex-1 min-w-0 flex items-center gap-2.5 py-1.5 min-h-[52px] text-left"
                onClick={() => setOut((s) => { const n = new Set(s); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })}>
                <span className="w-6 h-6 rounded-md flex items-center justify-center flex-none border" style={on ? { background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" } : { borderColor: "var(--text-tertiary)" }}>
                  {on && <Check className="w-4 h-4" />}
                </span>
                {i.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={i.thumbnail} alt="" loading="lazy" className="w-11 h-11 rounded-md object-cover flex-none" />
                ) : <span className="w-11 h-11 rounded-md flex-none" style={{ background: "var(--bg-page)" }} />}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium line-clamp-2">{i.title}</span>
                  <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>
                    {!o ? "Offer to watchers" : !at ? "Would go below your lowest offer or cost: not sent" : <>{money(o.price)} → <b>{money(at.offerPrice)}</b> ({at.discountPercent}% off)</>}
                  </span>
                </span>
              </button>
              {i.ebay_listing_id && <a href={`https://www.ebay.com/itm/${i.ebay_listing_id}`} target="_blank" rel="noreferrer" aria-label={`${i.title} on eBay`} className="underline text-xs flex-none min-h-[44px] flex items-center px-1">eBay</a>}
            </li>
          );
        })}
      </ul>
      {items.length > SHOW_FIRST && (
        <button type="button" className="underline text-sm min-h-[44px]" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${items.length}`}</button>
      )}
      {out.size > 0 && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Items you untick won&apos;t be suggested again for 2 weeks.</p>}

      <OfferAmountEditor items={going} edits={edits} onChange={onEdits} />
      <div className="flex items-center justify-between gap-2 mt-2 text-xs" style={{ color: "var(--text-tertiary)" }}>
        <button type="button" className="underline text-sm min-h-[44px]" disabled={busy || checking} onClick={onSkipAll}>Skip all</button>
        {goodUntil && <span>Good until {goodUntil}</span>}
      </div>
    </section>
  );
}
