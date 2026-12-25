// Runs the aging automations for one seller. Server only.
//
// preview (send=false): read-only. send=true acts only when the seller's
// setting is ON *and* the env switch is "1":
//   price drops (mode "price") -> PRICE_DROPS_ENABLED
//   markdown sale (mode "sale") -> MARKDOWN_SALES_ENABLED (+ sell.marketing)
//   promoted listings           -> PROMOTED_LISTINGS_ENABLED (+ sell.marketing)
// Every change is logged in price_drop_log (migration 045).
import { logAppEvent } from "@/lib/app-events";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing, invalidateListings } from "@/lib/ebay-listings";
import { agingSettingsFromRow, parseDefaultFloor, planPriceDrops, type DefaultFloorPct, type AgingItem, type AgingSettings, type PastDrop, type PlannedDrop, SALE_FROM_DAYS } from "@/lib/aging";
import { safeDiscount } from "@/lib/auto-offers";
import { reviseListingFloor, reviseListingPrice } from "@/lib/ebay-price";
import { OFFER_FLOOR_ERROR } from "@/lib/offer-floor-error";
import { floorFromPercent } from "@/lib/price-autopilot";
import { addAds, buildMarkdownPromotion, createMarkdownSale, ensureCampaign } from "@/lib/ebay-marketing";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";

export const envOn = (name: string, env: Record<string, string | undefined> = process.env) => env[name] === "1";

/** The seller's default floor (% of price) for items with no floor and no cost; null = off. */
export async function readDefaultFloor(db: SupabaseClient, userId: string): Promise<DefaultFloorPct | null> {
  const { data, error } = await db.from("app_settings").select("automation_default_floor").eq("user_id", userId).maybeSingle();
  if (error) return null; // column missing: old behaviour (skip those items)
  return parseDefaultFloor((data as { automation_default_floor?: unknown } | null)?.automation_default_floor);
}

export interface PromoSettings { enabled: boolean; adRate: number; campaignId: string | null }

export interface AgingRun {
  available: boolean;
  reason?: string;
  settings?: AgingSettings;
  promo?: PromoSettings;
  plan?: ReturnType<typeof planPriceDrops>;
  items?: AgingItem[];
  done?: number;
  failed?: number;
  promoted?: number;
  /** Listing ids actually changed on eBay this run. */
  doneIds?: string[];
  failedIds?: Array<{ listingId: string; error: string }>;
  /** Approved items that no longer match eBay (price changed, plan changed): not sent. */
  staleIds?: string[];
  /** Drops kept back for a tap (auto mode, items at/over ALWAYS_ASK_OVER). */
  held?: PlannedDrop[];
  /** Listflow items not yet in the Promoted campaign (ask mode preview). */
  promoCandidates?: Array<{ listingId: string; draftId: string | null; title: string; price: number | null }>;
  promotedIds?: string[];
  live: { drops: boolean; sales: boolean; promoted: boolean };
}

const COLS = "price_drops_enabled, price_drop_mode, price_drop_steps, promoted_enabled, promoted_ad_rate, promoted_campaign_id";
const COLS_FLOOR = `${COLS}, automation_default_floor`;

export async function readAgingSettings(db: SupabaseClient, userId: string): Promise<{ aging: AgingSettings; promo: PromoSettings } | null> {
  // automation_default_floor is migration 060; read without it if missing.
  let { data, error } = await db.from("app_settings").select(COLS_FLOOR).eq("user_id", userId).maybeSingle();
  if (error) ({ data, error } = await db.from("app_settings").select(COLS).eq("user_id", userId).maybeSingle());
  if (error) return null;
  const r = (data ?? {}) as Record<string, unknown>;
  const rate = Number(r.promoted_ad_rate);
  return {
    aging: agingSettingsFromRow(r),
    promo: { enabled: r.promoted_enabled === true, adRate: Number.isFinite(rate) ? rate : 3, campaignId: (r.promoted_campaign_id as string | null) ?? null },
  };
}

type Listing = { listingId: string; title: string; price: number | null; startTime: string | null; thumbnail?: string | null; watchCount?: number | null };

export interface AgingDeps {
  db: SupabaseClient;
  logDb?: SupabaseClient;
  connection: EbayConnectionContext;
  now?: number;
  ebay?: {
    active(force: boolean): Promise<Listing[] | null>;
    revise(listingId: string, price: number, sku: string | null): Promise<{ ok: boolean; error?: string }>;
    /** Puts a Best Offer floor on eBay (used when eBay refuses a drop over a floor Listflow never saw). */
    reviseFloor?(listingId: string, floor: number): Promise<boolean>;
    markdown(body: ReturnType<typeof buildMarkdownPromotion>): Promise<{ ok: boolean; error?: string }>;
    campaign(rate: number, known: string | null): Promise<{ id: string | null; error?: string }>;
    ads(campaignId: string, ids: string[], rate: number): Promise<{ added: number; error?: string }>;
  };
}

const realEbay: NonNullable<AgingDeps["ebay"]> = {
  async active(force) {
    const r = await fetchAllOfListType("ActiveList", { force }).catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => toListing(x, "active"));
  },
  revise: (id, price, sku) => reviseListingPrice(id, price, sku),
  reviseFloor: (id, floor) => reviseListingFloor(id, floor),
  markdown: (b) => createMarkdownSale(b),
  campaign: (rate, known) => ensureCampaign(rate, known),
  ads: (c, ids, rate) => addAds(c, ids, rate),
};

export interface AgingOpts {
  send: boolean;
  previewEnabled?: boolean;
  deadline?: number;
  /** Which parts may act (ask-first: a part in "ask" mode only plans). Default both. */
  parts?: { drops: boolean; promo: boolean };
  /** Approved items only (ask-first execution), each with the price it was approved at. */
  only?: Map<string, { from: number; to: number; send?: number | null }>;
  /** Approved promoted items only. */
  promoOnly?: string[];
  /** Auto mode: drops on items priced at/over this wait for a tap (returned in `held`). */
  holdOver?: number;
}

export async function runAging(deps: AgingDeps, userId: string, opts: AgingOpts): Promise<AgingRun> {
  const live = { drops: envOn("PRICE_DROPS_ENABLED"), sales: envOn("MARKDOWN_SALES_ENABLED"), promoted: envOn("PROMOTED_LISTINGS_ENABLED") };
  const now = deps.now ?? Date.now();
  const ebay = deps.ebay ?? realEbay;
  const s = await readAgingSettings(deps.db, userId);
  if (!s) return { available: false, live, reason: "Aging automation needs a one-time database update (migration 045)." };
  const settings: AgingSettings = opts.send ? s.aging : { ...s.aging, enabled: s.aging.enabled || !!opts.previewEnabled };
  const canMarketing = hasScope(deps.connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing);

  // "mixed": younger steps are quiet price drops; 90+ day steps go into an
  // eBay sale when sales are allowed, else they're quiet drops too.
  const salesOk = live.sales && canMarketing;
  const parts = opts.parts ?? { drops: true, promo: true };
  const dropsGo = opts.send && parts.drops && s.aging.enabled && (s.aging.mode === "price" ? live.drops : s.aging.mode === "sale" ? salesOk : live.drops || salesOk);
  const promoGo = opts.send && parts.promo && s.promo.enabled && live.promoted && canMarketing;
  if (opts.send && !dropsGo && !promoGo) return { available: true, live, settings, promo: s.promo, reason: "Nothing switched on (setting + env switch both needed).", done: 0, failed: 0 };

  return ebayContext.run(deps.connection, async () => {
    const active = await ebay.active(opts.send);
    if (!active) return { available: true, live, settings, promo: s.promo, reason: "Couldn't read your live listings from eBay." };
    const ids = active.map((a) => a.listingId);
    const drafts = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await deps.db.from("drafts").select("id, ebay_listing_id, best_offer_floor, cost_basis, ebay_listed_at, custom_sku").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
      for (const d of data ?? []) drafts.set(String(d.ebay_listing_id), d);
    }
    const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    // Offers to watchers in the last 14 days (watchers get an offer before a cut),
    // and in the last 20 h (an approved cut waits a day after an offer).
    const offered14 = new Set<string>();
    const offered20h = new Set<string>();
    const { data: offerLog } = await deps.db.from("auto_offer_log").select("ebay_listing_id, created_at").eq("user_id", userId).in("status", ["sent", "pending"]).gte("created_at", new Date(now - 14 * 86_400_000).toISOString()).limit(5000);
    for (const o of offerLog ?? []) {
      offered14.add(String(o.ebay_listing_id));
      if (now - Date.parse(String(o.created_at)) < 20 * 3_600_000) offered20h.add(String(o.ebay_listing_id));
    }
    let items: AgingItem[] = active.map((a) => {
      const d = drafts.get(a.listingId);
      return { listingId: a.listingId, title: a.title, price: a.price, listedAt: a.startTime ?? (d?.ebay_listed_at as string | null) ?? null, draftId: (d?.id as string) ?? null, floor: num(d?.best_offer_floor), cost: num(d?.cost_basis), watchCount: a.watchCount ?? null, offeredRecently: offered14.has(a.listingId) };
    });
    const allItems = items;
    if (opts.only) items = items.filter((i) => opts.only!.has(i.listingId) && !offered20h.has(i.listingId));

    const past = new Map<string, PastDrop[]>();
    const { data: log, error: logErr } = await deps.db.from("price_drop_log").select("ebay_listing_id, draft_id, step_days, base_price, from_price, to_price, mode, status, created_at").eq("user_id", userId).in("status", ["done", "pending"]).order("created_at", { ascending: true }).limit(10000);
    // Without the history a drop could be applied twice: don't send.
    if (logErr && opts.send) return { available: true, live, settings, promo: s.promo, reason: `Couldn't read price-drop history (${logErr.message}); nothing changed.`, done: 0, failed: 0 };
    for (const l of log ?? []) {
      if (l.mode === "promote") continue;
      const arr = past.get(String(l.ebay_listing_id)) ?? [];
      const n = (v: unknown) => (v == null ? null : Number(v));
      arr.push({ stepDays: Number(l.step_days), basePrice: Number(l.base_price), status: l.status === "pending" ? "pending" : "done", fromPrice: n(l.from_price), toPrice: n(l.to_price), at: (l.created_at as string) ?? null, sale: l.mode === "sale" });
      past.set(String(l.ebay_listing_id), arr);
      if (l.draft_id) {
        const k = `draft:${l.draft_id}`;
        past.set(k, [...(past.get(k) ?? []), arr[arr.length - 1]]);
      }
    }
    // A relisted item has a new item number: its history follows the draft.
    for (const it of items) if (it.draftId && !past.has(it.listingId) && past.has(`draft:${it.draftId}`)) past.set(it.listingId, past.get(`draft:${it.draftId}`)!);
    // Watchers first only makes sense when offers to watchers are on.
    const { data: aoRow } = await deps.db.from("app_settings").select("auto_offers_enabled").eq("user_id", userId).maybeSingle();
    const watchersFirst = (aoRow as { auto_offers_enabled?: unknown } | null)?.auto_offers_enabled === true;
    const plan = planPriceDrops({ ...settings, watchersFirst }, items, past, now);
    // Listflow items not yet sent to the Promoted campaign (from the proposal history).
    const promoCandidates = async () => {
      const { data: seen } = await deps.db.from("automation_proposal_items").select("ebay_listing_id, decision, exec_status").eq("user_id", userId).in("ebay_listing_id", allItems.filter((i) => i.draftId).map((i) => i.listingId).slice(0, 1000)).neq("decision", "pending");
      // Already added (done) or the seller said no: don't ask again.
      const done = new Set((seen ?? []).filter((r) => r.decision === "skipped" || r.exec_status === "done").map((r) => String(r.ebay_listing_id)));
      return allItems.filter((i) => i.draftId && !done.has(i.listingId)).map((i) => ({ listingId: i.listingId, draftId: i.draftId, title: i.title, price: i.price }));
    };
    if (!opts.send) return { available: true, live, settings, promo: s.promo, plan, items, promoCandidates: s.promo.enabled && !parts.promo ? await promoCandidates().catch(() => []) : undefined };

    // Approved items: send only those still matching what was approved.
    const staleIds: string[] = [];
    if (opts.only) {
      const kept = plan.drops.filter((p) => {
        const want = opts.only!.get(p.listingId);
        return !!want && Math.round(want.from * 100) === Math.round(p.from * 100) && Math.round(want.to * 100) === Math.round(p.to * 100);
      });
      for (const id of opts.only.keys()) if (!kept.some((p) => p.listingId === id)) staleIds.push(id);
      // A price the seller changed on the card (Lighter/Deeper/typed): sent
      // instead of the plan's, only when it is still inside today's limits
      // (above the floor/cost minimum and the $ cap, below today's price).
      plan.drops = [];
      for (const p of kept) {
        const send = opts.only.get(p.listingId)?.send;
        if (send == null) { plan.drops.push(p); continue; }
        const c = Math.round(send * 100);
        if (c >= Math.round(p.from * 100) || (p.lowest != null && c < Math.round(p.lowest * 100))) { staleIds.push(p.listingId); continue; }
        plan.drops.push({ ...p, to: c / 100 });
      }
    }
    // Auto mode: expensive items wait for a tap.
    const held = opts.holdOver ? plan.drops.filter((p) => p.from >= opts.holdOver!) : [];
    if (held.length) plan.drops = plan.drops.filter((p) => !held.includes(p));
    const doneIds: string[] = [];
    const failedIds: Array<{ listingId: string; error: string }> = [];

    let done = 0, failed = 0, promoted = 0;
    let stopped: string | undefined;
    const row = (p: PlannedDrop, mode: "price" | "sale", status: "pending" | "done" | "failed", detail?: string, to = p.to) => ({
      user_id: userId, ebay_listing_id: p.listingId, draft_id: p.draftId, step_days: p.stepDays, percent: p.percent,
      base_price: p.basePrice, from_price: p.from, to_price: to, mode, status, detail: detail?.slice(0, 500) ?? null,
    });
    // Write "pending" BEFORE eBay is called; returns the row id, or null when
    // it couldn't be written (then the drop is not sent).
    const logPending = async (p: PlannedDrop, mode: "price" | "sale", to = p.to): Promise<string | null> => {
      if (!deps.logDb) return "no-log";
      const { data, error } = await deps.logDb.from("price_drop_log").insert(row(p, mode, "pending", undefined, to)).select("id").single();
      return error ? null : String((data as { id: unknown }).id);
    };
    const finish = async (id: string, ok: boolean, detail?: string) => {
      if (!deps.logDb || id === "no-log") return;
      await deps.logDb.from("price_drop_log").update({ status: ok ? "done" : "failed", detail: detail?.slice(0, 500) ?? null }).eq("id", id);
    };

    const asSale = (p: PlannedDrop) => s.aging.mode === "sale" || (s.aging.mode === "mixed" && salesOk && p.stepDays >= SALE_FROM_DAYS);
    const floorsSet: string[] = [];
    const quietDrops = plan.drops.filter((p) => !asSale(p) && (s.aging.mode !== "mixed" || live.drops));
    const saleDrops = plan.drops.filter(asSale);
    if (dropsGo && s.aging.mode !== "sale") {
      for (const p of quietDrops) {
        if (opts.deadline && Date.now() > opts.deadline) { stopped = "Out of time for today; the rest go tomorrow."; break; }
        const id = await logPending(p, "price");
        if (!id) { stopped = "Couldn't record the price drop, so it wasn't sent."; break; }
        const sku = (drafts.get(p.listingId)?.custom_sku as string | null) ?? null;
        let r = await ebay.revise(p.listingId, p.to, sku).catch((e: Error) => ({ ok: false, error: e.message }));
        // A floor set in the eBay app (Listflow never saw it) blocks the drop:
        // set a floor of 80% of the new price, then retry once.
        if (!r.ok && ebay.reviseFloor && OFFER_FLOOR_ERROR.test(r.error ?? "")) {
          const cost = drafts.get(p.listingId)?.cost_basis;
          const f2 = floorFromPercent(p.to, 80, cost == null ? null : Number(cost));
          if (f2 != null && (await ebay.reviseFloor(p.listingId, f2).catch(() => false)) === true) {
            if (p.draftId) await deps.logDb?.from("drafts").update({ best_offer_floor: f2 }).eq("id", p.draftId).eq("user_id", userId);
            floorsSet.push(p.title ? `${p.title.slice(0, 40)} ($${f2.toFixed(2)})` : `$${f2.toFixed(2)}`);
            r = await ebay.revise(p.listingId, p.to, sku).catch((e: Error) => ({ ok: false, error: e.message }));
          }
        }
        if (r.ok) {
          done++;
          doneIds.push(p.listingId);
          if (p.draftId) await deps.logDb?.from("drafts").update({ suggested_price: p.to }).eq("id", p.draftId).eq("user_id", userId);
        } else { failed++; failedIds.push({ listingId: p.listingId, error: r.error ?? "eBay didn't accept the price." }); }
        await finish(id, r.ok, r.error);
      }
      if (done) invalidateListings(userId);
      // Small note from the Dec 9 plan: say when Listflow set a floor by itself.
      if (floorsSet.length && deps.logDb) {
        await logAppEvent(deps.logDb, userId, { source: "cron", level: "info", code: "automation.floor_auto_set", message: `Set a lowest offer of 80% of the new price on ${floorsSet.length} listing${floorsSet.length === 1 ? "" : "s"}: a lowest offer set in the eBay app was blocking the price drop. ${floorsSet.slice(0, 5).join("; ")}${floorsSet.length > 5 ? "…" : ""}`, detail: { count: floorsSet.length } }).catch(() => false);
      }
    }

    if (dropsGo && saleDrops.length) {
      // One sale per % (eBay applies the same % to every item in a sale).
      const groups = new Map<number, PlannedDrop[]>();
      for (const p of saleDrops) {
        const pct = safeDiscount(p.from, Math.ceil(((p.from - p.to) / p.from) * 100), p.to);
        if (pct == null) continue;
        groups.set(pct, [...(groups.get(pct) ?? []), p]);
      }
      for (const [pct, list] of groups) {
        const image = active.find((a) => a.listingId === list[0].listingId)?.thumbnail ?? "";
        const r = await ebay.markdown(buildMarkdownPromotion({ name: `Listflow ${pct}% off`, percent: pct, listingIds: list.map((x) => x.listingId), imageUrl: image, start: new Date(now + 5 * 60_000) }))
          .catch((e: Error) => ({ ok: false, error: e.message }));
        for (const p of list) {
          if (r.ok) { done++; doneIds.push(p.listingId); } else { failed++; failedIds.push({ listingId: p.listingId, error: r.error ?? "eBay didn't create the sale." }); }
          await deps.logDb?.from("price_drop_log").insert(row(p, "sale", r.ok ? "done" : "failed", r.error, Math.floor(p.from * (100 - pct)) / 100));
        }
      }
    }

    let promotedIds: string[] | undefined;
    if (promoGo) {
      const camp = await ebay.campaign(s.promo.adRate, s.promo.campaignId);
      if (camp.id) {
        if (camp.id !== s.promo.campaignId) await deps.logDb?.from("app_settings").update({ promoted_campaign_id: camp.id }).eq("user_id", userId);
        const live = new Set(allItems.filter((i) => i.draftId).map((i) => i.listingId));
        const listflowIds = opts.promoOnly ? opts.promoOnly.filter((id) => live.has(id)) : [...live];
        if (listflowIds.length) { promoted = (await ebay.ads(camp.id, listflowIds, s.promo.adRate)).added; promotedIds = listflowIds; }
      }
    }
    return { available: true, live, settings, promo: s.promo, plan, done, failed, promoted, reason: stopped, doneIds, failedIds, staleIds, held, promotedIds };
  });
}
