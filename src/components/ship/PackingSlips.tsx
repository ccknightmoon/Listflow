"use client";

import { couponSlipLines, type RepeatCoupon } from "@/lib/repeat-coupon";

/** Printable packing slips, one per order (plan item 22). */
export interface SlipOrder {
  key: string;
  title: string;
  qty: number;
  sku?: string | null;
  location?: string | null;
  /** A lot: each piece in the box (title, SKU, where it is). */
  pieces?: Array<{ title: string | null; sku: string | null; location: string | null }>;
  orderId?: string | null;
  paidAt: string;
  address: { name: string; street1: string; street2: string; city: string; state: string; zip: string } | null;
}

export function PackingSlips({ orders, storeName, coupon }: { orders: SlipOrder[]; storeName?: string | null; coupon?: RepeatCoupon | null }) {
  const c = coupon ? couponSlipLines(coupon) : null;
  return (
    <div data-testid="packing-slips" className="flex flex-col gap-3">
      {orders.map((o) => (
        <section key={o.key} className="card p-4 text-sm break-after-page print:shadow-none print:border print:border-black" style={{ pageBreakAfter: "always" }}>
          <p className="font-display font-bold text-base">{storeName || "Thank you for your order"}</p>
          {o.orderId && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Order {o.orderId} · paid {new Date(o.paidAt).toLocaleDateString("en-US")}</p>}
          {o.address && (
            <p className="mt-2 text-xs leading-snug">
              {o.address.name}<br />
              {o.address.street1}{o.address.street2 ? <><br />{o.address.street2}</> : null}<br />
              {[o.address.city, o.address.state, o.address.zip].filter(Boolean).join(", ")}
            </p>
          )}
          <table className="w-full mt-3 text-xs">
            <thead><tr className="text-left"><th className="py-1">Item</th><th className="py-1 w-10">Qty</th><th className="py-1 w-24">SKU / bin</th></tr></thead>
            <tbody>
              <tr className="border-t border-[var(--glass-line)]">
                <td className="py-1 pr-2">{o.title || "Item"}</td>
                <td className="py-1">{o.qty}</td>
                <td className="py-1 font-mono">{o.pieces?.length ? "" : [o.sku, o.location].filter(Boolean).join(" / ") || "—"}</td>
              </tr>
              {(o.pieces ?? []).map((p, i) => (
                <tr key={i} data-testid="slip-lot-piece">
                  <td className="py-0.5 pl-3 pr-2" style={{ color: "var(--text-secondary)" }}>{i + 1}. {p.title || "Piece"}</td>
                  <td className="py-0.5">1</td>
                  <td className="py-0.5 font-mono">{[p.sku, p.location].filter(Boolean).join(" / ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs">Thank you for shopping with us! If anything isn&apos;t right, please message us on eBay before opening a return. We&apos;ll make it right.</p>
          {c && (
            <div className="mt-3 p-2 text-xs border border-dashed rounded" data-testid="slip-coupon">
              <p className="font-semibold">{c.headline}</p>
              <p className="mt-0.5" style={{ fontSize: 10 }}>{c.terms}</p>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
