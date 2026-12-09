// Tracking upload (plan item 22): mark an eBay order shipped with a
// tracking number bought elsewhere (Pirate Ship etc.) via the Fulfillment
// API (createShippingFulfillment; Trading CompleteSale shuts down 2027-06-30).
// Pure parts here + tested; the call is in /api/ebay/ship/tracking.

export const CARRIERS = ["USPS", "UPS", "FedEx", "DHL"] as const;
export type Carrier = (typeof CARRIERS)[number];

/** Strips spaces/dashes and upper-cases a pasted or scanned number. */
export function cleanTracking(raw: string): string {
  return String(raw ?? "").replace(/[\s-]/g, "").toUpperCase();
}

/** Best guess at the carrier from the number's shape; null when unsure. */
export function guessCarrier(raw: string): Carrier | null {
  const t = cleanTracking(raw);
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return "UPS";
  // USPS IMpb: 20-22 digits starting 9x (92/93/94/95), or 420+ZIP prefix from a barcode scan.
  if (/^9[2-5]\d{18,24}$/.test(t)) return "USPS";
  if (/^420\d{5}(\d{4})?9[2-5]\d{18,24}$/.test(t)) return "USPS";
  if (/^[A-Z]{2}\d{9}US$/.test(t)) return "USPS";
  if (/^(\d{12}|\d{15}|\d{20})$/.test(t)) return "FedEx";
  if (/^\d{10}$/.test(t)) return "DHL";
  return null;
}

/** A USPS barcode scan includes "420" + ZIP before the real number: drop it. */
export function normalizeTracking(raw: string): string {
  const t = cleanTracking(raw);
  const m = t.match(/^420\d{5}(?:\d{4})?(9[2-5]\d{18,24})$/);
  return m ? m[1] : t;
}

export function validTracking(raw: string): boolean {
  const t = normalizeTracking(raw);
  return /^[0-9A-Z]{8,40}$/.test(t);
}

/** Fulfillment API carrier codes (eBay's ShippingCarrierCodeType names). */
export const CARRIER_CODE: Record<Carrier, string> = { USPS: "USPS", UPS: "UPS", FedEx: "FedEx", DHL: "DHL" };

type Obj = Record<string, unknown>;
const ob = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/**
 * createShippingFulfillment body for the lines of this item in the order
 * (Fulfillment getOrder -> lineItems with legacyItemId). null = no unshipped line for it.
 */
export function shippingFulfillmentBody(order: unknown, listingId: string, tracking: string, carrier: Carrier, shippedAt = new Date()): { lineItems: Array<{ lineItemId: string; quantity: number }>; shippedDate: string; shippingCarrierCode: string; trackingNumber: string } | null {
  const lines = (Array.isArray(ob(order).lineItems) ? (ob(order).lineItems as unknown[]) : []).map(ob)
    .filter((li) => String(li.legacyItemId ?? "") === listingId && li.lineItemFulfillmentStatus !== "FULFILLED");
  if (!lines.length) return null;
  return {
    lineItems: lines.map((li) => ({ lineItemId: String(li.lineItemId), quantity: Number(li.quantity) || 1 })),
    shippedDate: shippedAt.toISOString(),
    shippingCarrierCode: CARRIER_CODE[carrier],
    trackingNumber: normalizeTracking(tracking),
  };
}

export interface TrackingRow { orderRef: string; tracking: string; carrier: Carrier | null }

/**
 * Pirate Ship (and most label sites) export a CSV with a tracking column and
 * an order/reference column. Finds both by header name; rows without a
 * tracking number are skipped.
 */
export function parseTrackingCsv(text: string): TrackingRow[] {
  const lines = String(text ?? "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const split = (l: string) => {
    const out: string[] = [];
    let cur = "", q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) {
        if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out.map((x) => x.trim());
  };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const ti = head.findIndex((h) => h.includes("tracking"));
  const oi = head.findIndex((h) => /order|reference|memo|sale record/.test(h));
  const ci = head.findIndex((h) => /carrier/.test(h));
  if (ti < 0) return [];
  const rows: TrackingRow[] = [];
  for (const l of lines.slice(1)) {
    const c = split(l);
    const tracking = normalizeTracking(c[ti] ?? "");
    if (!validTracking(tracking)) continue;
    const named = ci >= 0 ? CARRIERS.find((k) => (c[ci] ?? "").toLowerCase().includes(k.toLowerCase())) ?? null : null;
    rows.push({ orderRef: oi >= 0 ? (c[oi] ?? "").trim() : "", tracking, carrier: named ?? guessCarrier(tracking) });
  }
  return rows;
}
