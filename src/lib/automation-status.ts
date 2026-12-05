// One place listing every Phase 1–3 server switch, so Settings and the
// health check can show what's on without exposing any secret values.
// Every switch is OFF unless its env var is set (exactly "1" for the
// automation switches). Tested: all default to off.
export interface Switch { env: string; label: string; on: boolean }

type Env = Record<string, string | undefined>;

export function automationSwitches(env: Env = process.env): Switch[] {
  const one = (k: string) => env[k] === "1";
  const set = (k: string) => !!env[k]?.trim();
  return [
    { env: "AUTO_OFFERS_ENABLED", label: "Automatic offers to watchers can send", on: one("AUTO_OFFERS_ENABLED") },
    { env: "PRICE_DROPS_ENABLED", label: "Price-drop ladder can change prices", on: one("PRICE_DROPS_ENABLED") },
    { env: "MARKDOWN_SALES_ENABLED", label: "eBay markdown sales can be created", on: one("MARKDOWN_SALES_ENABLED") },
    { env: "PROMOTED_LISTINGS_ENABLED", label: "Promoted listings can be created", on: one("PROMOTED_LISTINGS_ENABLED") },
    { env: "AI_ESCALATION_MODEL", label: "Stronger AI model for hard items", on: set("AI_ESCALATION_MODEL") },
    { env: "PHOTO_LEGACY_OWNER_ID", label: "Old shared photo folder can be cleaned", on: set("PHOTO_LEGACY_OWNER_ID") },
    { env: "VAPID_PUBLIC_KEY", label: "Sold! phone alerts can be sent", on: set("VAPID_PUBLIC_KEY") && set("VAPID_PRIVATE_KEY") },
    { env: "EBAY_API_MODE", label: "Modern eBay APIs for reads (2027 migration; falls back to the old API on errors)", on: env.EBAY_API_MODE?.trim().toLowerCase() === "modern" || Object.keys(env).some((k) => k.startsWith("EBAY_API_MODE_") && env[k]?.trim().toLowerCase() === "modern") },
    { env: "EBAY_API_MODE=shadow/auto", label: "eBay new-API comparison (shadow/auto: the old API still answers, the new one is checked alongside)", on: ["shadow", "auto"].includes(env.EBAY_API_MODE?.trim().toLowerCase() ?? "") || Object.keys(env).some((k) => k.startsWith("EBAY_API_MODE_") && ["shadow", "auto"].includes(env[k]?.trim().toLowerCase() ?? "")) },
    { env: "SMART_RELIST_ENABLED", label: "Smart relisting can end + relist old listings", on: one("SMART_RELIST_ENABLED") },
    { env: "BUNDLE_OFFERS_ENABLED", label: "Bundle offers can be messaged to recent buyers", on: one("BUNDLE_OFFERS_ENABLED") },
    { env: "BULK_FLOOR_ENABLED", label: "One-time bulk Best Offer floors can be sent to live listings", on: one("BULK_FLOOR_ENABLED") },
    { env: "AUTO_LIST_ENABLED", label: "Ready items can be auto-listed (also needs Settings → Listing speed)", on: one("AUTO_LIST_ENABLED") },
    { env: "AI_FAST_VISION_MODEL", label: "Faster AI model for easy items (hard ones re-read)", on: set("AI_FAST_VISION_MODEL") },
    { env: "AI_TAG_FINDER=0", label: "Tag-finder call skipped (faster, but labels in the middle photos may be missed)", on: env.AI_TAG_FINDER?.trim() === "0" },
    { env: "BILLING_ENABLED", label: "Billing (Stripe test mode)", on: one("BILLING_ENABLED") || env.BILLING_ENABLED === "true" },
  ];
}
