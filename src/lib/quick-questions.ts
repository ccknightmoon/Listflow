// One-tap answers for the things only the seller can settle (Dec 31, 2026,
// Sel: "if there's any doubts, it should be super quick to be able to fix the
// issue"). Turns the reasons an item isn't Ready into questions whose answers
// are buttons, for the review card and the short rows in the list. A reason
// with no safe one-tap answer stays in words and opens the item. Nothing is
// ever answered for the seller. Pure, tested.
import { moneyText } from "@/lib/offer-floor";
import { toNinetyNine } from "@/lib/price-autopilot";
import { rareApplies, rareLowOf, rarePrice, soldSearchUrl } from "@/lib/rare-check";

export type QuickKey = "price" | "genuine" | "size" | "sku" | "duplicate" | "mixed" | "kids";

export interface QuickChoice {
  /** On the button. */
  label: string;
  /** Sent back when tapped: a price, a size, a SKU, or "yes". */
  value: string;
}

export interface QuickQuestion {
  key: QuickKey;
  text: string;
  choices: QuickChoice[];
  /** Something to look at first (opens beside the app; answers nothing). */
  link?: { label: string; href: string };
}

export interface QuickInput {
  /** Why it isn't ready, in plain words. */
  reasons: string[];
  /** The price on the card now. */
  price: number | null;
  size?: string | null;
  /** eBay's size list, when only those are taken. */
  sizeOptions?: string[] | null;
  /** The number this item should have, and what its SKU photo reads. */
  skuSuggest?: string | null;
  skuRead?: string | null;
  /** Words for eBay's sold listings, for an item that could be rare. */
  soldSearch?: string | null;
  /** Which answers this screen can save (missing = all). */
  can?: QuickKey[];
}

export interface QuickResult {
  questions: QuickQuestion[];
  /** Reasons no button covers: said in words, fixed in the full card. */
  rest: string[];
}

const LETTERS = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
const DUPLICATE = "Looks like something you already have";
const money = (n: number) => `$${moneyText(n)}`;

function amount(s: string | undefined): number | null {
  const n = Number((s ?? "").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The other price named in a price warning (price-autopilot.ts words): the seller's usual one, or eBay's. */
export function otherPrice(warning: string): { price: number; whose: "usual" | "ebay" } | null {
  const usual = amount(warning.match(/far over your usual \$([\d,]+(?:\.\d+)?)/)?.[1]);
  if (usual) return { price: usual, whose: "usual" };
  const ebay = amount(warning.match(/under today's eBay prices \(\$([\d,]+(?:\.\d+)?)\)/)?.[1]);
  return ebay ? { price: toNinetyNine(ebay), whose: "ebay" } : null;
}

const KIDS = /^The tag says (.+), but it's set up as an adult size/;
const isPrice = (r: string) => /^The price is a guess/.test(r) || otherPrice(r) !== null || rareLowOf(r) !== null;
const isSize = (r: string) => /^(Couldn't read the size on the tag|Between \S+ and \S+ by the measurements|No size tag\b|Size wasn't read from a tag)/.test(r);

function sizeButtons(i: QuickInput, reasons: string[]): QuickChoice[] {
  const now = (i.size ?? "").trim();
  const allowed = (s: string) => !i.sizeOptions?.length || i.sizeOptions.some((o) => o.toLowerCase() === s.toLowerCase());
  const pair = reasons.map((r) => r.match(/^Between (\S+) and (\S+) by/)).find(Boolean);
  let list: string[] = pair ? [pair[1], pair[2]] : [];
  if (now && !list.some((s) => s.toUpperCase() === now.toUpperCase())) {
    // No pair (or the size was changed since): the size now, with one up and one down.
    const at = LETTERS.indexOf(now.toUpperCase());
    list = at >= 0 ? [LETTERS[at - 1], now, LETTERS[at + 1]].filter((x): x is string => !!x) : [now];
  }
  const order = (s: string) => LETTERS.indexOf(s.toUpperCase());
  return list.filter(allowed).sort((a, b) => order(a) - order(b)).map((s) => ({ label: s, value: s }));
}

/** The question over the size buttons, with what the tape says. */
function sizeText(reasons: string[]): string {
  const pit = reasons.join(" ").match(/\((\d+(?:\.\d+)?)" (pit to pit|waist)/);
  const unread = reasons.some((r) => /^Couldn't read/.test(r));
  const why = unread ? " The tag is hard to read." : " It wasn't read from a tag.";
  return `Which size?${why}${pit ? ` It measures ${pit[1]}" ${pit[2]}.` : ""}`;
}

type Asked = Omit<QuickQuestion, "key">;

function priceQuestion(now: number, reasons: string[], soldSearch?: string | null): Asked {
  const right = [{ label: `${money(now)} is right`, value: moneyText(now) }];
  const rare = reasons.find((r) => rareLowOf(r) !== null);
  if (rare) {
    const up = rarePrice(rareLowOf(rare)!);
    const href = soldSearchUrl(soldSearch);
    return {
      text: rare,
      choices: [{ label: `Keep ${money(now)}`, value: moneyText(now) }, { label: `Make it ${money(up)}`, value: moneyText(up) }],
      ...(href ? { link: { label: "See what they sold for on eBay", href } } : {}),
    };
  }
  const other = reasons.map(otherPrice).find(Boolean) ?? null;
  if (!other) return { text: "Is this price right?", choices: right };
  const usual = other.whose === "usual";
  const text = `Which price? eBay sellers ask ${usual ? "far more" : "more"} than you usually do.`;
  if (Math.abs(other.price - now) < 0.01) return { text, choices: right };
  return {
    text,
    choices: [
      { label: `${money(now)} ${usual ? "like eBay" : "as usual"}`, value: moneyText(now) },
      { label: `${money(other.price)} ${usual ? "as usual" : "like eBay"}`, value: moneyText(other.price) },
    ],
  };
}

export function quickQuestions(i: QuickInput): QuickResult {
  const questions: QuickQuestion[] = [];
  // A price raised since (here or in the editor) has already answered "could be rare".
  let rest = [...new Set(i.reasons)].filter((r) => { const low = rareLowOf(r); return low === null || rareApplies(low, i.price); });
  const ask = (key: QuickKey, covers: (r: string) => boolean, make: (mine: string[]) => Asked | null) => {
    const mine = rest.filter(covers);
    if (!mine.length || (i.can && !i.can.includes(key))) return;
    const q = make(mine);
    if (!q || !q.choices.length) return;
    questions.push({ key, ...q });
    rest = rest.filter((r) => !mine.includes(r));
  };

  ask("mixed", (r) => /^Check the photos: they look like more than one item/.test(r), () => ({
    text: "The photos look like more than one item.",
    choices: [{ label: "They're all one item", value: "yes" }],
  }));
  ask("genuine", (r) => /^Confirm this .+ is genuine/.test(r), (mine) => ({
    text: `Is this ${mine[0].match(/^Confirm this (.+) is genuine/)![1]} genuine? It's often faked, so check the tag first.`,
    choices: [{ label: "I checked it's genuine", value: "yes" }],
  }));
  ask("kids", (r) => KIDS.test(r), (mine) => {
    const size = mine[0].match(KIDS)![1];
    return {
      text: `The tag says ${size}, a child's size, but it's set up as an adult size.`,
      choices: [{ label: `Make it ${size}`, value: "kids" }, { label: "Keep it adult", value: "adult" }],
    };
  });
  ask("size", isSize, (mine) => ({ text: sizeText(mine), choices: sizeButtons(i, mine) }));
  ask("price", isPrice, (mine) => (i.price ? priceQuestion(i.price, mine, i.soldSearch) : null));
  ask("sku", (r) => /^No SKU yet/.test(r), () => {
    const nums = [...new Set([i.skuSuggest, i.skuRead].filter((x): x is string => !!x))];
    return {
      text: nums.length > 1 ? `No SKU yet. ${nums[0]} is next in the row, and the photo reads ${nums[1]}.` : "No SKU yet. Is it this one?",
      choices: nums.map((n) => ({ label: `Use ${n}`, value: n })),
    };
  });
  ask("duplicate", (r) => r.startsWith(DUPLICATE) || /^Looks like (SKU |“)/.test(r), (mine) => ({
    text: `${(mine.find((r) => r !== DUPLICATE) ?? mine[0]).replace(/\.$/, "")}.`,
    choices: [{ label: "It's a different item", value: "yes" }],
  }));
  return { questions, rest };
}
