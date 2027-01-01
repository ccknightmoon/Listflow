// Ask-first automations (Dec 10, 2026, Sel). Pure + tested: modes, the
// proposal summary ("what will change, why, what it means for your money")
// and expiry. Server code: approvals-server.ts.
//
// Rules (Sel's words): before Listflow changes anything by itself it asks
// first, showing what it will change, why, and how it helps. A Settings
// switch lets a seller who trusts it make it fully automatic. Asking is the
// default for every seller; a missing/unreadable setting means "ask".
import { estimateEbayFee, EBAY_STANDARD_FEE_PERCENT } from "@/lib/ebay-fees";

export const APPROVAL_KINDS = ["price_drops", "promoted", "watcher_offers", "smart_relist", "buyer_feedback"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type ApprovalMode = "ask" | "auto";
export type ApprovalModes = Record<ApprovalKind, ApprovalMode>;

/** Advisor round 4 (Dec 11, 2026): these always ask; there's no automatic mode for them. */
export const ASK_ONLY_KINDS = ["list_drafts", "cover_photos", "last_chance"] as const;
export type AskOnlyKind = (typeof ASK_ONLY_KINDS)[number];
/** Every kind of request the Approvals screen can show. */
export type ProposalKind = ApprovalKind | AskOnlyKind;

export const APPROVAL_LABELS: Record<ProposalKind, { title: string; what: string }> = {
  list_drafts: { title: "List drafts", what: "List ready drafts on eBay, a few each day" },
  cover_photos: { title: "Better first photo", what: "Move the best photo to the front on older listings" },
  last_chance: { title: "Last-chance auction", what: "Turn year-old items with no watchers into a 7-day auction" },
  price_drops: { title: "Price drops", what: "Lower prices on items that haven't sold (quiet drops and eBay sales)" },
  promoted: { title: "Promoted listings", what: "Add new items to your Promoted listings campaign" },
  watcher_offers: { title: "Offers to watchers", what: "Send a discount to people watching an item" },
  smart_relist: { title: "Smart relist", what: "End stale listings and list them again as new" },
  buyer_feedback: { title: "Buyer feedback", what: "Leave positive feedback for buyers who paid" },
};

export const ASK_ALL: ApprovalModes = { price_drops: "ask", promoted: "ask", watcher_offers: "ask", smart_relist: "ask", buyer_feedback: "ask" };

/**
 * Price drops on items at or over this price always wait for a tap, even in
 * automatic mode (review round 3: a $1,499.99 item dropped $250 by itself).
 */
export const ALWAYS_ASK_OVER = 150;

/** speed_settings.approval -> modes. Anything missing or odd = "ask" (fails safe). */
export function parseApprovalModes(raw: unknown): ApprovalModes {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out = { ...ASK_ALL };
  for (const k of APPROVAL_KINDS) if (o[k] === "auto") out[k] = "auto";
  return out;
}

/** Validates a PATCH: {kind: "ask"|"auto"} pairs, or {all: "ask"|"auto"}. */
export function approvalPatch(current: ApprovalModes, body: unknown): { values: ApprovalModes } | { error: string } {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : null) as Record<string, unknown> | null;
  if (!b) return { error: "Nothing to save." };
  const next = { ...current };
  if ("all" in b) {
    if (b.all !== "ask" && b.all !== "auto") return { error: "Pick Ask first or Automatic." };
    for (const k of APPROVAL_KINDS) next[k] = b.all;
  }
  for (const k of APPROVAL_KINDS) {
    if (!(k in b)) continue;
    if (b[k] !== "ask" && b[k] !== "auto") return { error: `${APPROVAL_LABELS[k].title}: pick Ask first or Automatic.` };
    next[k] = b[k] as ApprovalMode;
  }
  return { values: next };
}

export const allAuto = (m: ApprovalModes) => APPROVAL_KINDS.every((k) => m[k] === "auto");

/** When a proposal stops being valid: just before the next run of the same kind replaces it (~23 h), so a seller who wakes late still has all day. Approving re-checks every item with eBay first. Feedback: 7 days. */
/** minHours: Notifications roundup can stretch it so a request is always seen in a roundup first. */
export function expiresAt(kind: ProposalKind, now: number, minHours = 23): string {
  const h = kind === "buyer_feedback" ? 7 * 24 : Math.max(23, minHours);
  return new Date(now + h * 3_600_000).toISOString();
}

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const cents = (n: number) => Math.round(n * 100);

export interface DropLine { from: number; to: number; ageDays: number | null; watchCount: number | null; sale?: boolean }

/** Your own store's record: drops Listflow made, and how many of those items sold within 14 days. */
export interface DropTrackRecord { drops: number; soldWithin14: number }

/**
 * The "what / why / what it means for your money" lines for a batch of price
 * drops. Only facts from the seller's own data; never invented percentages.
 * The store-proven line appears only with enough history (20+ drops, 5+ sales).
 */
export function dropBenefitLines(lines: DropLine[], feePercent = EBAY_STANDARD_FEE_PERCENT, record?: DropTrackRecord | null): string[] {
  if (!lines.length) return [];
  const n = lines.length;
  const fromT = lines.reduce((a, l) => a + cents(l.from), 0) / 100;
  const toT = lines.reduce((a, l) => a + cents(l.to), 0) / 100;
  const ages = lines.map((l) => l.ageDays).filter((a): a is number => typeof a === "number");
  const watchers = lines.reduce((a, l) => a + (l.watchCount ?? 0), 0);
  const net = lines.reduce((a, l) => a + l.to - estimateEbayFee(l.to, feePercent), 0);
  const sales = lines.filter((l) => l.sale).length;
  const out: string[] = [];
  const ageText = ages.length ? `, listed ${Math.min(...ages)}–${Math.max(...ages)} days` : "";
  out.push(`${n} item${n === 1 ? "" : "s"}${ageText}${watchers ? `, ${watchers} watcher${watchers === 1 ? "" : "s"} in total` : ""}, no sale yet.`);
  out.push(`New prices total ${money(toT)} (now ${money(fromT)}). If they all sell, about ${money(net)} after eBay fees.`);
  out.push(`You give up ${money(fromT - toT)} compared with today's prices, never below your lowest offer or cost.`);
  if (watchers) out.push("People watching these items get eBay's price-drop notice, which often brings them back.");
  if (sales) out.push(`${sales} of them go into an eBay sale, so buyers see the crossed-out price and a "% off" badge.`);
  if (record && record.drops >= 20 && record.soldWithin14 >= 5) {
    const pct = Math.round((record.soldWithin14 / record.drops) * 100);
    out.push(`Your store so far: ${pct}% of items Listflow lowered sold within 14 days (${record.soldWithin14} of ${record.drops}).`);
  }
  return out;
}

export interface OfferLine { price: number; offerPrice: number }
export function offerBenefitLines(lines: OfferLine[], feePercent = EBAY_STANDARD_FEE_PERCENT): string[] {
  if (!lines.length) return [];
  const n = lines.length;
  const t = lines.reduce((a, l) => a + l.offerPrice, 0);
  const off = lines.reduce((a, l) => a + l.price - l.offerPrice, 0);
  const net = lines.reduce((a, l) => a + l.offerPrice - estimateEbayFee(l.offerPrice, feePercent), 0);
  return [
    `${n} item${n === 1 ? " has" : "s have"} people watching who haven't bought.`,
    `eBay sends them a private offer. If every offer is taken: ${money(t)} in sales, about ${money(net)} after eBay fees; you give up ${money(off)}.`,
    "Offers only go to buyers who showed interest (watchers, eBay's own rule), never below your lowest offer or cost, and the regular price stays the same.",
  ];
}

export function relistBenefitLines(n: number): string[] {
  if (!n) return [];
  return [
    `${n} stale listing${n === 1 ? "" : "s"} with no watchers get ended and listed again as new.`,
    "A fresh listing can show up again in \"newly listed\" searches. The price stays the same; old view counts start over.",
    "Items with a buyer's offer waiting are never touched.",
  ];
}

export function promotedBenefitLines(n: number, adRate: number, samplePrice: number | null): string[] {
  if (!n) return [];
  const sample = samplePrice && samplePrice > 0 ? ` On a ${money(samplePrice)} item that's ${money((samplePrice * adRate) / 100)}, paid only if it sells through the ad.` : "";
  return [
    `${n} new item${n === 1 ? "" : "s"} go into your Promoted listings campaign at ${adRate}%.`,
    `eBay shows promoted items higher in search.${sample}`,
  ];
}

export function feedbackBenefitLines(n: number): string[] {
  if (!n) return [];
  return [`${n} buyer${n === 1 ? "" : "s"} paid and haven't got feedback from you yet.`, "Leaving it is a small thank-you and often gets you feedback back. Feedback can't be taken back once left."];
}

/** Items skipped for the same kind in the last 14 days aren't proposed again (or the app asks every morning). */
export const SKIP_MEMORY_DAYS = 14;
export function recentlySkipped(rows: Array<{ ebay_listing_id: string | null; decided_at: string | null }>, now: number): Set<string> {
  const s = new Set<string>();
  for (const r of rows) {
    if (!r.ebay_listing_id || !r.decided_at) continue;
    if (now - Date.parse(r.decided_at) < SKIP_MEMORY_DAYS * 86_400_000) s.add(r.ebay_listing_id);
  }
  return s;
}

/** An approved item still matches eBay: price unchanged since the proposal, and the fresh plan still gives the same new price. */
export function stillMatches(action: { from?: number | null; to?: number | null }, fresh: { from: number; to: number } | undefined): boolean {
  if (!fresh || action.to == null || action.from == null) return false;
  return cents(action.from) === cents(fresh.from) && cents(action.to) === cents(fresh.to);
}

// ---- Round 5: approvals that wait (Dec 11, 2026) ----

export interface PrevPending { listingId: string | null; draftId: string | null; firstAskedAt: string | null; proposalCreatedAt: string }

/** Keeps the day an item was FIRST asked about when a new plan replaces an unanswered one. Returns ISO time per new item (null = new today). */
export function carryFirstAsked(prev: PrevPending[], next: Array<{ listingId: string | null; draftId: string | null }>): Array<string | null> {
  const first = new Map<string, string>();
  for (const p of prev) {
    const at = p.firstAskedAt && Number.isFinite(Date.parse(p.firstAskedAt)) ? p.firstAskedAt : p.proposalCreatedAt;
    for (const key of [p.listingId ? `l:${p.listingId}` : null, p.draftId ? `d:${p.draftId}` : null]) {
      if (!key) continue;
      const had = first.get(key);
      if (!had || Date.parse(at) < Date.parse(had)) first.set(key, at);
    }
  }
  return next.map((n) => (n.listingId && first.get(`l:${n.listingId}`)) || (n.draftId && first.get(`d:${n.draftId}`)) || null);
}

/** "Waiting 3 days" once an item has been asked about for a full day or more. */
export function waitingLabel(firstAskedAt: unknown, now = Date.now()): string | null {
  if (typeof firstAskedAt !== "string") return null;
  const t = Date.parse(firstAskedAt);
  if (!Number.isFinite(t)) return null;
  const days = Math.floor((now - t) / 86_400_000);
  return days >= 1 ? `Waiting ${days} day${days === 1 ? "" : "s"}` : null;
}

/** Drops small enough to go through without asking (the seller's own "small changes" setting). */
export function smallDropIds(items: Array<{ id: string; from: number; to: number; limitedBy?: unknown }>, maxDollars: number): string[] {
  if (!(maxDollars > 0)) return [];
  return items.filter((i) => Number.isFinite(i.from) && Number.isFinite(i.to) && i.to > 0 && i.from < ALWAYS_ASK_OVER && i.from - i.to > 0 && i.from - i.to <= maxDollars + 1e-9).map((i) => i.id);
}

// ---- Offers to watchers, quicker to approve (Jan 1, 2027, Sel) ----

/** Where the "offers ready" alert and the Home row land. */
export const SEND_OFFERS_URL = "/approvals?show=offers";

/**
 * Offers to watchers come first on Approvals: who eBay lets you offer to
 * changes within days, while the other requests keep. They used to sit at the
 * very bottom (newest first, and they're planned the evening before), so price
 * drops were approved on 8 days while the offers under them were never seen.
 */
export function offersFirst<T extends { kind: ProposalKind }>(open: T[]): T[] {
  return [...open.filter((p) => p.kind === "watcher_offers"), ...open.filter((p) => p.kind !== "watcher_offers")];
}

/** An offers plan older than this is checked with eBay again before it's shown as ready to send. */
export const OFFERS_RECHECK_MS = 2 * 3_600_000;
export function offersNeedRecheck(createdAt: string, now = Date.now()): boolean {
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && now - t > OFFERS_RECHECK_MS;
}
