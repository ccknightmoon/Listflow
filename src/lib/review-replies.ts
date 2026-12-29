// Buyers -> Reviews (Dec 22, 2026; Sel's idea, two advisors): which reviews
// need an answer, and a suggested public reply for each. Free word rules, no
// AI: the reply is ready the moment the page opens. "New suggestion" on the
// card can ask the AI instead. Nothing is ever posted without a tap.
//
// eBay replies are public, one per review, and can't be edited or taken
// back, so every template only says things that are true for any seller: no
// promises (refunds, returns, times), no blame, no claims about what the
// listing showed, no names, links or order details.
import { measurementLines, measurementsFrom, type Measurement } from "@/lib/item-specifics";
import type { CommentType, ReceivedFeedback } from "@/lib/ebay-feedback";

/** What Listflow knows about the item, from the seller's own draft. */
export interface ItemFacts {
  title?: string | null;
  kind?: string | null;
  size?: string | null;
  measurements?: string[];
  fabric?: string | null;
}

export type ReviewTopic = "question" | "described" | "condition" | "size" | "packaging" | "shipping" | "item" | "general";

export interface ReviewRead {
  topic: ReviewTopic;
  /** The buyer says something went wrong (also inside a positive review). */
  problem: boolean;
  /** Only an answer from the seller makes sense here (question, problem, neutral, negative). */
  needsReply: boolean;
  /** Short chip on the card; null for plain praise. */
  reason: string | null;
}

export interface SuggestedReply {
  text: string;
  /** Something the seller should look up first ("The size isn't saved for this item."). */
  missing: string | null;
}

/** Reviews older than this never count as waiting for a reply. */
export const REVIEW_REPLY_DAYS = 90;
/** eBay's limit on a public reply. */
export const FEEDBACK_MAX = 500;

// eBay writes these itself; they can't be answered.
const AUTOMATED = /^\s*order (completed|delivered)\b.*\b(tracked|on time|no issues|successfully)\b/i;
export const isAutomatedText = (text: string) => AUTOMATED.test(text);

const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();

const NEGATOR = /\b(no|not|never|without|zero|nothing|none|isn't|wasn't|weren't|aren't|didn't|doesn't|don't|can't|cannot|couldn't|any)\b[^.!,;]{0,18}$/;

/** Any match that isn't switched off by a "no / not / wasn't" just before it. */
function says(t: string, re: RegExp): boolean {
  const g = new RegExp(re.source, "g");
  for (let m = g.exec(t); m; m = g.exec(t)) {
    if (!NEGATOR.test(t.slice(Math.max(0, m.index - 28), m.index))) return true;
    if (m[0] === "") g.lastIndex++;
  }
  return false;
}

const DESCRIBED = /not as (described|pictured|shown|advertised)|\bwrong (item|size|color|colour|shirt|one|thing)\b|\b(fake|counterfeit|misleading|misrepresented|replica)\b|different (item|than|from)/;
const CONDITION = /\b(stains?|stained|holes?|dirty|damaged?|broken|flaws?|defects?|defective|unwearable|mold|moldy|musty|torn|rips?|ripped(?! jeans)|smells?|smelled|stinks?|odor)\b/;
const NICE_SMELL = /\bsmell(s|ed)? (so |really |very )?(great|good|clean|fresh|nice|amazing)\b/g;
const BAD_FIT = /\b(too|bit|little|very|way) (small|big|large|tight|short|long|loose|baggy)\b|\b(runs|ran|fits|fit) (small|big|large|tight|short)\b|\b(doesn't|didn't|does not|did not|won't) fit\b|\b(smaller|bigger|larger|tighter) than\b/;
const PACKAGING = /\b(packag(ing|ed)|re-?packag\w*|packed|wrapped|wrapping|mailer|envelope|poly ?bag)\b|\b(in|inside) (a|an|the|just a|only a) ([a-z]+ ){0,2}(bag|box|sack)\b/;
const PACKAGE_WORD = /\bpackages?\b|\bparcel\b/;
const PACKAGE_BAD = /\b(ripped|torn|crushed|wet|soaked|flimsy|open|opened|thin|poor|poorly|badly|bad|cheap|trash|garbage|grocery|just a|only a|no protection|sloppy|loose|unprotected|dirty|damaged|falling apart)\b|could (be|have been|use|do)\b|\bbetter packag|\bnot (very |so )?(well|properly|carefully|securely) (packed|packaged|wrapped)/;
const PRAISE = /\b(well|great|carefully?|neatly?|nice(ly)?|good|secure(ly)?|perfect(ly)?|excellent|safe(ly)?|fast|quick(ly)?|love[ds]?|awesome|amazing|beautiful(ly)?|thanks?|thank you|recommend|happy|pleased|a\++)(?![a-z])/;
const SHIPPING = /\b(shipping|shipped|ships?|shipment|deliver(y|ed)|arrived|arrival|postage|transit|mail)\b/;
const SLOW = /\b(slow|slowly|delay(ed|s)?|took (forever|too long|so long|a while|weeks|a long time)|never (arrived|came|received|got))\b|\blate\b(?! (19|20)?'?\d0'?s)/;
const UPSET = /\b(disappoint(ed|ing|ment)|unhappy|upset|terrible|horrible|awful|worst|refund|waste of|no response|never (answered|responded|replied)|wouldn't buy|would not buy)\b/;
const ITEM_LOVE = /\b(love[ds]?|great|perfect|beautiful|awesome|amazing|gorgeous|cool|sick|nice|excellent|exactly)\b/;
const ITEM_WORD = /\b(shirt|tee|t-?shirt|tshirt|jacket|coat|hoodie|sweatshirt|sweater|crewneck|jeans|pants|shorts|polo|hat|cap|jersey|vest|flannel|dress|skirt|blouse|top|bag|purse|item|piece|product|it|this|find)\b/;
const ASKS = /\b(what size|which size|what (is|are|was) the (size|measurements?|material|fabric)|how (do|can|would|should) i|can you (tell|send|let)|could you (tell|send|let)|do you (have|know)|is (it|this) (a )?(small|medium|large|xl|2xl|men'?s|women'?s))\b/;

/** Reads one review with word rules. Complaint words beat the star type: a Positive can hold a problem. */
export function readReview(f: Pick<ReceivedFeedback, "commentType" | "text">): ReviewRead {
  const t = norm(f.text).replace(NICE_SMELL, " ");
  const bad = f.commentType !== "POSITIVE";
  const packaging = PACKAGING.test(t);
  const packBad = (packaging || PACKAGE_WORD.test(t)) && says(t, PACKAGE_BAD);
  // "It came in a bag" with no praise anywhere: can't tell, so show it.
  const packUnsure = packaging && !packBad && !PRAISE.test(t);
  const done = (topic: ReviewTopic, problem: boolean, reason: string | null, needs = problem || bad): ReviewRead => ({
    topic, problem, needsReply: needs, reason: reason ?? (f.commentType === "NEGATIVE" ? "Negative" : f.commentType === "NEUTRAL" ? "Neutral" : null),
  });

  if (t.includes("?") || ASKS.test(t)) return done("question", false, "Asks a question", true);
  if (says(t, DESCRIBED) || /not as (described|pictured|shown|advertised)/.test(t)) return done("described", true, "Mentions a problem");
  // Damage words next to the packaging are about the packaging, not the item.
  if (packBad) return done("packaging", true, "Mentions the packaging");
  if (says(t, CONDITION)) return done("condition", true, "Mentions a problem");
  if (says(t, BAD_FIT) || /\b(doesn't|didn't|does not|did not|won't) fit\b/.test(t)) return done("size", true, "Mentions the fit");
  if (says(t, SLOW) || /never (arrived|came|received|got)/.test(t)) return done("shipping", true, "Mentions slow shipping");
  if (says(t, UPSET)) return done("general", true, "Mentions a problem");
  if (packUnsure) return done("packaging", false, "Mentions the packaging", true);
  if (bad) {
    const topic: ReviewTopic = packaging ? "packaging" : /\b(size|fit|fits|sizing)\b/.test(t) ? "size" : SHIPPING.test(t) ? "shipping" : "general";
    return done(topic, true, null);
  }
  if (packaging) return done("packaging", false, null);
  if (/\b(fit|fits|size)\b/.test(t)) return done("size", false, null);
  if (ITEM_LOVE.test(t) && ITEM_WORD.test(t) && !/\b(seller|transaction|service)\b/.test(t) && !SHIPPING.test(t)) return done("item", false, null);
  if (SHIPPING.test(t)) return done("shipping", false, null);
  return done("general", false, null);
}

export type AskedAbout = "size" | "measurements" | "fabric" | null;

/** Which saved fact a question is about (null = something else). */
export function askedAbout(text: string): AskedAbout {
  const t = norm(text);
  if (/\b(measure(d|ments?)?|pit to pit|p2p|ptp|chest|inseam|waist|sleeves?|shoulders?|length|how (long|wide|big)|inches|dimensions)\b/.test(t)) return "measurements";
  if (/\b(fabric|material|cotton|polyester|wool|made (of|from))\b/.test(t)) return "fabric";
  if (/\b(size|sizes|sizing|fit|fits|small|medium|large|xl|xxl|2xl|3xl)\b/.test(t)) return "size";
  return null;
}

const MISSING: Record<Exclude<AskedAbout, null>, string> = {
  size: "The size isn't saved for this item. Check it before you answer.",
  measurements: "There are no measurements saved for this item. Measure it before you answer.",
  fabric: "The fabric isn't saved for this item. Check the tag before you answer.",
};

/** The answer to a question, only from saved facts. null = Listflow doesn't know. */
export function factAnswer(text: string, facts: ItemFacts): string | null {
  const about = askedAbout(text);
  const size = facts.size?.trim() || null;
  const lines = (facts.measurements ?? []).map((l) => l.replace(":", "")).join(", ");
  const measured = lines ? `Measured laid flat: ${lines}.` : null;
  if (about === "size") return size ? [`It's tagged size ${size}.`, measured].filter(Boolean).join(" ") : null;
  if (about === "measurements") return measured;
  if (about === "fabric") return facts.fabric?.trim() ? `The tag says ${facts.fabric.trim()}.` : null;
  return null;
}

export function missingFact(text: string, facts: ItemFacts): string | null {
  const about = askedAbout(text);
  return about && !factAnswer(text, facts) ? MISSING[about] : null;
}

/** "Polo" -> "polo", "T-Shirt" -> "t-shirt"; odd or long kinds are left out. */
function kindWord(kind: string | null | undefined): string {
  const k = (kind ?? "").trim().toLowerCase();
  return /^[a-z][a-z -]{2,18}$/.test(k) ? `the ${k}` : "it";
}

/** Suggested public reply, ready to edit. */
export function suggestReviewReply(f: Pick<ReceivedFeedback, "commentType" | "text">, facts: ItemFacts = {}): SuggestedReply {
  const r = readReview(f);
  const say = (text: string, missing: string | null = null): SuggestedReply => ({ text, missing });
  if (r.topic === "question") {
    const answer = factAnswer(f.text, facts);
    if (answer) return say(`Thank you for asking! ${answer}`);
    return say("Thank you for your feedback! Please send me a message on eBay about your question and I'll check for you.", missingFact(f.text, facts) ?? "Listflow can't answer this one from the listing. Add the answer if you know it.");
  }
  if (r.problem) {
    if (r.topic === "described") return say("I'm sorry it wasn't what you expected. Please message me on eBay so I can look into it.");
    if (r.topic === "condition") return say("I'm sorry the condition was a letdown. Please message me on eBay with the details so I can look into it.");
    if (r.topic === "size") return say("I'm sorry the fit wasn't right. Please message me on eBay and I'll go over the options with you.");
    if (r.topic === "packaging") return say("Thank you for telling me about the packaging. I'm sorry it wasn't what you expected. Please message me on eBay if anything arrived damaged.");
    if (r.topic === "shipping") return say("I'm sorry about the wait, and thank you for your patience. Please message me on eBay if you still need help with it.");
    return say("I'm sorry this wasn't a better experience. Please message me on eBay so I can look into it.");
  }
  if (r.topic === "packaging") return r.needsReply ? say("Thank you for the feedback on the packaging, I appreciate it!") : say("Thank you! I'm glad it arrived well packed. Enjoy it!");
  if (r.topic === "shipping") return say(/\b(fast|quick|quickly|early|speedy|prompt)\b/.test(norm(f.text)) ? "Thank you! Glad it got to you quickly. Enjoy it!" : "Thank you! Glad it got to you. Enjoy it!");
  if (r.topic === "size") return say("Thank you! Glad you're happy with the fit. Enjoy it!");
  if (r.topic === "item") return say(`Thank you! So glad you like ${kindWord(facts.kind)}. Enjoy it!`);
  return say("Thank you, I appreciate it!");
}

export interface ReviewCardData extends ReceivedFeedback, Pick<ReviewRead, "needsReply" | "reason"> {
  suggestion: string;
  missing: string | null;
  thumbnail: string | null;
}

export interface ItemRow {
  ebay_listing_id?: string | null;
  title?: string | null;
  item_type?: string | null;
  size?: string | null;
  material?: string | null;
  thumbnail_url?: string | null;
  item_specifics?: unknown;
}

/** The facts an answer may use, from a drafts row. */
export function factsFromDraft(row: ItemRow | null | undefined): ItemFacts {
  if (!row) return {};
  const spec = (row.item_specifics && typeof row.item_specifics === "object" ? row.item_specifics : {}) as { measurements?: unknown; aspects?: Record<string, unknown> };
  const saved = Array.isArray(spec.measurements) ? (spec.measurements as Measurement[]) : [];
  const raw: Partial<Record<Measurement["key"], unknown>> = {};
  for (const m of saved) if (m && typeof m === "object" && typeof m.inches === "number") raw[m.key] = m.inches;
  const approx = new Set(saved.filter((m) => m?.approx).map((m) => m.key));
  const asp = (name: string) => { const v = spec.aspects?.[name]; const x = Array.isArray(v) ? v.filter((i) => typeof i === "string").join(", ") : v; return typeof x === "string" && x.trim() ? x.trim() : null; };
  return {
    title: row.title ?? null,
    kind: row.item_type ?? null,
    size: row.size?.trim() || asp("Size"),
    measurements: measurementLines(measurementsFrom(raw).map((m) => ({ ...m, approx: approx.has(m.key) }))),
    fabric: row.material?.trim() || asp("Material"),
  };
}

/** Everything one card needs. `done` = reviews the seller marked "No reply needed". */
export function reviewCard(f: ReceivedFeedback, row: ItemRow | null, done: ReadonlySet<string>, now = Date.now()): ReviewCardData {
  const read = readReview(f);
  const s = suggestReviewReply(f, factsFromDraft(row));
  const at = f.enteredAt ? Date.parse(f.enteredAt) : NaN;
  const recent = Number.isFinite(at) && now - at <= REVIEW_REPLY_DAYS * 86_400_000;
  return {
    ...f,
    listingTitle: f.listingTitle ?? row?.title ?? null,
    needsReply: read.needsReply && !f.replied && !f.automated && recent && !done.has(f.feedbackId),
    reason: read.reason,
    suggestion: s.text,
    missing: s.missing,
    thumbnail: row?.thumbnail_url ?? null,
  };
}

/** Positive / neutral / negative in the last 90 days. */
export function reviewCounts(list: Array<{ commentType: CommentType; enteredAt: string | null }>, now = Date.now()): { positive: number; neutral: number; negative: number } {
  const c = { positive: 0, neutral: 0, negative: 0 };
  for (const f of list) {
    const at = f.enteredAt ? Date.parse(f.enteredAt) : NaN;
    if (Number.isFinite(at) && now - at <= REVIEW_REPLY_DAYS * 86_400_000) c[f.commentType.toLowerCase() as keyof typeof c]++;
  }
  return c;
}

/** Reviews the seller marked "No reply needed" (speed_settings.reviewsDone, newest last). */
export function parseReviewsDone(raw: unknown): string[] {
  const v = raw && typeof raw === "object" ? (raw as { reviewsDone?: unknown }).reviewsDone : null;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x)).slice(-300) : [];
}

/** A public reply may not hold links or contact details (eBay feedback policy). */
export function publicReplyProblem(text: string): string | null {
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|shop|store|co|io)\b/i.test(text)) return "eBay doesn't allow links in a reply. Take the link out and try again.";
  if (/[\w.+-]+@[\w-]+\.\w+/.test(text) || /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/.test(text)) return "eBay doesn't allow emails or phone numbers in a reply. Take them out and try again.";
  return null;
}
