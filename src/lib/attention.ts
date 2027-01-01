// The dashboard's "Needs attention" inbox: one list, most urgent first,
// only things that actually need Sel right now.
import { SEND_OFFERS_URL } from "@/lib/approvals";

export interface AttentionCounts {
  toShip: number | null;
  offers: number | null;
  questions: number | null;
  /** Reviews waiting for a public reply. */
  reviews?: number;
  /** Changes an automation wants an OK for (expire when unanswered). */
  approvals?: number | null;
  /** Offers to watchers ready to send (their own row: one tap, and they don't keep). */
  watcherOffers?: number | null;
  /** Suggested fixes for older listings, read and ready (Clean up listings). */
  cleanup?: number;
  failedListings: number | null;
  draftsNeedPhoto: number | null;
  draftsNeedPrice: number | null;
  /** Listings that crossed 30 days live in the last 7 days (not the whole aging pile). */
  stale: number | null;
}

export interface AttentionItem {
  key: keyof AttentionCounts;
  label: string;
  detail: string;
  count: number;
  href: string;
  tone: "danger" | "accent" | "warning";
}

const DEFS: Array<Omit<AttentionItem, "count"> & { one: string }> = [
  { key: "toShip", label: "Orders to ship", one: "Order to ship", detail: "Buyers are waiting — pack and ship", href: "/ship", tone: "danger" },
  { key: "offers", label: "Offers waiting", one: "Offer waiting", detail: "Accept, counter or decline", href: "/offers", tone: "accent" },
  { key: "questions", label: "Buyer messages", one: "Buyer message", detail: "Quick replies help close sales", href: "/messages", tone: "accent" },
  { key: "watcherOffers", label: "Offers ready to send to watchers", one: "Offer ready to send to a watcher", detail: "Check them and send in one tap", href: SEND_OFFERS_URL, tone: "accent" },
  { key: "approvals", label: "Changes waiting for your OK", one: "Change waiting for your OK", detail: "Approve or skip before they expire", href: "/approvals", tone: "accent" },
  { key: "reviews", label: "Reviews to answer", one: "Review to answer", detail: "A reply is suggested, ready to edit", href: "/feedback", tone: "accent" },
  { key: "failedListings", label: "Listings that failed", one: "Listing that failed", detail: "Tap to see them: fix in the draft, then Retry", href: "#publish-tray", tone: "danger" },
  { key: "draftsNeedPhoto", label: "Drafts missing photos", one: "Draft missing photos", detail: "Add a photo to list them", href: "/inventory?status=draft&filter=needs-photo", tone: "warning" },
  { key: "draftsNeedPrice", label: "Drafts missing a price", one: "Draft missing a price", detail: "Set a price to list them", href: "/inventory?status=draft&filter=needs-price", tone: "warning" },
  { key: "cleanup", label: "Listing fixes to OK", one: "Listing fix to OK", detail: "Brands, sizes and categories, in groups", href: "/cleanup", tone: "warning" },
  { key: "stale", label: "Listings turned 30 days this week", one: "Listing turned 30 days this week", detail: "Lower the price or send offers", href: "/inventory?status=live&filter=stale&age=30&maxAge=37", tone: "warning" },
];

export function attentionItems(c: AttentionCounts): AttentionItem[] {
  return DEFS.filter((d) => (c[d.key] ?? 0) > 0).map(({ one, ...d }) => {
    const count = c[d.key] as number;
    return { ...d, label: count === 1 ? one : d.label, count };
  });
}

/** null while anything is still loading for the first time. */
export function allCaughtUp(c: AttentionCounts): boolean | null {
  const vals = Object.values(c);
  if (vals.some((v) => v === null)) return null;
  return vals.every((v) => v === 0);
}

/**
 * The aging pile (everything live 30+ days) as a quiet summary line under
 * "Needs attention" -- context, never part of the "to do" count. A store
 * imported from eBay is mostly old listings; 1,018 "stale" items aren't
 * 1,018 jobs for today. Opens the Inventory stale view (age chips + bulk "Lower prices"), the same place as the "turned 30 days" row, so old listings have one home.
 */
export function agingSummary(total: number | null | undefined): { text: string; href: string } | null {
  if (!total || total <= 0) return null;
  const n = total.toLocaleString("en-US");
  return { text: `${n} listing${total === 1 ? "" : "s"} live 30+ days`, href: "/inventory?status=live&filter=stale" };
}
