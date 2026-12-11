// Round 5 #7: title words from the seller's OWN sales (never eBay comps).
// Words that show up in titles that sold more often than in titles still
// sitting unsold are passed to the AI as a hint: "use one only if THIS
// item's photos show it". Grouped by item type so a tee hint never lands on
// a jacket. Pure: the server loader is in selling-words-server.ts.

export interface WordRow {
  title: string | null;
  item_type: string | null;
  sold: boolean;
}

export interface SellingWord {
  word: string;
  soldCount: number;
  /** Share of sold titles with the word divided by share of unsold ones (unsold share floored). */
  lift: number;
}

export interface SellingWordsByType {
  itemType: string;
  sold: number;
  words: SellingWord[];
}

export const MIN_SOLD_PER_TYPE = 4;
export const MIN_WORD_SOLD = 2;
export const MIN_LIFT = 1.5;
export const MAX_WORDS = 5;
export const MAX_TYPES = 6;
export const MAX_PROMPT = 500;

// Words that say nothing to a buyer, plus size and condition noise.
const STOP = new Set([
  "the", "and", "for", "with", "from", "size", "mens", "men", "men's", "womens", "women", "women's", "unisex",
  "adult", "new", "nwt", "used", "pre", "owned", "preowned", "good", "great", "condition", "item", "lot",
  "xs", "xxs", "small", "medium", "large", "xl", "xxl", "xxxl", "2xl", "3xl", "4xl", "5xl", "one", "fits",
  "fit", "color", "colour", "black", "white", "blue", "red", "green", "gray", "grey", "navy", "brown", "pink",
  "purple", "orange", "yellow", "beige", "tan", "multicolor", "unbranded", "shirt", "tee", "t-shirt", "jacket",
  "pants", "jeans", "hoodie", "sweatshirt", "sweater", "dress", "shorts", "top", "coat", "skirt", "polo", "vest",
]);

export function titleWords(title: string): string[] {
  const out = new Set<string>();
  for (const raw of title.toLowerCase().split(/[^a-z0-9'&-]+/)) {
    const w = raw.replace(/^['-]+|['-]+$/g, "");
    if (w.length < 3 || STOP.has(w) || STOP.has(w.replace(/e?s$/, "")) || STOP.has(w.replace(/s$/, "")) || /^\d+$/.test(w) || /^\d+(x|xl|in|")?$/.test(w)) continue;
    out.add(w);
  }
  return [...out];
}

const typeKey = (t: string | null) => (t ?? "").trim();

export function sellingWords(rows: WordRow[]): SellingWordsByType[] {
  const byType = new Map<string, { sold: string[][]; unsold: string[][] }>();
  for (const r of rows) {
    const t = typeKey(r.item_type);
    if (!t || !r.title?.trim()) continue;
    const g = byType.get(t) ?? { sold: [], unsold: [] };
    (r.sold ? g.sold : g.unsold).push(titleWords(r.title));
    byType.set(t, g);
  }
  const result: SellingWordsByType[] = [];
  for (const [itemType, g] of byType) {
    if (g.sold.length < MIN_SOLD_PER_TYPE) continue;
    const soldCounts = new Map<string, number>();
    const unsoldCounts = new Map<string, number>();
    for (const ws of g.sold) for (const w of ws) soldCounts.set(w, (soldCounts.get(w) ?? 0) + 1);
    for (const ws of g.unsold) for (const w of ws) unsoldCounts.set(w, (unsoldCounts.get(w) ?? 0) + 1);
    const words: SellingWord[] = [];
    for (const [word, c] of soldCounts) {
      if (c < MIN_WORD_SOLD) continue;
      const soldShare = c / g.sold.length;
      // Floor the unsold share at half an item so a word never seen unsold isn't infinite.
      const unsoldShare = Math.max(unsoldCounts.get(word) ?? 0, 0.5) / Math.max(g.unsold.length, 1);
      const lift = Math.round((soldShare / unsoldShare) * 10) / 10;
      if (lift >= MIN_LIFT) words.push({ word, soldCount: c, lift });
    }
    words.sort((a, b) => b.soldCount - a.soldCount || b.lift - a.lift || a.word.localeCompare(b.word));
    if (words.length) result.push({ itemType, sold: g.sold.length, words: words.slice(0, MAX_WORDS) });
  }
  return result.sort((a, b) => b.sold - a.sold).slice(0, MAX_TYPES);
}

export function sellingWordsPromptText(groups: SellingWordsByType[]): string {
  if (!groups.length) return "";
  const head = "\n\nWords that show up in THIS seller's titles that SOLD (their own sales), by item type. Put one in the title only if this item's photos clearly show it is true; never add a word just because it sells:";
  let text = head;
  for (const g of groups) {
    const line = `\n- ${g.itemType}: ${g.words.map((w) => w.word).join(", ")}`;
    if (text.length + line.length > MAX_PROMPT) break;
    text += line;
  }
  return text === head ? "" : text;
}
