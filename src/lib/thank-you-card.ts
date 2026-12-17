// Thank-you card printed on a 4x6 thermal label printer (Dec 17, 2026, Sel;
// advisor plan doc claude.ai/artifact/F8P45kckv5QTFsqkaEjDBs). Pure + tested.
//
// Stored in app_settings.thank_you_card (migration 078). The label itself is
// still bought/printed in eBay or Pirate Ship (no public API gives Listflow
// the file); this card is printed right after it.
//
import { garmentKind } from "@/lib/house-prices";
import { NO_BACKGROUND, parseBackground, type CardBackground } from "@/lib/card-patterns";

// eBay rules the card keeps to (advisor check): nothing tied to feedback,
// no links / handles / emails / phone numbers (off-eBay contact), coupon
// terms always printed with the coupon (coded-coupon rules).

export type CardLayout = "classic" | "minimal" | "bigCoupon";
export type CardFont = "clean" | "classic" | "typewriter";
export type LogoStyle = "solid" | "dots";
export type LogoSize = "s" | "m" | "l";
export type CareMode = "match" | "pick" | "off";
/** "4x6" label (thermal, default) or "letter" (home printer, 2 cards a sheet). */
export type CardPaper = "4x6" | "letter";

export interface LogoSettings {
  /** The uploaded logo, shrunk to at most LOGO_MAX_SIDE px (PNG or JPEG data URL). */
  src: string;
  style: LogoStyle;
  /** -50 (lighter) .. 50 (darker); 0 = the app's own cut-off point. */
  darkness: number;
  removeBg: boolean;
  invert: boolean;
  /** Nearest preset to `height` (kept for older saves). */
  size: LogoSize;
  /** Logo height in printer dots on the 812x1218 card (LOGO_MIN..LOGO_MAX). */
  height: number;
}

export interface ThankYouCardSettings {
  paper: CardPaper;
  layout: CardLayout;
  font: CardFont;
  logo: LogoSettings | null;
  /** Used for {shop}; blank = "our shop". */
  shopName: string;
  /** "Thank you, Jess!" (true) or "Thank you!" (false). */
  showName: boolean;
  note: string;
  showCoupon: boolean;
  /** "Something not right? Message us on eBay first. We'll make it right." */
  showHelp: boolean;
  careMode: CareMode;
  /** The picked tip when careMode is "pick". */
  careTip: string;
  /** Letter size for the note and small lines (1 = normal, TEXT_SCALE_MIN..MAX). */
  textScale: number;
  /** Headline size (1 = normal). */
  headlineScale: number;
  /** Bolder letters (thin strokes can break up on thermal paper). */
  boldText: boolean;
  /** Own headline; blank = "Thank you, {name}!" / "Thank you!". */
  headline: string;
  /** Line above everything else (e.g. a tagline). */
  topLine: string;
  /** Line under the note (e.g. "xo, Sel"). */
  signOff: string;
  /** Pattern repeated as a line between the note and the coupon ("" = none). */
  divider: string;
  /** Background art (pattern "none" = off). */
  background: CardBackground;
}

export const NOTE_MAX = 160;
export const SHOP_MAX = 40;
export const LOGO_MAX_SIDE = 700;
/** Data URL size cap (characters) for the stored logo. */
export const LOGO_MAX_CHARS = 700_000;
export const HEADLINE_MAX = 32;
export const LINE_MAX = 40;
export const DIVIDER_MAX = 8;
export const TEXT_SCALE_MIN = 0.8;
export const TEXT_SCALE_MAX = 1.8;
export const LOGO_MIN = 80;
export const LOGO_MAX = 520;
/** Logo size presets (printer dots tall). */
export const LOGO_PRESETS: Record<LogoSize, number> = { s: 150, m: 230, l: 320 };
/** Symbols offered on the card screen: all print in one colour (none has an emoji form). */
export const CARD_SYMBOLS = ["★", "☆", "✦", "✧", "✿", "❀", "♡", "♢", "♪", "♫", "☾", "✶", "❦", "⚘", "✓", "→", "•", "·", "—", "~", "°", "※", "✕", "♤"] as const;
export const DIVIDER_PRESETS = ["✦ ✦ ✦", "~ ~ ~", "❀ · ❀", "★ ☆ ★", "— ✿ —"] as const;
export const HELP_LINE = "Something not right? Message us on eBay first. We'll make it right.";

// ---------------------------------------------------------------- suggestions

export interface NoteSuggestion { text: string; needsCoupon?: boolean }
export interface NoteStyle { id: string; label: string; notes: NoteSuggestion[] }

/** Built-in note ideas (no AI call; works offline). Every one reads fine with
 *  {name}/{shop} blank, has no links and never mentions feedback. */
export const NOTE_STYLES: NoteStyle[] = [
  { id: "warm", label: "Warm thanks", notes: [
    { text: "Thank you for choosing {shop}. Every order means a lot to a small seller, and I hope this piece feels like a great find." },
    { text: "Your order keeps a one-person shop going. I packed this with care and hope it makes you smile when you open it." },
    { text: "It made my day to see your order come in. Thank you for giving this piece a second home, {name}." },
    { text: "Small shops run on buyers like you. Thanks for picking this one out. I hope you wear it often." },
  ] },
  { id: "vintage", label: "Vintage story", notes: [
    { text: "This piece already lived a life before you. Now it's your turn to add a few more chapters." },
    { text: "I dig through a lot of racks and bins to find pieces like this. Glad it landed with someone who appreciates it." },
    { text: "They don't make them like this anymore. Enjoy a piece with a little history stitched in." },
    { text: "Every vintage piece has a story. Thanks for becoming the next part of this one's, {name}." },
  ] },
  { id: "eco", label: "Eco & secondhand", notes: [
    { text: "Buying secondhand keeps good clothes out of landfills. Thank you for choosing pre-loved, {name}." },
    { text: "No new factory run needed for this one. Thanks for shopping secondhand and helping clothes last longer." },
    { text: "Wearing pre-loved is one of the easiest ways to shop greener. Thanks for being part of it." },
    { text: "This piece got a second chance thanks to you. Pre-loved, still great, and ready for its next chapter." },
  ] },
  { id: "funny", label: "Funny", notes: [
    { text: "Warning: this item may cause compliments. Wear responsibly." },
    { text: "This piece was tired of waiting on a hanger. Thanks for rescuing it." },
    { text: "Packed by hand, double-checked, and only slightly emotional to see it go." },
    { text: "Your closet just got cooler. You're welcome (and thank you)." },
  ] },
  { id: "short", label: "Short & simple", notes: [
    { text: "Thanks so much for your order. Enjoy!" },
    { text: "Packed with care. Hope you love it." },
    { text: "Thank you for shopping small with {shop}." },
    { text: "Enjoy your new find, {name}. Thanks again!" },
  ] },
  { id: "comeback", label: "Come back soon", notes: [
    { text: "New pieces go up every week at {shop} on eBay. Save the store so you don't miss your next find." },
    { text: "I list new vintage finds all the time. Hope to see you back in the store soon." },
    { text: "If you liked this one, there's more where it came from. Check out the rest of {shop} on eBay." },
    { text: "Thanks for shopping with me. The code below is good on your next order, my way of saying thanks.", needsCoupon: true },
  ] },
  { id: "care", label: "Care tips", notes: [
    { text: "Vintage fabric likes a gentle touch. Wash cold, hang dry, and this piece will keep going for years." },
    { text: "Wash it inside out in cold water and skip the dryer to keep colors and prints sharp." },
    { text: "Older pieces were built to last. A little care, like cold water and air drying, keeps it that way." },
    { text: "Store it folded or on a wide hanger and it will hold its shape for many more seasons." },
  ] },
];

export const CARE_TIPS = [
  "Wash cold, inside out. Hang to dry.",
  "Skip the dryer to keep prints from cracking.",
  "Dry knits flat so they keep their shape.",
  "Store folded or on a wide hanger.",
  "Spot clean first. Vintage fabric can be delicate.",
  "Keep out of direct sun to avoid fading.",
];

/** Care tip by what sold (garmentKind kinds from house-prices.ts). */
export const CARE_TIP_BY_KIND: Record<string, string> = {
  tee: "Wash inside out, cold. Hang dry to save the print.",
  jersey: "Wash inside out, cold. Hang dry to save the print.",
  polo: "Wash cold and hang dry to keep its shape.",
  hoodie: "Wash inside out, cold. Skip the dryer to avoid shrinking.",
  jeans: "Wash denim rarely, inside out and cold. Hang to dry.",
  jacket: "Spot clean and store on a wide hanger. Stay warm!",
  leather: "Wipe with a damp cloth. Condition the leather yearly.",
  sweater: "Hand wash cool and dry flat. Fold it, never hang.",
  dress: "Wash gentle and cold. Hang to dry to keep its shape.",
  other: "Wash cold, inside out. Hang to dry.",
};

export const DEFAULT_CARD: ThankYouCardSettings = {
  paper: "4x6",
  layout: "classic",
  font: "clean",
  logo: null,
  shopName: "",
  showName: true,
  note: NOTE_STYLES[0].notes[1].text,
  showCoupon: true,
  showHelp: true,
  careMode: "match",
  careTip: CARE_TIPS[0],
  textScale: 1,
  headlineScale: 1,
  boldText: false,
  headline: "",
  topLine: "",
  signOff: "",
  divider: "",
  background: NO_BACKGROUND,
};

/** Nearest preset name for a logo height. */
export function logoSizeFor(height: number): LogoSize {
  return height < (LOGO_PRESETS.s + LOGO_PRESETS.m) / 2 ? "s" : height < (LOGO_PRESETS.m + LOGO_PRESETS.l) / 2 ? "m" : "l";
}

export function clampScale(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 1;
  return Math.round(Math.max(TEXT_SCALE_MIN, Math.min(TEXT_SCALE_MAX, n)) * 100) / 100;
}

export function clampLogoHeight(v: unknown, fallback: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.round(Math.max(LOGO_MIN, Math.min(LOGO_MAX, n)));
}

/** Characters that print as black blobs (colour emoji) or empty boxes. */
const NO_PRINT = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}\u{E000}-\u{F8FF}\u{1D400}-\u{1D7FF}\p{Cc}]/u;

/** "Emoji ... print as black blobs" when the text has a character that won't print well. */
export function printProblem(text: string): string | null {
  const t = text.replace(/\n/g, " ");
  const m = t.match(NO_PRINT);
  return m ? `\u201c${m[0]}\u201d won't print well (emoji print as black blobs). Use the symbols below instead.` : null;
}

// ---------------------------------------------------------------- eBay-safe check

const BLOCKS: Array<[RegExp, string]> = [
  [/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|shop|store|co|io|us|biz|me|ly|link)\b/i, "web links"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "email addresses"],
  [/(^|\s)@[a-z0-9_.]{2,}/i, "@handles"],
  [/(\d[\s().-]*){7,}/, "phone numbers"],
  [/feedback/i, "asking for feedback"],
  [/\b(5|five)[\s-]*stars?\b|\bstars?\s+rating\b|\brate\s+(us|me)\b/i, "asking for star ratings"],
  [/\bpositive\s+(review|rating|feedback)s?\b/i, "asking for good reviews"],
  [/\b(instagram|insta|ig|tiktok|tik tok|facebook|fb|snapchat|twitter|whatsapp|depop|poshmark|mercari|etsy|venmo|cash\s?app|cashapp|paypal|zelle)\b/i, "other sites or payment apps"],
  [/\b(off|outside( of)?)\s+ebay\b|\bbuy\s+direct\b|\bdirectly\s+from\s+me\b/i, "selling outside eBay"],
];

/** Words in a card text that eBay doesn't allow on package inserts.
 *  Returns plain-English reasons with the words that matched; [] = OK. */
export function blockedReasons(raw: string): Array<{ reason: string; words: string }> {
  const out: Array<{ reason: string; words: string }> = [];
  // Look-alike letters ("＠shop", "site．com", fancy-text alphabets) read as plain ones.
  const text = raw.normalize("NFKC");
  const stars = text.match(/([★☆✦✧✶*]\s*){4,}/);
  if (stars) out.push({ reason: "rows of stars (they read as asking for a rating)", words: stars[0].trim() });
  for (const [re, reason] of BLOCKS) {
    const m = text.match(re);
    if (m) out.push({ reason, words: m[0].trim() });
  }
  return out;
}

/** "review" is often harmless ("I review every piece"), so it only warns. */
export function softWarning(text: string): string | null {
  return /\breviews?\b/i.test(text) ? "Careful with \u201creview\u201d: eBay doesn't allow asking buyers for reviews or feedback on package inserts." : null;
}

// ---------------------------------------------------------------- fill-ins

/** First word of the buyer's name, tidied ("JESSICA M SMITH" -> "Jessica"). */
export function firstName(full: string | null | undefined): string {
  const w = (full ?? "").trim().split(/\s+/)[0] ?? "";
  if (!/^[\p{L}'-]{2,20}$/u.test(w)) return "";
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Fills {name} and {shop}. Blank name drops ", {name}" (and a lone {name});
 *  blank shop reads "our shop". */
export function fillNote(text: string, name: string, shop: string): string {
  let s = text;
  if (name) s = s.replace(/\{name\}/g, name);
  else s = s.replace(/,?\s*\{name\}/g, "");
  s = s.replace(/\{shop\}/g, shop.trim() || "our shop");
  return s.replace(/\s{2,}/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
}

/** Care tip for an order (the priciest item's kind). */
export function careTipFor(kind: string | null, title: string | null | undefined): string {
  if (title && /\bleather\b/i.test(title) && (!kind || kind === "jacket" || kind === "bag" || kind === "shoes")) return CARE_TIP_BY_KIND.leather;
  return (kind && CARE_TIP_BY_KIND[kind]) || CARE_TIP_BY_KIND.other;
}

// ---------------------------------------------------------------- parse / validate

const LAYOUTS: CardLayout[] = ["classic", "minimal", "bigCoupon"];
const FONTS: CardFont[] = ["clean", "classic", "typewriter"];
const SIZES: LogoSize[] = ["s", "m", "l"];
const CARE: CareMode[] = ["match", "pick", "off"];

const pick = <T extends string>(v: unknown, all: T[], d: T): T => (typeof v === "string" && (all as string[]).includes(v) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

function parseLogo(v: unknown): LogoSettings | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.src !== "string" || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(o.src) || o.src.length > LOGO_MAX_CHARS) return null;
  const d = typeof o.darkness === "number" && Number.isFinite(o.darkness) ? Math.max(-50, Math.min(50, Math.round(o.darkness))) : 0;
  const size = pick(o.size, SIZES, "m");
  const height = clampLogoHeight(o.height, LOGO_PRESETS[size]);
  return { src: o.src, style: pick(o.style, ["solid", "dots"], "solid"), darkness: d, removeBg: bool(o.removeBg, true), invert: bool(o.invert, false), size: logoSizeFor(height), height };
}

/** Stored value -> settings, filling anything missing with the defaults. */
export function cardFromRow(v: unknown): ThankYouCardSettings {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  return {
    paper: pick(o.paper, ["4x6", "letter"], DEFAULT_CARD.paper),
    layout: pick(o.layout, LAYOUTS, DEFAULT_CARD.layout),
    font: pick(o.font, FONTS, DEFAULT_CARD.font),
    logo: parseLogo(o.logo),
    shopName: typeof o.shopName === "string" ? o.shopName.slice(0, SHOP_MAX) : "",
    showName: bool(o.showName, DEFAULT_CARD.showName),
    note: typeof o.note === "string" ? o.note.slice(0, NOTE_MAX) : DEFAULT_CARD.note,
    showCoupon: bool(o.showCoupon, DEFAULT_CARD.showCoupon),
    showHelp: bool(o.showHelp, DEFAULT_CARD.showHelp),
    careMode: pick(o.careMode, CARE, DEFAULT_CARD.careMode),
    careTip: typeof o.careTip === "string" && o.careTip.trim() ? o.careTip.slice(0, 60) : DEFAULT_CARD.careTip,
    textScale: clampScale(o.textScale),
    headlineScale: clampScale(o.headlineScale),
    boldText: bool(o.boldText, DEFAULT_CARD.boldText),
    headline: str(o.headline, HEADLINE_MAX),
    topLine: str(o.topLine, LINE_MAX),
    signOff: str(o.signOff, LINE_MAX),
    divider: str(o.divider, DIVIDER_MAX),
    background: parseBackground(o.background),
  };
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? [...v.replace(/[\r\n]+/g, " ")].slice(0, max).join("") : "";
}

/** The card's own words, by label, for the eBay and print checks. */
export function cardTexts(s: ThankYouCardSettings): Array<[string, string]> {
  return [["note", s.note], ["shop name", s.shopName], ["headline", s.headline], ["top line", s.topLine], ["sign-off", s.signOff], ["divider", s.divider], ["care tip", s.careMode === "pick" ? s.careTip : ""]];
}

/** Validates a save. Returns the cleaned settings or a plain error. */
export function parseCardBody(v: unknown): { value: ThankYouCardSettings } | { error: string } {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o) return { error: "Nothing to save." };
  if (typeof o.note === "string" && o.note.length > NOTE_MAX) return { error: `Keep the note to ${NOTE_MAX} characters.` };
  if (typeof o.shopName === "string" && o.shopName.length > SHOP_MAX) return { error: `Keep the shop name to ${SHOP_MAX} characters.` };
  for (const [k, max, label] of [["headline", HEADLINE_MAX, "headline"], ["topLine", LINE_MAX, "top line"], ["signOff", LINE_MAX, "sign-off"], ["divider", DIVIDER_MAX, "divider"]] as const) {
    if (typeof o[k] === "string" && [...(o[k] as string)].length > max) return { error: `Keep the ${label} to ${max} characters.` };
  }
  if (o.logo != null && !parseLogo(o.logo)) return { error: "That logo couldn't be saved. Try a smaller PNG or JPG." };
  const value = cardFromRow(o);
  for (const [label, text] of cardTexts(value)) {
    const bad = blockedReasons(text);
    if (bad.length) return { error: `eBay doesn't allow ${bad.map((b) => b.reason).join(", ")} on package inserts. Take out \u201c${bad[0].words}\u201d from the ${label}.` };
    const np = printProblem(text);
    if (np) return { error: `In the ${label}: ${np}` };
  }
  return { value };
}

// ---------------------------------------------------------------- card content

export interface CardCoupon { percent: number; code: string; minSpend: number; terms: string }

export interface CardOrder {
  /** Buyer's full name as eBay sent it (first word used). */
  buyerName?: string | null;
  /** Titles in the order, priciest first (for the care tip). */
  titles?: string[];
  kind?: string | null;
}

export interface CardContent {
  headline: string;
  /** true when the headline is the built-in one (layouts may restyle it). */
  defaultHeadline?: boolean;
  topLine?: string | null;
  signOff?: string | null;
  divider?: string | null;
  note: string;
  coupon: CardCoupon | null;
  help: string | null;
  care: string | null;
}

export function cardContent(s: ThankYouCardSettings, order: CardOrder, coupon: CardCoupon | null): CardContent {
  const name = s.showName ? firstName(order.buyerName) : "";
  const care = s.careMode === "off" ? null : s.careMode === "pick" ? s.careTip : careTipFor(order.kind ?? null, order.titles?.[0]);
  const own = (s.headline ?? "").trim();
  return {
    headline: own ? fillNote(own, name, s.shopName) : name ? `Thank you, ${name}!` : "Thank you!",
    defaultHeadline: !own,
    topLine: s.topLine?.trim() ? fillNote(s.topLine, name, s.shopName) : null,
    signOff: s.signOff?.trim() ? fillNote(s.signOff, name, s.shopName) : null,
    divider: s.divider?.trim() || null,
    note: fillNote(s.note, name, s.shopName),
    coupon: s.showCoupon ? coupon : null,
    help: s.showHelp ? HELP_LINE : null,
    care,
  };
}

/** One card per order (lines of a combined order share a box), in the order
 *  given; the care tip comes from the priciest item. */
export function cardOrders<T extends { orderId?: string | null; price: number; title: string; address: { name: string } | null }>(rows: T[], keyOf: (r: T) => string): CardOrder[] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = r.orderId || keyOf(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((g) => {
    const byPrice = [...g].sort((a, b) => b.price - a.price);
    return { buyerName: g[0].address?.name ?? null, titles: byPrice.map((r) => r.title), kind: garmentKind(null, byPrice[0].title) };
  });
}
