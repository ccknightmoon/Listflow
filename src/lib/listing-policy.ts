// eBay listing-policy guard rails (Dec 2026 compliance pass).
//
// 1. sanitizeListingDescription -- runs last on every description sent to
//    eBay (via finalizeListingDescription). eBay blocks "active content"
//    (JavaScript, Flash, plug-ins, forms, iframes) and doesn't allow links
//    that take buyers off eBay. Listflow's own template never contains any of
//    that, but a hand-typed or pasted description could, and eBay would then
//    reject the listing. Removes: <script>/<style @import>, <iframe>,
//    <object>, <embed>, <applet>, <form>/<input>/<button>, <meta>, <link>,
//    <base>, on*="" handlers, javascript:/vbscript:/data: URLs. Links to a
//    non-eBay site lose their href (the text stays). Links to ebay.com and
//    images stay as they are.
//    Policy: https://www.ebay.com/help/policies/listing-policies/links-policy?id=4224
//            https://www.ebay.com/help/selling/listings/creating-managing-listings/active-content?id=4214
//
// 2. titlePolicyIssues -- warnings (never blocks publishing) for things eBay's
//    search-manipulation / keyword-spam policy calls out: "L@@K", "WOW",
//    "!!!", and comparisons with other brands ("not Nike", "like Supreme"). Policy: https://www.ebay.com/help/policies/listing-policies/search-manipulation-policy?id=4255

const EBAY_HOST = /^(?:[a-z0-9-]+\.)*(?:ebay\.(?:com|ca|co\.uk|com\.au|de|fr|it|es|ie|at|ch|be|nl|pl|com\.hk|com\.sg|com\.my|ph|in)|ebayimg\.com|ebaystatic\.com)$/i;

/** True for an http(s) URL on an eBay-owned host. */
export function isEbayUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && EBAY_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

const DANGEROUS_BLOCKS = /<(script|iframe|object|applet|form|noscript)\b[\s\S]*?<\/\1\s*>/gi;
const DANGEROUS_SINGLE = /<\/?(?:script|iframe|object|embed|applet|form|input|button|select|textarea|meta|link|base|frame|frameset|noscript)\b[^>]*>/gi;
const EVENT_ATTR = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const BAD_URL_ATTR = /\s+(href|src|action|formaction|background|poster)\s*=\s*(["']?)\s*(?:javascript|vbscript|data)\s*:[^"'>\s]*\2/gi;
const CSS_IMPORT = /@import[^;]*;?/gi;
const CSS_EXPRESSION = /expression\s*\(/gi;

/** Strips active content and off-eBay links from listing HTML (idempotent). */
export function sanitizeListingDescription(html: string): string {
  if (!html) return html;
  let out = html
    .replace(DANGEROUS_BLOCKS, "")
    .replace(DANGEROUS_SINGLE, "")
    .replace(EVENT_ATTR, "")
    .replace(BAD_URL_ATTR, "")
    .replace(CSS_IMPORT, "")
    .replace(CSS_EXPRESSION, "");
  // Off-eBay links: keep the anchor text, drop the link itself.
  out = out.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (whole, attrs: string, inner: string) => {
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url = href ? (href[1] ?? href[2] ?? href[3] ?? "") : "";
    if (!url || url.startsWith("#") || isEbayUrl(url)) return whole;
    return `<span>${inner}</span>`;
  });
  return out;
}

const SPAM_PATTERNS: Array<[RegExp, string]> = [
  [/l[@o0]{2}k\b|\bl@+k\b/i, '"L@@K"-style attention words'],
  [/\b(?:wow|look|must see|nr)\b\s*!+/i, '"WOW!" / "LOOK!"-style attention words'],
  [/[!*~]{3,}|[$#]{3,}/, "repeated symbols (!!!, ***, $$$)"],
];
const COMPARISON = /\b(?:[Nn]ot|NOT|[Ll]ike|LIKE|[Ss]imilar to|[Cc]ompare to|[Ss]ame as|[Ss]tyle of|[Ii]nspired by)\s+([A-Z][A-Za-z&'.-]+)/;
// Words that look like "X style" but aren't brand comparisons.
const NOT_BRANDS = new Set(["Vintage", "Western", "Boho", "Retro", "Workwear", "Military", "Varsity", "Bomber", "Biker", "Moto", "Trucker", "Cargo", "Polo", "Oversized", "Relaxed", "Slim", "Cropped", "Graphic", "Button", "Pullover", "Zip", "Crew", "Hoodie", "Jersey", "Denim", "Leather", "Wool", "Cotton", "Silk", "Y2K", "Grunge", "Punk", "Skater", "Preppy", "Athletic", "Cottagecore", "Streetwear", "Hawaiian", "Camp", "Aloha", "Tie", "Bowling", "Baseball", "Football", "Hockey", "Basketball", "Soccer", "Golf", "Tennis", "Racing", "Hunting", "Fishing", "Outdoor", "Mens", "Men's", "Womens", "Women's", "Unisex", "Kids", "Same", "Nice", "New", "Worn", "Used", "Included", "Tested", "Working", "Perfect", "Mint", "Brand", "Great", "Classic", "Modern", "Casual", "Formal", "Sports", "Sport"]);

/** Plain-English warnings for a listing title (empty = fine). Never blocks publishing. */
export function titlePolicyIssues(title: string | null | undefined): string[] {
  const t = (title ?? "").trim();
  if (!t) return [];
  const issues: string[] = [];
  for (const [re, what] of SPAM_PATTERNS) if (re.test(t)) issues.push(`Title has ${what} -- eBay treats these as keyword spam. Remove them.`);
  const m = t.match(COMPARISON);
  const brand = m ? m[1] : null;
  if (brand && !NOT_BRANDS.has(brand)) {
    issues.push(`Title compares the item to another brand ("${m![0].trim()}") -- eBay doesn't allow other brand names in a title. Remove it.`);
  }
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 20 && letters === letters.toUpperCase()) issues.push("Title is ALL CAPS -- easier to read (and search) in normal case.");
  return [...new Set(issues)];
}

/** Photo links that can be offered for cross-listing: the seller's own uploads, not eBay-hosted copies. */
export function crossListablePhotos(urls: string[]): { photos: string[]; ebayHosted: number } {
  const photos = urls.filter((u) => !isEbayUrl(u));
  return { photos, ebayHosted: urls.length - photos.length };
}
