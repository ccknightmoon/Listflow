// Plain-words line for one item on the Approvals screen.
import type { ProposalKind } from "@/lib/approvals";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const money = (n: number) => `$${n.toFixed(2)}`;

export function describeAction(kind: ProposalKind, a: Record<string, unknown>): string {
  switch (kind) {
    case "price_drops": {
      const from = num(a.from), to = num(a.to);
      if (from == null || to == null) return "Lower the price";
      const age = num(a.ageDays), w = num(a.watchCount);
      const extra = [age != null ? `${age} days listed` : null, w ? `${w} watching` : null].filter(Boolean).join(", ");
      return `${money(from)} → ${money(to)}${a.sale ? " (eBay sale)" : ""}${extra ? ` · ${extra}` : ""}`;
    }
    case "watcher_offers": {
      const p = num(a.price), o = num(a.offerPrice), d = num(a.discountPercent);
      return p != null && o != null ? `Offer ${money(o)} to watchers (price ${money(p)}${d != null ? `, ${d}% off` : ""})` : "Send an offer to watchers";
    }
    case "smart_relist": {
      const p = num(a.price);
      return `End and list again as new${p != null ? ` at ${money(p)}` : ""}`;
    }
    case "promoted": {
      const r = num(a.adRate), p = num(a.price);
      return `Promote at ${r ?? "?"}%${p != null && r != null ? ` (about ${money((p * r) / 100)} if it sells through the ad)` : ""}`;
    }
    case "list_drafts": {
      const p = num(a.price);
      return `List on eBay${p != null ? ` at ${money(p)}` : ""}`;
    }
    case "cover_photos": {
      const to = num(a.to);
      return to != null ? `Move photo ${to} to the front` : "Move a better photo to the front";
    }
    case "last_chance": {
      const p = num(a.price), s = num(a.startPrice);
      return p != null && s != null ? `7-day auction starting at ${money(s)} (now ${money(p)} fixed price)` : "7-day auction";
    }
    case "buyer_feedback":
      return typeof a.text === "string" && a.text ? `Leave feedback: "${a.text}"` : "Leave positive feedback";
    default:
      return "";
  }
}
