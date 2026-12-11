// Top Rated Plus check (advisor #3) and international buyers check (#4).
// Read-only: looks at the shipping and return policies Listflow lists with
// and says, in plain words, what's missing. Nothing here changes a policy;
// changes happen in Seller Hub, on the seller's own call. Pure, tested.
//
// eBay's Top Rated Plus listing rules (Seller Center, Top Rated program):
// the seller is Top Rated, the listing offers same-day or 1-business-day
// handling with tracking, and 30-day (or longer) FREE returns (seller pays
// return shipping). Those listings get the badge and 10% off final value fees.
//
// eBay International Shipping (help 5348): the seller ships to eBay's US hub;
// the buyer pays the domestic leg (calculated/flat charge the seller set),
// the international leg and import charges. With CALCULATED domestic
// shipping the buyer always pays shipping. Opting in/out is Seller Hub only.

export interface RawReturnPolicy {
  returnPolicyId?: string;
  name?: string;
  returnsAccepted?: boolean;
  returnPeriod?: { value?: number; unit?: string };
  returnShippingCostPayer?: string;
  categoryTypes?: Array<{ default?: boolean }>;
}

export interface RawShippingPolicy {
  fulfillmentPolicyId?: string;
  name?: string;
  handlingTime?: { value?: number; unit?: string };
  globalShipping?: boolean;
  shippingOptions?: Array<{ optionType?: string; costType?: string; shippingServices?: unknown[] }>;
  categoryTypes?: Array<{ default?: boolean }>;
}

export interface CheckLine { ok: boolean; text: string }

export interface TopRatedPlusCheck {
  policyNames: { shipping: string | null; returns: string | null };
  lines: CheckLine[];
  /** Every listing-side rule met (the seller still needs Top Rated level). */
  meets: boolean;
  /** Plain cost note for free returns, from the seller's own numbers. */
  costNote: string | null;
}

const days = (p?: { value?: number; unit?: string }) => {
  const v = Number(p?.value);
  if (!Number.isFinite(v)) return null;
  const u = (p?.unit ?? "DAY").toUpperCase();
  return u.startsWith("MONTH") ? v * 30 : u.startsWith("WEEK") ? v * 7 : u.startsWith("YEAR") ? v * 365 : v;
};

export function topRatedPlusCheck(
  shipping: RawShippingPolicy | null,
  returns: RawReturnPolicy | null,
  own: { sales: number; returns: number; avgShipping: number | null } = { sales: 0, returns: 0, avgShipping: null },
): TopRatedPlusCheck {
  const lines: CheckLine[] = [];
  const handling = shipping ? days(shipping.handlingTime) : null;
  lines.push(handling == null
    ? { ok: false, text: "Couldn't read your handling time." }
    : handling <= 1
      ? { ok: true, text: `Handling time is ${handling === 0 ? "same day" : "1 business day"}.` }
      : { ok: false, text: `Handling time is ${handling} days. Top Rated Plus needs same day or 1 business day.` });
  const accepted = !!returns?.returnsAccepted;
  const period = returns ? days(returns.returnPeriod) : null;
  lines.push(!accepted
    ? { ok: false, text: "Returns aren't accepted. Top Rated Plus needs 30-day returns." }
    : period != null && period >= 30
      ? { ok: true, text: `Returns accepted for ${period} days.` }
      : { ok: false, text: `Returns accepted for ${period ?? "?"} days. Top Rated Plus needs 30 or more.` });
  const sellerPays = (returns?.returnShippingCostPayer ?? "").toUpperCase() === "SELLER";
  lines.push(accepted && sellerPays
    ? { ok: true, text: "Free returns (you pay return shipping)." }
    : { ok: false, text: "Buyer pays return shipping. Top Rated Plus needs free returns (you pay return shipping)." });
  let costNote: string | null = null;
  if (!sellerPays && own.sales > 0) {
    const rate = own.returns / own.sales;
    const label = own.avgShipping != null ? own.avgShipping : 8;
    const perSale = rate * label;
    costNote = `Your last 6 months: ${own.returns} return${own.returns === 1 ? "" : "s"} on ${own.sales} sale${own.sales === 1 ? "" : "s"} (${Math.round(rate * 100)}%). Paying return labels would cost about $${perSale.toFixed(2)} per sale on average, against 10% off fees on Top Rated Plus listings.`;
  }
  return {
    policyNames: { shipping: shipping?.name ?? null, returns: returns?.name ?? null },
    lines,
    meets: lines.every((l) => l.ok),
    costNote,
  };
}

export interface InternationalCheck {
  policyName: string | null;
  buyerPaysShipping: boolean;
  lines: CheckLine[];
  steps: string[];
}

export const EIS_HELP_URL = "https://www.ebay.com/help/selling/shipping-items/setting-shipping-options/ebay-international-shipping-program?id=5348";

export function internationalCheck(shipping: RawShippingPolicy | null): InternationalCheck {
  const domestic = shipping?.shippingOptions?.find((o) => (o.optionType ?? "").toUpperCase() === "DOMESTIC");
  const cost = (domestic?.costType ?? "").toUpperCase();
  const buyerPays = cost === "CALCULATED";
  const lines: CheckLine[] = [
    buyerPays
      ? { ok: true, text: "Your shipping is calculated, so buyers (in the US and overseas) always pay shipping. It never comes out of your pocket." }
      : { ok: false, text: cost ? `Your shipping policy is ${cost.toLowerCase().replace(/_/g, " ")}, not calculated. Switch it to calculated so buyers always pay.` : "Couldn't read your shipping cost type." },
    { ok: true, text: "With eBay International Shipping, overseas buyers pay the overseas shipping and any import charges. You only mail to eBay's US hub, like a normal US sale." },
    { ok: true, text: "If an overseas item is lost or returned after it reaches the hub, eBay refunds the buyer and you keep the sale." },
  ];
  return {
    policyName: shipping?.name ?? null,
    buyerPaysShipping: buyerPays,
    lines,
    steps: [
      "On eBay, open Account settings → Shipping preferences.",
      "Find eBay International Shipping and make sure it's turned on (opted in).",
      "Keep your domestic shipping set to Calculated so buyers always pay.",
    ],
  };
}

/** The policy Listflow uses: the saved one, else eBay's default, else the first. */
export function pickPolicy<T extends { categoryTypes?: Array<{ default?: boolean }> }>(list: T[], idOf: (p: T) => string | undefined, savedId?: string | null): T | null {
  if (savedId) {
    const saved = list.find((p) => idOf(p) === savedId);
    if (saved) return saved;
  }
  return list.find((p) => p.categoryTypes?.some((c) => c.default)) ?? list[0] ?? null;
}
