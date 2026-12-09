// Runs smart relisting for one seller (preview or send). Server only.
// send acts only when the seller's setting is ON *and* SMART_RELIST_ENABLED=1.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { fetchAllOfListType, isListTypeError, toListing, invalidateListings } from "@/lib/ebay-listings";
import { endItemByListingId, relistItemByListingId } from "@/lib/ebay-inventory";
import { normalize } from "@/lib/v3-settings";
import { fetchPendingOffers } from "@/lib/ebay-offers";
import { planRelists, type RelistItem, type RelistPlan } from "@/lib/smart-relist";

export const smartRelistLive = (env: Record<string, string | undefined> = process.env) => env.SMART_RELIST_ENABLED === "1";

export interface RelistDeps {
  db: SupabaseClient;
  /** Writes automation_log (RLS: own read only -> service client). Defaults to db. */
  logDb?: SupabaseClient;
  connection: EbayConnectionContext;
  now?: number;
  ebay?: {
    active(force: boolean): Promise<Array<{ listingId: string; title: string; price: number | null; startTime: string | null; watchCount: number | null }> | null>;
    end(id: string): Promise<{ success: boolean; error?: string }>;
    relist(id: string): Promise<{ success: boolean; newItemId?: string; error?: string }>;
    /** Listing ids with a buyer's offer waiting; null = couldn't check (then nothing is relisted). */
    pendingOffers?(): Promise<Set<string> | null>;
  };
}

const realEbay: NonNullable<RelistDeps["ebay"]> = {
  async active(force) {
    const r = await fetchAllOfListType("ActiveList", { force }).catch(() => null);
    if (!r || isListTypeError(r)) return null;
    return r.items.map((x) => toListing(x, "active"));
  },
  end: endItemByListingId,
  relist: relistItemByListingId,
  async pendingOffers() {
    const r = await fetchPendingOffers().catch(() => null);
    if (!r || "error" in r || r.truncated) return null;
    return new Set(r.offers.map((o) => o.itemId));
  },
};

export interface RelistRun {
  available: boolean;
  live: boolean;
  enabled: boolean;
  reason?: string;
  plan?: RelistPlan;
  done?: number;
  failed?: number;
  results?: Array<{ listingId: string; newListingId?: string; error?: string }>;
}

export async function runSmartRelist(deps: RelistDeps, userId: string, opts: { send: boolean; only?: string[]; deadline?: number }): Promise<RelistRun> {
  const live = smartRelistLive();
  const now = deps.now ?? Date.now();
  const ebay = deps.ebay ?? realEbay;
  const { data: srow, error } = await deps.db.from("app_settings").select("smart_relist").eq("user_id", userId).maybeSingle();
  if (error) return { available: false, live, enabled: false, reason: "Smart relisting needs a one-time database update (migration 053)." };
  const s = normalize.smartRelist((srow as { smart_relist?: unknown } | null)?.smart_relist);
  if (opts.send && !(s.enabled && live)) return { available: true, live, enabled: s.enabled, reason: "Off: needs the Settings switch and SMART_RELIST_ENABLED=1.", done: 0, failed: 0 };

  return ebayContext.run(deps.connection, async () => {
    const active = await ebay.active(opts.send);
    if (!active) return { available: true, live, enabled: s.enabled, reason: "Couldn't read your live listings from eBay." };
    const ids = active.map((a) => a.listingId);
    const drafts = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await deps.db.from("drafts").select("id, ebay_listing_id, best_offer_floor, cost_basis, ebay_listed_at").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
      for (const d of data ?? []) drafts.set(String(d.ebay_listing_id), d);
    }
    const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    let items: RelistItem[] = active.map((a) => {
      const d = drafts.get(a.listingId);
      return { listingId: a.listingId, title: a.title, price: a.price, listedAt: a.startTime ?? (d?.ebay_listed_at as string | null) ?? null, watchCount: a.watchCount ?? null, floor: num(d?.best_offer_floor), cost: num(d?.cost_basis), draftId: (d?.id as string) ?? null };
    });
    if (opts.only?.length) items = items.filter((i) => opts.only!.includes(i.listingId));
    // Never end a listing a buyer has an offer on: check offers first (sending only).
    if (opts.send && ebay.pendingOffers) {
      const offers = await ebay.pendingOffers();
      if (!offers) return { available: true, live, enabled: s.enabled, reason: "Couldn't check for buyers' offers, so nothing was relisted.", done: 0, failed: 0 };
      items = items.map((i) => ({ ...i, hasPendingOffer: offers.has(i.listingId) }));
    }
    const last = new Map<string, number>();
    const { data: log } = await deps.db.from("automation_log").select("ebay_listing_id, detail, created_at").eq("user_id", userId).eq("kind", "smart_relist").order("created_at", { ascending: false }).limit(5000);
    for (const l of log ?? []) {
      const t = Date.parse(String(l.created_at));
      const det = (l.detail ?? {}) as { draftId?: string; newListingId?: string };
      for (const k of [String(l.ebay_listing_id), det.draftId, det.newListingId]) if (k && !last.has(k)) last.set(k, t);
    }
    const plan = planRelists(s, items, last, now);
    if (!opts.send) return { available: true, live, enabled: s.enabled, plan };

    let done = 0, failed = 0;
    const results: NonNullable<RelistRun["results"]> = [];
    const logDb = deps.logDb ?? deps.db;
    for (const it of plan.relist) {
      if (opts.deadline && Date.now() > opts.deadline) break;
      // Record it BEFORE ending, so a run cut off mid-way leaves a trace and
      // the item isn't picked again (recently_relisted).
      const { data: ins, error: insErr } = await logDb.from("automation_log").insert({ user_id: userId, kind: "smart_relist", ebay_listing_id: it.listingId, status: "pending", detail: { draftId: it.draftId, price: it.price, ageDays: it.ageDays } }).select("id").single();
      if (insErr) break;
      const logId = (ins as { id: unknown }).id;
      const ended = await ebay.end(it.listingId).catch((e: Error) => ({ success: false, error: e.message }));
      if (!ended.success) {
        failed++;
        results.push({ listingId: it.listingId, error: `end: ${ended.error ?? "failed"}` });
        await logDb.from("automation_log").update({ status: "failed", detail: { draftId: it.draftId, price: it.price, ageDays: it.ageDays, error: `end: ${ended.error ?? "failed"}` } }).eq("id", logId);
        continue;
      }
      const r = await ebay.relist(it.listingId).catch((e: Error) => ({ success: false, error: e.message } as { success: boolean; newItemId?: string; error?: string }));
      const newId = r.success && r.newItemId && /^\d{9,15}$/.test(r.newItemId) ? r.newItemId : null;
      if (newId) {
        done++;
        await deps.db.from("drafts").update({ ebay_listing_id: newId, ebay_listed_at: new Date(now).toISOString() }).eq("user_id", userId).eq("ebay_listing_id", it.listingId);
        results.push({ listingId: it.listingId, newListingId: newId });
      } else {
        failed++;
        results.push({ listingId: it.listingId, error: `relist: ${r.error ?? "no new item number"} (the listing was ended — relist it from Inventory → Ended)` });
      }
      await logDb.from("automation_log").update({ status: newId ? "done" : "failed", detail: { draftId: it.draftId, newListingId: newId, price: it.price, ageDays: it.ageDays, error: newId ? null : r.error ?? null } }).eq("id", logId);
    }
    if (done || failed) invalidateListings(userId);
    return { available: true, live, enabled: s.enabled, plan, done, failed, results };
  });
}
