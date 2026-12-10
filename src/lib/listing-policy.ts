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

import { isKnownBrand } from "@/lib/brand-watch";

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
const NOT_BRANDS = new Set(["Vintage", "Western", "Boho", "Retro", "Workwear", "Military", "Varsity", "Bomber", "Biker", "Moto", "Trucker", "Cargo", "Polo", "Oversized", "Relaxed", "Slim", "Cropped", "Graphic", "Button", "Pullover", "Zip", "Crew", "Hoodie", "Jersey", "Denim", "Leather", "Wool", "Cotton", "Silk", "Y2K", "Grunge", "Punk", "Skater", "Preppy", "Athletic", "Cottagecore", "Streetwear", "Hawaiian", "Camp", "Aloha", "Tie", "Bowling", "Baseball", "Football", "Hockey", "Basketball", "Soccer", "Golf", "Tennis", "Racing", "Hunting", "Fishing", "Outdoor", "Mens", "Men's", "Womens", "Women's", "Unisex", "Kids", "Same", "Nice", "New", "Worn", "Used", "Included", "Tested", "Working", "Perfect", "Mint", "Brand", "Great", "Classic", "Modern", "Casual", "Formal", "Sports", "Sport", "Like", "Look", "Style", "Type", "Western-style", "Military-style", "Navy", "Army", "Marine", "Usa", "USA", "American", "Japanese", "French", "Italian", "Mexican", "Native", "Southwestern", "Aztec", "Tribal", "Floral", "Plaid", "Striped", "Stripe", "Tie-Dye", "Tie", "Dye", "Rock", "Band", "Tour", "Concert", "Anime", "Cartoon", "Disney-style", "Rodeo", "Cowboy", "Ranch", "Country", "Victorian", "Edwardian", "Mod", "Hippie", "Disco", "Rockabilly", "Gothic", "Goth", "Emo", "Surf", "Beach", "Ski", "Varsity-style", "Letterman", "Chore", "Work", "Utility", "Safari", "Field", "Flight", "Pilot", "Aviator", "Peacoat", "Trench", "Shacket", "Shirt", "Tee", "Dress", "Jacket", "Coat", "Pants", "Jeans", "Skirt", "Sweater", "Cardigan", "Vest", "Kimono", "Peasant", "Prairie", "Babydoll", "Slip", "Wrap", "Shift", "Maxi", "Midi", "Mini", "Color", "Colour", "Old", "School", "Old-school", "Retro-style", "Japanese-style", "Asian", "Chinese", "Korean", "Mid", "Century", "Art", "Deco", "Nouveau", "Southern", "Northern", "Eastern", "Nautical", "Sailor", "Collegiate", "College", "University", "Ivy", "League", "Tennis-style", "Golf-style", "Track", "Warm", "Up", "Warmup", "Windbreaker", "Coaches", "Souvenir", "Tourist", "Biker-style", "Harley-style", "I", "A", "The", "This", "That", "It", "Its", "In", "On", "With", "And", "Very", "Super", "Really", "Cute", "Cool", "Rare", "Unique", "Beautiful", "Lovely", "Fun", "Funky", "Quirky", "Statement", "Designer", "Luxury", "Boxy", "Fitted", "Loose", "Baggy", "Wide", "Leg", "Straight", "Flare", "Bootcut", "Skinny", "Tapered", "High", "Low", "Rise", "Waisted", "Long", "Short", "Sleeve", "Sleeveless", "Hooded", "Lined", "Unlined", "Heavy", "Light", "Lightweight", "Heavyweight", "Thick", "Thin", "Soft", "Faded", "Distressed", "Washed", "Acid", "Stone", "Raw", "Selvedge", "Dark", "Black", "White", "Red", "Blue", "Green", "Yellow", "Pink", "Purple", "Orange", "Brown", "Gray", "Grey", "Tan", "Beige", "Cream", "Olive", "Khaki", "Camo", "Camouflage"]);

// "Chanel style", "Supreme inspired", "Gucci type", "Nike-like", "Prada dupe".
const SUFFIX_WORDS = new Set(["style", "styled", "inspired", "type", "look", "lookalike", "vibe", "vibes", "esque", "like", "dupe", "replica", "homage"]);
// "like Nike", "not Levis", "inspired by Chanel".
const PREFIX_PHRASES = [["not"], ["like"], ["similar", "to"], ["compare", "to"], ["same", "as"], ["style", "of"], ["inspired", "by"], ["looks", "like"], ["dupe", "of"], ["homage", "to"]];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const isName = (w: string | undefined) => !!w && /^[A-Z][A-Za-z&'.]{2,}$/.test(w) && !NOT_BRANDS.has(w) && !NOT_BRANDS.has(w.replace(/['.]/g, ""));

/**
 * Another brand named to borrow its search traffic ("like Nike", "Chanel
 * style", "Supreme inspired"). eBay's VeRO and search-manipulation rules
 * forbid it, so this BLOCKS listing (unlike the title warnings). The item's
 * own brand is fine ("Nike style 1990s" on a real Nike item isn't flagged).
 * Checks the title and the description text.
 */
export function brandMisuse(texts: Array<string | null | undefined>, ownBrand?: string | null): string[] {
  return scanComparisons(texts, ownBrand).filter((c) => c.known).map((c) => c.phrase);
}

/** Product lines that belong to a parent brand ("Air Jordan style" on a Nike item is its own brand). */
const BRAND_FAMILIES: string[][] = [
  ["nike", "jordan", "airjordan", "air jordan", "converse"],
  ["adidas", "yeezy", "reebok"],
  ["ralph lauren", "polo", "polo ralph lauren", "rrl", "lauren"],
  ["tommy hilfiger", "tommy", "tommy jeans"],
  ["levis", "levi's", "levi"],
  ["the north face", "north face", "tnf"],
];

function scanComparisons(texts: Array<string | null | undefined>, ownBrand?: string | null): Array<{ phrase: string; known: boolean }> {
  const own = norm(ownBrand ?? "");
  const family = BRAND_FAMILIES.find((f) => f.some((x) => norm(x) === own))?.map(norm) ?? [];
  const isOwn = (b: string) => !!own && (norm(b) === own || own.includes(norm(b)) || norm(b).includes(own) || family.includes(norm(b)));
  const found = new Map<string, boolean>();
  // Two-word brands ("North Face", "Louis Vuitton"): try the pair first.
  const brandAt = (w1: string | undefined, w2: string | undefined): string | null => {
    if (w1 && w2 && isKnownBrand(`${w1} ${w2}`)) return `${w1} ${w2}`;
    return w1 ?? null;
  };
  for (const raw of texts) {
    const text = (raw ?? "").replace(/<[^>]+>/g, " ");
    // Sentences/lines are separate: a phrase never spans "." or a line break.
    for (const part of text.split(/[.!?;:,\n\r()|/]+/)) {
      const words = part.split(/[\s-]+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        const lw = words[i].toLowerCase();
        // Suffix: "<Brand> style".
        if (SUFFIX_WORDS.has(lw) && i > 0 && !(lw === "like" && isName(words[i + 1]))) {
          const pair = i > 1 && isKnownBrand(`${words[i - 2]} ${words[i - 1]}`) ? `${words[i - 2]} ${words[i - 1]}` : null;
          const b = pair ?? words[i - 1];
          if ((pair || isName(b)) && !isOwn(b)) found.set(`${b} ${words[i]}`, isKnownBrand(b));
        }
        // Prefix: "like <Brand>".
        for (const ph of PREFIX_PHRASES) {
          if (ph.every((w, k) => words[i + k]?.toLowerCase() === w)) {
            const at = i + ph.length;
            const b = brandAt(words[at], words[at + 1]);
            if (b && (isName(words[at]) || isKnownBrand(b)) && !isOwn(b)) found.set(`${ph.join(" ")} ${b}`, isKnownBrand(b));
          }
        }
      }
    }
  }
  return [...found].map(([phrase, known]) => ({ phrase, known }));
}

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
  for (const c of scanComparisons([t])) {
    if (!c.known && !issues.some((x) => x.includes(c.phrase))) issues.push(`Title may compare the item to another brand ("${c.phrase}") -- if that's a brand, remove it.`);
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

// 3. usedClothingBlock -- eBay's used clothing policy: "Used underwear and
//    socks are not allowed, even if they are clean." Bras and swimwear are
//    fine. Only NEW items (with or without tags) may be listed.
//    Policy: https://www.ebay.com/help/policies/prohibited-restricted-items/used-clothing-policy?id=4281
const UNDERWEAR = /\b(?:underwear|under\s?pants|boxer\s?(?:shorts|briefs)|boxers|(?<!swim\s)briefs?|panties|panty(?!\s?hose)|thongs?|g[-\s]?strings?|jock\s?straps?|athletic\s+supporters?|long\s+johns|undershorts|knickers|bloomers|diapers?|nappies)\b/i;
const SOCKS = /\b(?:socks?|stockings?(?!\s+stuffer)|knee[-\s]?highs?)\b/i;
const NOT_SOCKS = /\b(?:sock\s?monkey|sock\s?puppet|windsocks?)\b/i;

/** Plain-words blocker when a USED item is underwear or socks (null = fine). */
export function usedClothingBlock(input: { title?: string | null; itemType?: string | null; condition?: string | null }): string | null {
  const condition = (input.condition ?? "").trim().toLowerCase();
  if (!condition || condition.startsWith("new")) return null;
  const text = `${input.title ?? ""} ${input.itemType ?? ""}`;
  if (UNDERWEAR.test(text)) return "eBay doesn't allow used underwear, even if it's clean. Only list it if it's new (with or without tags).";
  if (SOCKS.test(text) && !NOT_SOCKS.test(text)) return "eBay doesn't allow used socks, even if they're clean. Only list them if they're new (with or without tags).";
  return null;
}

// 4. buyerTextIssues -- eBay's member-to-member contact policy: messages,
//    feedback and replies can't share contact details (email, phone, social
//    media, outside links) or offer to buy/pay outside eBay. Checked before
//    any text Listflow sends to a buyer.
//    Policy: https://www.ebay.com/help/policies/member-behavior-policies/membertomember-contact-policy?id=4262
const EMAIL = /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i;
const PHONE = /(?<![\d-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d-])|(?<!\d)\d{10}(?!\d)/;
const URL_OR_DOMAIN = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|co|io|shop|store|me|us|biz|info|app|link|ly)\b(?:\/\S*)?/gi;
const OFF_EBAY_PAY = /\b(?:venmo|zelle|cash\s?app|cashapp|paypal\.me|pay\s?pal\s+me|western\s+union|money\s?gram|apple\s+pay\s+me|crypto|bitcoin)\b/i;
const SOCIAL = /\b(?:instagram|insta|facebook|fb\s+marketplace|whats\s?app|telegram|snapchat|tik\s?tok|twitter|depop|poshmark|mercari|etsy|my\s+website)\b/i;
const OFF_EBAY_DEAL = /\b(?:outside\s+(?:of\s+)?ebay|off\s+(?:of\s+)?ebay|avoid\s+(?:the\s+)?(?:ebay\s+)?fees|text\s+me|call\s+me|email\s+me)\b/i;

/** Plain-words reasons this buyer-facing text breaks eBay's contact rules (empty = fine). */
export function buyerTextIssues(text: string | null | undefined): string[] {
  const t = text ?? "";
  if (!t.trim()) return [];
  const issues: string[] = [];
  if (EMAIL.test(t)) issues.push("an email address");
  if (PHONE.test(t)) issues.push("a phone number");
  const links = (t.match(URL_OR_DOMAIN) ?? []).filter((u) => !isEbayUrl(/^https?:\/\//i.test(u) ? u : `https://${u.replace(/^www\./i, "www.")}`));
  if (links.length) issues.push("a link to another website");
  if (SOCIAL.test(t)) issues.push("another app or selling site");
  if (OFF_EBAY_PAY.test(t)) issues.push("a payment app outside eBay");
  if (OFF_EBAY_DEAL.test(t)) issues.push("an offer to deal outside eBay");
  return issues;
}

/** One plain sentence for an API error, or null when the text is fine. */
export function buyerTextError(text: string | null | undefined): string | null {
  const issues = buyerTextIssues(text);
  if (!issues.length) return null;
  return `eBay doesn't allow ${issues.join(", ")} in messages or feedback. Take it out and send again.`;
}
