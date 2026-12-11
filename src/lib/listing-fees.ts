// Listing-fee guard (advisor idea 1). Pure; read-only.
// eBay gives each Store plan a number of free ("zero insertion fee")
// fixed-price listings a month; past that every listing AND every monthly
// Good 'Til Cancelled renewal costs an insertion fee. A store with more live
// listings than its free allowance pays every month for items that sit.
// Numbers: eBay US Store fees page (help id 4809), checked Dec 2026.
// Clothing is NOT one of the "select categories" with extra free listings.

export type StorePlan = "none" | "starter" | "basic" | "premium" | "anchor" | "enterprise";

export interface PlanInfo { label: string; freePerMonth: number; feeEach: number }

export const STORE_PLANS: Record<StorePlan, PlanInfo> = {
  none: { label: "No Store", freePerMonth: 250, feeEach: 0.35 },
  starter: { label: "Starter", freePerMonth: 250, feeEach: 0.30 },
  basic: { label: "Basic", freePerMonth: 1000, feeEach: 0.25 },
  premium: { label: "Premium", freePerMonth: 10000, feeEach: 0.10 },
  anchor: { label: "Anchor", freePerMonth: 25000, feeEach: 0.05 },
  enterprise: { label: "Enterprise", freePerMonth: 100000, feeEach: 0.05 },
};

export const isStorePlan = (v: unknown): v is StorePlan => typeof v === "string" && v in STORE_PLANS;

/**
 * The Store plan from eBay's subscription answer (Account API
 * GET /sell/account/v1/subscription, or GetUser UserSubscription codes like
 * EBayStoreBasic). Tolerant of how eBay spells it; null = can't tell.
 */
export function planFromSubscription(data: unknown): StorePlan | null {
  const subs: unknown[] = Array.isArray((data as { subscriptions?: unknown })?.subscriptions)
    ? ((data as { subscriptions: unknown[] }).subscriptions)
    : Array.isArray(data) ? data : [data];
  let sawStoreList = false;
  for (const s of subs) {
    const o = (s && typeof s === "object" ? s : { subscriptionLevel: s }) as Record<string, unknown>;
    const type = String(o.subscriptionType ?? "").toUpperCase();
    const level = String(o.subscriptionLevel ?? o.level ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    const isStore = type.includes("STORE") || level.includes("STORE");
    if (!isStore) continue;
    sawStoreList = true;
    if (level.includes("ENTERPRISE")) return "enterprise";
    if (level.includes("ANCHOR")) return "anchor";
    if (level.includes("PREMIUM") || level.includes("FEATURED")) return "premium";
    if (level.includes("BASIC")) return "basic";
    if (level.includes("STARTER")) return "starter";
  }
  // eBay answered with a subscription list that has no Store in it.
  return Array.isArray((data as { subscriptions?: unknown })?.subscriptions) && !sawStoreList ? "none" : null;
}

export interface FeeEstimate {
  plan: StorePlan;
  planLabel: string;
  free: number;
  /** Listings that count this month: every live listing renews once in 30 days. */
  counted: number;
  over: number;
  monthlyCost: number;
  feeEach: number;
  /** Real insertion fees eBay charged in the last 30 days (null = couldn't read). */
  paidLast30: number | null;
  verdict: "under" | "close" | "over";
  message: string;
}

const money = (x: number) => `$${x.toFixed(2)}`;

export function estimateFees(plan: StorePlan, liveCount: number, paidLast30: number | null): FeeEstimate {
  const p = STORE_PLANS[plan];
  const counted = Math.max(0, Math.round(liveCount));
  const over = Math.max(0, counted - p.freePerMonth);
  const monthlyCost = Math.round(over * p.feeEach * 100) / 100;
  const verdict: FeeEstimate["verdict"] = over > 0 ? "over" : counted >= p.freePerMonth * 0.9 ? "close" : "under";
  const message = verdict === "over"
    ? `You have ${counted.toLocaleString("en-US")} live listings and your ${p.label} plan includes ${p.freePerMonth.toLocaleString("en-US")} free a month. Each renewal past that costs ${money(p.feeEach)}: about ${money(monthlyCost)} a month for ${over.toLocaleString("en-US")} listings.`
    : verdict === "close"
      ? `You're close to your ${p.label} plan's ${p.freePerMonth.toLocaleString("en-US")} free listings (${counted.toLocaleString("en-US")} live). New listings past that cost ${money(p.feeEach)} each a month.`
      : `You're inside your ${p.label} plan's ${p.freePerMonth.toLocaleString("en-US")} free listings (${counted.toLocaleString("en-US")} live). No listing fees.`;
  return { plan, planLabel: p.label, free: p.freePerMonth, counted, over, monthlyCost, feeEach: p.feeEach, paidLast30, verdict, message };
}

/** Real insertion fees in eBay Finances (NON_SALE_CHARGE, fee type INSERTION_FEE), net of credits, in dollars. */
export function insertionFeesPaid(ledger: Array<{ type: string; feeType: string | null; amountCents: number; date: string }>, startMs: number, endMs: number): number {
  let cents = 0;
  for (const t of ledger) {
    if (t.type !== "NON_SALE_CHARGE" || !/INSERTION/i.test(t.feeType ?? "")) continue;
    const ms = Date.parse(t.date);
    if (!Number.isFinite(ms) || ms < startMs || ms >= endMs) continue;
    cents += -t.amountCents;
  }
  return Math.max(0, cents) / 100;
}

export interface TrimItem { listingId: string; draftId: string | null; title: string; price: number; listedAt: string | null; views: number | null; watchers: number | null }
export interface TrimCandidate extends TrimItem { ageDays: number; reason: string }

/** Oldest listings nobody looks at: 180+ days, no watchers, few views. Cheapest first. */
export const TRIM_MIN_AGE_DAYS = 180;
export const TRIM_MAX_VIEWS = 5;

export function trimCandidates(items: TrimItem[], now = Date.now(), max = 200): TrimCandidate[] {
  const out: TrimCandidate[] = [];
  for (const it of items) {
    const t = it.listedAt ? Date.parse(it.listedAt) : NaN;
    if (!Number.isFinite(t)) continue;
    const ageDays = Math.floor((now - t) / 86_400_000);
    if (ageDays < TRIM_MIN_AGE_DAYS) continue;
    if ((it.watchers ?? 0) > 0) continue;
    if (it.views !== null && it.views > TRIM_MAX_VIEWS) continue;
    out.push({ ...it, ageDays, reason: `${ageDays} days live, ${it.views === null ? "views unknown" : `${it.views} views in 30 days`}, no watchers` });
  }
  return out.sort((a, b) => a.price - b.price || b.ageDays - a.ageDays).slice(0, max);
}
