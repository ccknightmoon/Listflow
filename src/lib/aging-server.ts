// Runs the aging automations for one seller. Server only.
//
// preview (send=false): read-only. send=true acts only when the seller's
// setting is ON *and* the env switch is "1":
//   price drops (mode "price") -> PRICE_DROPS_ENABLED
//   markdown sale (mode "sale") -> MARKDOWN_SALES_ENABLED (+ sell.marketing)
//   promoted listings           -> PROMOTED_LISTINGS_ENABLED (+ sell.marketing)
// Every change is logged in price_drop_log (migration 045).
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing, invalidateListings } from "@/lib/ebay-listings";
import { agingSettingsFromRow, planPriceDrops, type AgingItem, type AgingSettings, type PastDrop, type PlannedDrop } from "@/lib/aging";
import { safeDiscount } from "@/lib/auto-offers";
import { reviseListingPrice } from "@/lib/ebay-price";
import { addAds, buildMarkdownPromotion, createMarkdownSale, ensureCampaign } from "@/lib/ebay-marketing";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";

export const envOn = (name: string, env: Record<string, string | undefined> = process.env) => env[name] === "1";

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
  live: { drops: boolean; sales: boolean; promoted: boolean };
}

const COLS = "price_drops_enabled, price_drop_mode, price_drop_steps, promoted_enabled, promoted_ad_rate, promoted_campaign_id";

export async function readAgingSettings(db: SupabaseClient, userId: string): Promise<{ aging: AgingSettings; promo: PromoSettings } | null> {
  const { data, error } = await db.from("app_settings").select(COLS).eq("user_id", userId).maybeSingle();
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
  markdown: (b) => createMarkdownSale(b),
  campaign: (rate, known) => ensureCampaign(rate, known),
  ads: (c, ids, rate) => addAds(c, ids, rate),
};

export async function runAging(deps: AgingDeps, userId: string, opts: { send: boolean; previewEnabled?: boolean }): Promise<AgingRun> {
  const live = { drops: envOn("PRICE_DROPS_ENABLED"), sales: envOn("MARKDOWN_SALES_ENABLED"), promoted: envOn("PROMOTED_LISTINGS_ENABLED") };
  const now = deps.now ?? Date.now();
  const ebay = deps.ebay ?? realEbay;
  const s = await readAgingSettings(deps.db, userId);
  if (!s) return { available: false, live, reason: "Aging automation needs a one-time database update (migration 045)." };
  const settings: AgingSettings = opts.send ? s.aging : { ...s.aging, enabled: s.aging.enabled || !!opts.previewEnabled };
  const canMarketing = hasScope(deps.connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing);

  const dropsGo = opts.send && s.aging.enabled && (s.aging.mode === "price" ? live.drops : live.sales && canMarketing);
  const promoGo = opts.send && s.promo.enabled && live.promoted && canMarketing;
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
    const items: AgingItem[] = active.map((a) => {
      const d = drafts.get(a.listingId);
      return { listingId: a.listingId, title: a.title, price: a.price, listedAt: a.startTime ?? (d?.ebay_listed_at as string | null) ?? null, draftId: (d?.id as string) ?? null, floor: num(d?.best_offer_floor), cost: num(d?.cost_basis), watchCount: a.watchCount ?? null };
    });

    const past = new Map<string, PastDrop[]>();
    const { data: log } = await deps.db.from("price_drop_log").select("ebay_listing_id, step_days, base_price, mode, status, created_at").eq("user_id", userId).eq("status", "done").order("created_at", { ascending: true }).limit(10000);
    for (const l of log ?? []) {
      if (l.mode === "promote") continue;
      const arr = past.get(String(l.ebay_listing_id)) ?? [];
      arr.push({ stepDays: Number(l.step_days), basePrice: Number(l.base_price) });
      past.set(String(l.ebay_listing_id), arr);
    }
    const plan = planPriceDrops(settings, items, past, now);
    if (!opts.send) return { available: true, live, settings, promo: s.promo, plan, items };

    let done = 0, failed = 0, promoted = 0;
    const logRow = (p: PlannedDrop, mode: "price" | "sale", ok: boolean, detail?: string, to = p.to) => deps.logDb?.from("price_drop_log").insert({
      user_id: userId, ebay_listing_id: p.listingId, draft_id: p.draftId, step_days: p.stepDays, percent: p.percent,
      base_price: p.basePrice, from_price: p.from, to_price: to, mode, status: ok ? "done" : "failed", detail: detail?.slice(0, 500) ?? null,
    });

    if (dropsGo && s.aging.mode === "price") {
      for (const p of plan.drops) {
        const sku = (drafts.get(p.listingId)?.custom_sku as string | null) ?? null;
        const r = await ebay.revise(p.listingId, p.to, sku).catch((e: Error) => ({ ok: false, error: e.message }));
        if (r.ok) {
          done++;
          if (p.draftId) await deps.logDb?.from("drafts").update({ suggested_price: p.to }).eq("id", p.draftId).eq("user_id", userId);
        } else failed++;
        await logRow(p, "price", r.ok, r.error);
      }
      if (done) invalidateListings(userId);
    }

    if (dropsGo && s.aging.mode === "sale") {
      // One sale per % (eBay applies the same % to every item in a sale).
      const groups = new Map<number, PlannedDrop[]>();
      for (const p of plan.drops) {
        const pct = safeDiscount(p.from, Math.ceil(((p.from - p.to) / p.from) * 100), p.to);
        if (pct == null) continue;
        groups.set(pct, [...(groups.get(pct) ?? []), p]);
      }
      for (const [pct, list] of groups) {
        const image = active.find((a) => a.listingId === list[0].listingId)?.thumbnail ?? "";
        const r = await ebay.markdown(buildMarkdownPromotion({ name: `Listflow ${pct}% off`, percent: pct, listingIds: list.map((x) => x.listingId), imageUrl: image, start: new Date(now + 5 * 60_000) }))
          .catch((e: Error) => ({ ok: false, error: e.message }));
        for (const p of list) {
          if (r.ok) done++; else failed++;
          await logRow(p, "sale", r.ok, r.error, Math.floor(p.from * (100 - pct)) / 100);
        }
      }
    }

    if (promoGo) {
      const camp = await ebay.campaign(s.promo.adRate, s.promo.campaignId);
      if (camp.id) {
        if (camp.id !== s.promo.campaignId) await deps.logDb?.from("app_settings").update({ promoted_campaign_id: camp.id }).eq("user_id", userId);
        const listflowIds = items.filter((i) => i.draftId).map((i) => i.listingId);
        if (listflowIds.length) promoted = (await ebay.ads(camp.id, listflowIds, s.promo.adRate)).added;
      }
    }
    return { available: true, live, settings, promo: s.promo, plan, done, failed, promoted };
  });
}
