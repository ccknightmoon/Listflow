// Runs the automatic-offers planner against a seller's live data. Server only.
//
// preview (send=false): read-only eBay calls (which listings have interested
//   buyers, current prices) + DB reads. Nothing is sent, nothing is written.
// send=true: only acts when ALL are true -- env AUTO_OFFERS_ENABLED=1,
//   the seller's setting is ON, and the planner (floor/cost protected)
//   picked the item. Every attempt is logged in auto_offer_log.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { fetchEligibleListingIds, sendOfferToInterestedBuyers } from "@/lib/watcher-offers";
import { defaultFloorFor } from "@/lib/aging";
import { readDefaultFloor } from "@/lib/aging-server";
import { autoOffersLive, offerPriceFor, planAutoOffers, safeDiscount, OFFER_AFTER_DROP_HOURS, settingsFromRow, type AutoOfferSettings, type OfferCandidate, type OfferPlan } from "@/lib/auto-offers";
import { isMissingRelation } from "@/lib/db-errors";

export const AUTO_OFFER_MESSAGE = "Thanks for watching — here's a special price, just for you.";

/** Offers sent to eBay at the same time. */
export const SEND_LANES = 4;

export interface AutoOfferRun {
  available: boolean;
  reason?: string;
  live: boolean;
  settings?: AutoOfferSettings;
  plan?: OfferPlan;
  sent?: number;
  failed?: number;
  sentIds?: string[];
  failedIds?: Array<{ listingId: string; error: string }>;
  /** Approved items that no longer match (price changed, no longer eligible): not sent. */
  staleIds?: string[];
}

export async function readAutoOfferSettings(db: SupabaseClient, userId: string): Promise<AutoOfferSettings | null> {
  const { data, error } = await db
    .from("app_settings")
    .select("auto_offers_enabled, auto_offers_percent, auto_offers_min_days, auto_offers_all_items, auto_offers_repeat_days")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null; // migration 042 not applied
  return settingsFromRow(data);
}

export interface AutoOfferDeps {
  /** Reads drafts/log (RLS client for previews, service client for the cron). */
  db: SupabaseClient;
  /** Writes the log (service role). Required when send=true. */
  logDb?: SupabaseClient;
  connection: EbayConnectionContext;
  now?: number;
  /** Test seam: defaults to the real eBay calls. */
  ebay?: {
    eligible(): Promise<Set<string> | null>;
    active(force: boolean): Promise<Array<{ listingId: string; title: string; price: number | null; startTime: string | null }> | null>;
    send(listingId: string, pct: number, message: string): Promise<{ ok: boolean; error?: string }>;
  };
}

const realEbay: NonNullable<AutoOfferDeps["ebay"]> = {
  eligible: () => fetchEligibleListingIds().catch(() => null),
  async active(force) {
    const r = await fetchAllOfListType("ActiveList", { force }).catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => toListing(x, "active"));
  },
  send: (id, pct, msg) => sendOfferToInterestedBuyers(id, pct, msg),
};

export async function runAutoOffers(deps: AutoOfferDeps, userId: string, opts: { send: boolean; settingsOverride?: Partial<AutoOfferSettings>; deadline?: number; only?: Map<string, { price: number; offerPrice: number; sendPercent?: number | null }> }): Promise<AutoOfferRun> {
  const live = autoOffersLive();
  const now = deps.now ?? Date.now();
  const ebay = deps.ebay ?? realEbay;
  const base = await readAutoOfferSettings(deps.db, userId);
  if (!base) return { available: false, live, reason: "Automatic offers need a one-time database update (migration 042)." };
  // A preview may show "what would happen if I turned it on" (enabled forced
  // true) -- a real send never takes an override.
  const settings: AutoOfferSettings = opts.send ? base : { ...base, ...opts.settingsOverride };
  if (opts.send && (!live || !base.enabled)) {
    return { available: true, live, settings, reason: !live ? "AUTO_OFFERS_ENABLED is not 1 — preview only." : "Turned off in Settings.", sent: 0, failed: 0 };
  }

  return ebayContext.run(deps.connection, async () => {
    const eligible = await ebay.eligible();
    if (!eligible) return { available: true, live, settings, reason: "Couldn't read interested buyers from eBay (reconnect eBay if this keeps happening)." };
    if (eligible.size === 0) return { available: true, live, settings, plan: { send: [], skipped: [] }, sent: 0, failed: 0 };
    const active = await ebay.active(opts.send);
    if (!active) return { available: true, live, settings, reason: "Couldn't read your live listings from eBay." };
    const ids = active.map((a) => a.listingId).filter((id) => eligible.has(id));

    const drafts = new Map<string, Record<string, unknown>>();
    if (ids.length) {
      // In chunks: a big imported store has 1,000+ live ids (URL length, 1,000-row cap).
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await deps.db
          .from("drafts")
          .select("id, ebay_listing_id, best_offer_floor, cost_basis, auto_offer_opt_in, ebay_listed_at")
          .eq("user_id", userId)
          .in("ebay_listing_id", ids.slice(i, i + 200));
        if (error) {
          return { available: !isMissingRelation(error, "auto_offer_opt_in|best_offer_floor"), live, settings, reason: "Couldn't read your items (database update pending?)." };
        }
        for (const d of data ?? []) drafts.set(String(d.ebay_listing_id), d);
      }
    }

    const lastSent = new Map<string, string>();
    const lastPercent = new Map<string, number>();
    const { data: log, error: logErr } = await deps.db
      .from("auto_offer_log")
      .select("ebay_listing_id, created_at, discount_percent")
      .eq("user_id", userId)
      .in("status", ["sent", "pending"])
      .gte("created_at", new Date(now - 90 * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(5000);
    // Without the history an item could get a second offer: don't send.
    if (logErr && opts.send) return { available: true, live, settings, reason: `Couldn't read past offers (${logErr.message}); nothing sent.`, sent: 0, failed: 0 };
    for (const l of log ?? []) {
      const id = String(l.ebay_listing_id);
      if (lastSent.has(id)) continue;
      lastSent.set(id, String(l.created_at));
      const pct = Number((l as { discount_percent?: unknown }).discount_percent);
      if (Number.isFinite(pct)) lastPercent.set(id, pct);
    }

    // Items whose price the drop ladder lowered in the last day: their
    // watchers already get eBay's price-drop notice, so the offer waits.
    const droppedAt = new Map<string, string>();
    const { data: drops } = await deps.db
      .from("price_drop_log")
      .select("ebay_listing_id, created_at")
      .eq("user_id", userId)
      .in("status", ["done", "pending"])
      .gte("created_at", new Date(now - OFFER_AFTER_DROP_HOURS * 3_600_000).toISOString())
      .limit(5000);
    for (const d of drops ?? []) droppedAt.set(String(d.ebay_listing_id), String(d.created_at));

    const defFloor = await readDefaultFloor(deps.db, userId).catch(() => null);
    const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    const candidates: OfferCandidate[] = active.filter((a) => eligible.has(a.listingId)).map((a) => {
      const d = drafts.get(a.listingId);
      return {
        listingId: a.listingId,
        title: a.title,
        price: a.price,
        listedAt: a.startTime ?? (d?.ebay_listed_at as string | null) ?? null,
        draftId: (d?.id as string) ?? null,
        optIn: d?.auto_offer_opt_in === true,
        floor: num(d?.best_offer_floor) ?? (num(d?.cost_basis) == null && a.price != null ? defaultFloorFor(a.price, defFloor) : null),
        cost: num(d?.cost_basis),
        priceDroppedAt: droppedAt.get(a.listingId) ?? null,
      };
    });
    const plan = planAutoOffers(settings, candidates, eligible, lastSent, now, lastPercent);
    if (!opts.send) return { available: true, live, settings, plan };
    // Approved items only, and only if price and offer are what was approved
    // (eBay's list of eligible watchers changes daily).
    const staleIds: string[] = [];
    if (opts.only) {
      const c = (n: number) => Math.round(n * 100);
      const kept = plan.send.filter((o) => { const w = opts.only!.get(o.listingId); return !!w && c(w.price) === c(o.price) && c(w.offerPrice) === c(o.offerPrice); });
      for (const id of opts.only.keys()) if (!kept.some((o) => o.listingId === id)) staleIds.push(id);
      // A % the seller picked on the card: re-checked against today's floor/cost.
      plan.send = [];
      for (const o of kept) {
        const pct = opts.only.get(o.listingId)?.sendPercent;
        if (pct == null) { plan.send.push(o); continue; }
        const d = safeDiscount(o.price, pct, o.minAllowed);
        if (d == null) { staleIds.push(o.listingId); continue; }
        plan.send.push({ ...o, discountPercent: d, offerPrice: offerPriceFor(o.price, d) });
      }
    }
    const sentIds: string[] = [];
    const failedIds: Array<{ listingId: string; error: string }> = [];

    // Real send (env on + setting on, checked above).
    // A few at a time: one by one, 27 offers took about half a minute.
    let sent = 0, failed = 0, next = 0, stop = false;
    const sendOne = async (o: OfferPlan["send"][number]) => {
      // Record "pending" BEFORE sending, so a run cut off mid-way never sends twice.
      let logId: string | null = null;
      if (deps.logDb) {
        const { data: ins, error: insErr } = await deps.logDb.from("auto_offer_log").insert({
          user_id: userId,
          ebay_listing_id: o.listingId,
          draft_id: o.draftId,
          discount_percent: o.discountPercent,
          list_price: o.price,
          offer_price: o.offerPrice,
          floor_price: o.minAllowed,
          status: "pending",
          detail: null,
        }).select("id").single();
        if (insErr) { stop = true; return; } // can't record it -> don't send it
        logId = String((ins as { id: unknown }).id);
      }
      const r = await ebay.send(o.listingId, o.discountPercent, AUTO_OFFER_MESSAGE).catch((e: Error) => ({ ok: false, error: e.message }));
      if (r.ok) { sent++; sentIds.push(o.listingId); } else { failed++; failedIds.push({ listingId: o.listingId, error: r.error ?? "eBay didn't send the offer." }); }
      if (logId) await deps.logDb?.from("auto_offer_log").update({ status: r.ok ? "sent" : "failed", detail: r.ok ? null : (r.error ?? "").slice(0, 500) }).eq("id", logId);
    };
    const lane = async () => {
      while (!stop && next < plan.send.length) {
        if (opts.deadline && Date.now() > opts.deadline) return;
        await sendOne(plan.send[next++]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEND_LANES, plan.send.length) }, lane));
    return { available: true, live, settings, plan, sent, failed, sentIds, failedIds, staleIds };
  });
}
