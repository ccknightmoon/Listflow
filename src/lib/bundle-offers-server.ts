// Bundle offers runner (preview / send). Reads recent orders through the
// Fulfillment API (sell.fulfillment) and sends through the Message API
// (commerce.message) — no Trading calls. Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { normalize } from "@/lib/v3-settings";
import { planBundles, type RecentBuyer, type LiveForBundle, type BundlePlanItem } from "@/lib/bundle-offers";
import { EBAY_EXTRA_SCOPES, EBAY_MODERN_SCOPES, hasScope } from "@/lib/ebay-oauth";

export const bundleOffersLive = (env: Record<string, string | undefined> = process.env) => env.BUNDLE_OFFERS_ENABLED === "1";

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

/** Fulfillment orders -> buyers (pure; exported for tests). */
export function buyersFromOrders(orders: Obj[]): Map<string, { lastOrderAt: string; itemIds: string[] }> {
  const m = new Map<string, { lastOrderAt: string; itemIds: string[] }>();
  for (const o of orders) {
    if (o.orderPaymentStatus !== "PAID") continue;
    const cancel = (o.cancelStatus as Obj | undefined)?.cancelState;
    if (cancel === "CANCELED") continue;
    const u = String((o.buyer as Obj | undefined)?.username ?? "");
    if (!u) continue;
    const at = String(o.creationDate ?? "");
    const ids = arr(o.lineItems).map((li) => String(li.legacyItemId ?? "")).filter(Boolean);
    const cur = m.get(u) ?? { lastOrderAt: at, itemIds: [] };
    m.set(u, { lastOrderAt: Date.parse(at) > Date.parse(cur.lastOrderAt) ? at : cur.lastOrderAt, itemIds: [...cur.itemIds, ...ids] });
  }
  return m;
}

export interface BundleDeps {
  db: SupabaseClient;
  logDb?: SupabaseClient;
  connection: EbayConnectionContext;
  now?: number;
  ebay?: {
    orders(fromIso: string): Promise<Obj[] | null>;
    active(): Promise<Array<{ listingId: string; title: string; price: number | null }> | null>;
    send(buyer: string, text: string, itemId: string): Promise<{ ok: boolean; error?: string }>;
  };
}

const realEbay: NonNullable<BundleDeps["ebay"]> = {
  async orders(fromIso) {
    const out: Obj[] = [];
    for (let p = 0; p < 5; p++) {
      const filter = encodeURIComponent(`creationdate:[${fromIso}..]`);
      const { status, data } = await inventoryRequest("GET", `/sell/fulfillment/v1/order?filter=${filter}&limit=200&offset=${p * 200}`, undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
      if (status >= 400) return null;
      const orders = arr(data.orders);
      out.push(...orders);
      if (orders.length < 200) break;
    }
    return out;
  },
  async active() {
    const r = await fetchAllOfListType("ActiveList").catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => toListing(x, "active"));
  },
  async send(buyer, text, itemId) {
    const { status, data } = await inventoryRequest("POST", "/commerce/message/v1/send_message", { otherPartyUsername: buyer, messageText: text, reference: { referenceId: itemId, referenceType: "LISTING" } }, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
    if (status < 400) return { ok: true };
    const msg = arr(data.errors).map((e) => String(e.longMessage ?? e.message ?? "")).filter(Boolean).join("; ");
    return { ok: false, error: msg || `HTTP ${status}` };
  },
};

export interface BundleRun {
  available: boolean;
  live: boolean;
  enabled: boolean;
  reason?: string;
  plan?: { offers: BundlePlanItem[]; skipped: Array<{ buyer: string; reason: string }> };
  sent?: number;
  failed?: number;
}

export async function runBundleOffers(deps: BundleDeps, userId: string, opts: { send: boolean; only?: string[]; deadline?: number }): Promise<BundleRun> {
  const live = bundleOffersLive();
  const now = deps.now ?? Date.now();
  const ebay = deps.ebay ?? realEbay;
  const { data: srow, error } = await deps.db.from("app_settings").select("bundle_offers").eq("user_id", userId).maybeSingle();
  if (error) return { available: false, live, enabled: false, reason: "Bundle offers need a one-time database update (migration 053)." };
  const s = normalize.bundleOffers((srow as { bundle_offers?: unknown } | null)?.bundle_offers);
  if (!hasScope(deps.connection.grantedScopes, EBAY_EXTRA_SCOPES.fulfillment)) return { available: true, live, enabled: s.enabled, reason: "Needs eBay's order permission: tap “Reconnect eBay” in Settings → eBay." };
  if (opts.send && !(s.enabled && live)) return { available: true, live, enabled: s.enabled, reason: "Off: needs the Settings switch and BUNDLE_OFFERS_ENABLED=1.", sent: 0, failed: 0 };
  if (opts.send && !hasScope(deps.connection.grantedScopes, EBAY_MODERN_SCOPES.messages)) return { available: true, live, enabled: s.enabled, reason: "Needs eBay's messaging permission: tap “Reconnect eBay to unlock new features”.", sent: 0, failed: 0 };

  return ebayContext.run(deps.connection, async () => {
    const orders = await ebay.orders(new Date(now - s.windowDays * 86_400_000).toISOString());
    if (!orders) return { available: true, live, enabled: s.enabled, reason: "Couldn't read your recent orders from eBay." };
    const active = await ebay.active();
    if (!active) return { available: true, live, enabled: s.enabled, reason: "Couldn't read your live listings from eBay." };
    const byBuyer = buyersFromOrders(orders);
    const ids = [...new Set([...active.map((a) => a.listingId), ...[...byBuyer.values()].flatMap((b) => b.itemIds)])];
    const drafts = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await deps.db.from("drafts").select("ebay_listing_id, brand, item_type, best_offer_floor, cost_basis").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
      for (const d of data ?? []) drafts.set(String(d.ebay_listing_id), d);
    }
    const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    const liveItems: LiveForBundle[] = active.filter((a) => (a.price ?? 0) > 0).map((a) => {
      const d = drafts.get(a.listingId);
      return { listingId: a.listingId, title: a.title, price: a.price as number, brand: (d?.brand as string) ?? null, itemType: (d?.item_type as string) ?? null, floor: num(d?.best_offer_floor), cost: num(d?.cost_basis) };
    });
    const buyers: RecentBuyer[] = [...byBuyer.entries()].map(([username, b]) => ({
      username,
      lastOrderAt: b.lastOrderAt,
      boughtItemIds: b.itemIds,
      boughtBrands: b.itemIds.map((id) => String(drafts.get(id)?.brand ?? "")).filter(Boolean),
      boughtTypes: b.itemIds.map((id) => String(drafts.get(id)?.item_type ?? "")).filter(Boolean),
    }));
    const lastSent = new Map<string, number>();
    const { data: log, error: logErr } = await deps.db.from("automation_log").select("buyer, created_at").eq("user_id", userId).eq("kind", "bundle_offer").order("created_at", { ascending: false }).limit(5000);
    // Without the history a buyer could be messaged twice: don't send.
    if (logErr && opts.send) return { available: true, live, enabled: s.enabled, reason: `Couldn't read past bundle messages (${logErr.message}); nothing sent.`, sent: 0, failed: 0 };
    for (const l of log ?? []) if (l.buyer && !lastSent.has(String(l.buyer).toLowerCase())) lastSent.set(String(l.buyer).toLowerCase(), Date.parse(String(l.created_at)));
    let plan = planBundles(s, buyers, liveItems, lastSent, now);
    if (opts.only?.length) plan = { ...plan, offers: plan.offers.filter((o) => opts.only!.includes(o.buyer)) };
    if (!opts.send) return { available: true, live, enabled: s.enabled, plan };
    let sent = 0, failed = 0;
    const logDb = deps.logDb ?? deps.db;
    for (const o of plan.offers) {
      if (opts.deadline && Date.now() > opts.deadline) break;
      const detail = { items: o.items.map((i) => i.listingId), bundlePrice: o.bundlePrice, percentOff: o.percentOff };
      // Record "pending" BEFORE sending, so a run cut off mid-way never messages a buyer twice.
      const { data: ins, error: insErr } = await logDb.from("automation_log").insert({ user_id: userId, kind: "bundle_offer", ebay_listing_id: o.referenceItemId, buyer: o.buyer, status: "pending", detail }).select("id").single();
      if (insErr) break;
      const r = await ebay.send(o.buyer, o.message, o.referenceItemId).catch((e: Error) => ({ ok: false, error: e.message }));
      if (r.ok) sent++; else failed++;
      await logDb.from("automation_log").update({ status: r.ok ? "done" : "failed", detail: { ...detail, ok: r.ok, error: r.ok ? null : r.error ?? null } }).eq("id", (ins as { id: unknown }).id);
    }
    return { available: true, live, enabled: s.enabled, plan, sent, failed };
  });
}
