// New alert types (Notifications, Dec 11, 2026): Best Offer received, buyer
// question, return opened. Runs from the hourly eBay sync inside the
// seller's eBay context. One eBay read per type that isn't turned off. Each
// offer/question/return alerts once (dedup rows in notification_queue);
// several new ones in one run become ONE alert with a count.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchPendingOffers } from "@/lib/ebay-offers";
import { fetchUnansweredQuestions } from "@/lib/ebay-messages";
import { fetchOpenReturns } from "@/lib/ebay-returns";
import { pushConfigured } from "@/lib/push";
import { loadAlertContext, notify, type SellerAlertContext } from "@/lib/notify-server";
import type { AlertType } from "@/lib/notifications";

interface NewThing { key: string; title: string; expiresInHours?: number | null }

const money = (n: number | null | undefined) => (typeof n === "number" ? `$${n.toFixed(2)}` : "");

/** Which of these keys were never alerted before. */
async function unseen(db: SupabaseClient, userId: string, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const { data } = await db.from("notification_queue").select("dedup").eq("user_id", userId).in("dedup", keys.slice(0, 200));
  const seen = new Set((data ?? []).map((r) => String((r as { dedup: string }).dedup)));
  return new Set(keys.filter((k) => !seen.has(k)));
}

export function buyerAlertMessage(type: "offers" | "questions" | "returns", things: NewThing[]): { title: string; body: string; url: string } {
  const n = things.length;
  if (type === "offers") return { title: n === 1 ? "New Best Offer" : `${n} new Best Offers`, body: things.slice(0, 3).map((t) => t.title).join(" · "), url: "/offers" };
  if (type === "questions") return { title: n === 1 ? "Buyer question" : `${n} buyer questions`, body: things.slice(0, 3).map((t) => t.title).join(" · "), url: "/messages" };
  return { title: n === 1 ? "Return opened" : `${n} returns opened`, body: things.slice(0, 3).map((t) => t.title).join(" · "), url: "/returns" };
}

async function send(db: SupabaseClient, userId: string, ctx: SellerAlertContext, type: "offers" | "questions" | "returns", things: NewThing[], now: number): Promise<number> {
  const fresh = await unseen(db, userId, things.map((t) => t.key));
  const list = things.filter((t) => fresh.has(t.key));
  if (!list.length) return 0;
  const soonest = list.map((t) => t.expiresInHours).filter((h): h is number => typeof h === "number").sort((a, b) => a - b)[0] ?? null;
  const r = await notify(db, userId, type, buyerAlertMessage(type, list), { ctx, now, dedup: list[0].key, expiresInHours: soonest });
  // The rest are marked seen so they never alert again.
  const rest = list.slice(1).map((t) => ({ user_id: userId, type, title: t.title.slice(0, 120), body: "", url: "/todo", dedup: t.key, delivered: "merged", sent_at: new Date(now).toISOString() }));
  if (rest.length) await db.from("notification_queue").insert(rest);
  return r.route === "dup" ? 0 : list.length;
}

export async function maybeBuyerAlerts(db: SupabaseClient, userId: string, now = Date.now()): Promise<Partial<Record<AlertType, number>>> {
  if (!pushConfigured()) return {};
  const { data: subs } = await db.from("push_subscriptions").select("id").eq("user_id", userId).limit(1);
  if (!subs?.length) return {};
  const ctx = await loadAlertContext(db, userId);
  const out: Partial<Record<AlertType, number>> = {};
  if (ctx.prefs.types.offers !== "off") {
    const r = await fetchPendingOffers().catch(() => null);
    if (r && !("error" in r)) {
      const things = r.offers.map((o) => {
        const exp = o.expirationTime ? (Date.parse(o.expirationTime) - now) / 3_600_000 : null;
        return { key: `offer:${o.bestOfferId}`, title: `${money(o.offerPrice)} on ${o.title}`.trim(), expiresInHours: exp != null && Number.isFinite(exp) ? exp : null };
      });
      out.offers = await send(db, userId, ctx, "offers", things, now);
    }
  }
  if (ctx.prefs.types.questions !== "off") {
    const r = await fetchUnansweredQuestions().catch(() => null);
    if (r && !r.error) {
      const recent = r.questions.filter((q) => now - Date.parse(q.createdAt) < 48 * 3_600_000);
      out.questions = await send(db, userId, ctx, "questions", recent.map((q) => ({ key: `question:${q.messageId}`, title: `${q.itemTitle ?? q.subject}: ${q.body}`.slice(0, 120) })), now);
    }
  }
  if (ctx.prefs.types.returns !== "off") {
    const r = await fetchOpenReturns().catch(() => null);
    if (r && !r.error && !r.unavailable) {
      const recent = r.returns.filter((x) => !x.openedAt || now - Date.parse(x.openedAt) < 72 * 3_600_000);
      out.returns = await send(db, userId, ctx, "returns", recent.map((x) => ({ key: `return:${x.returnId}`, title: x.reason || "Return" })), now);
    }
  }
  return out;
}
