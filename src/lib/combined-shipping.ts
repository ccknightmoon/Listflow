// Combined-shipping check (advisor idea 6). Pure; read-only.
// Buy 2 / Buy 3 discounts only help if a buyer of 2+ items pays shipping
// once. Listflow lists everything with calculated shipping, so the rule
// that matters is eBay's calculated combined-shipping rule plus combined
// payments being on. Reads Account API v2 GET /combined_shipping_rules
// (GetCombinedShippingRulesPublicApiResponse); the old Trading
// GetShippingDiscountProfiles call is deprecated (Jan 30, 2027) and not used.

export interface CombinedCheck {
  status: "good" | "partial" | "off" | "unknown";
  /** One-line summary. */
  message: string;
  /** Plain steps to fix in eBay, if anything needs fixing. */
  steps: string[];
  duration: string | null;
  calculatedRule: string | null;
}

export const COMBINED_HELP_URL = "https://www.ebay.com/help/selling/shipping-items/shipping-rates/shipping-discounts?id=4168";

const DURATION_LABELS: Record<string, string> = { DAYS_3: "3 days", DAYS_5: "5 days", DAYS_7: "7 days", DAYS_14: "14 days", DAYS_30: "30 days" };
const FIX_STEPS = [
  "On eBay, open Account settings → Shipping preferences.",
  "Tap Edit next to Calculated shipping rule and pick \"Combine all item weights\", then Save.",
  "In the same Shipping preferences, turn on combined payments (7 days or longer gives buyers time to add items).",
];

export function checkCombinedShipping(data: unknown): CombinedCheck {
  if (!data || typeof data !== "object") return { status: "unknown", message: "eBay didn't answer just now, so this couldn't be checked. Try again later; if it keeps happening, reconnect eBay in Settings → eBay.", steps: [], duration: null, calculatedRule: null };
  const d = data as Record<string, unknown>;
  const durationRaw = typeof d.combinedDuration === "string" ? d.combinedDuration : null;
  const duration = durationRaw && DURATION_LABELS[durationRaw] ? DURATION_LABELS[durationRaw] : null;
  const calc = (d.calculatedShippingRule && typeof d.calculatedShippingRule === "object" ? d.calculatedShippingRule : null) as Record<string, unknown> | null;
  const rule = calc && typeof calc.combinedShippingRuleType === "string" ? calc.combinedShippingRuleType : null;
  const base = { duration, calculatedRule: rule };

  if (!duration) {
    return { ...base, status: "off", message: "Combined payments look turned off, so a buyer of 2 items pays for each one separately, shipping included. Buy 2 / Buy 3 discounts lose most of their pull.", steps: FIX_STEPS };
  }
  if (rule === "COMBINED_ITEM_WEIGHT") {
    return { ...base, status: "good", message: `Good: buyers can combine purchases for ${duration} and pay shipping once, on the total weight. Buy 2 / Buy 3 works as it should.`, steps: [] };
  }
  if (rule === "WEIGHT_OFF") {
    return { ...base, status: "partial", message: `Buyers can combine purchases for ${duration}, and eBay takes some weight off each extra item. That works, but "Combine all item weights" is simpler and usually cheaper for the buyer.`, steps: FIX_STEPS.slice(1, 2) };
  }
  if (rule === "INDIVIDUAL_ITEM_WEIGHT") {
    return { ...base, status: "off", message: "Your calculated shipping rule charges each item's shipping on its own, so a 2-item order pays shipping twice. That cancels out most of a Buy 2 discount.", steps: FIX_STEPS.slice(0, 2) };
  }
  return { ...base, status: "off", message: `Buyers can combine purchases for ${duration}, but there's no calculated combined-shipping rule, so extra items may each pay full shipping.`, steps: FIX_STEPS.slice(0, 2) };
}
