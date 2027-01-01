// Morning and evening automations, ask-first aware (Dec 10, 2026, Sel).
// For each part: "ask" mode only PLANS and writes a proposal the seller
// approves on /approvals; "auto" mode runs as before and records what it did.
// Price drops on items at/over ALWAYS_ASK_OVER always wait for a tap.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { envOn, runAging, type AgingRun } from "@/lib/aging-server";
import { runAutoOffers, type AutoOfferDeps } from "@/lib/auto-offers-server";
import { runSmartRelist, smartRelistLive } from "@/lib/smart-relist-server";
import { autoOffersLive } from "@/lib/auto-offers";
import { ageDays, isSaleStep, type PlannedDrop } from "@/lib/aging";
import { ALWAYS_ASK_OVER, SEND_OFFERS_URL, offersNeedRecheck, smallDropIds, dropBenefitLines, offerBenefitLines, promotedBenefitLines, relistBenefitLines, type ApprovalModes } from "@/lib/approvals";
import { approveItems, createProposal, dropTrackRecord, notifyProposal, readApprovalModes, skippedRecently, type ProposalItemInput } from "@/lib/approvals-server";
import { executeApproved } from "@/lib/approvals-exec";
import { loadAlertContext, notify } from "@/lib/notify-server";
import { parseSpeedSettings, type SpeedSettings } from "@/lib/speed-settings";
import { proposeListDrafts, proposeCoverPhotos, proposeLastChance, returnUnsoldAuctions } from "@/lib/advisor-round4-server";

async function readSpeed(db: SupabaseClient, userId: string): Promise<SpeedSettings> {
  const { data } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  return parseSpeedSettings((data as { speed_settings?: unknown } | null)?.speed_settings ?? null);
}

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;

function dropItems(run: AgingRun, drops: PlannedDrop[], now: number): ProposalItemInput[] {
  const byId = new Map((run.items ?? []).map((i) => [i.listingId, i]));
  const mode = run.settings?.mode ?? "price";
  return drops.map((p) => {
    const it = byId.get(p.listingId);
    const age = ageDays(it?.listedAt ?? null, now);
    const sale = isSaleStep(mode, p.stepDays);
    return {
      listingId: p.listingId, draftId: p.draftId, title: p.title,
      action: { from: p.from, to: p.to, stepDays: p.stepDays, percent: p.percent, basePrice: p.basePrice, lowest: p.lowest ?? null, sale, ageDays: age, watchCount: it?.watchCount ?? null, limitedBy: p.limitedBy },
      reason: `${age ?? "?"} days without a sale: step ${p.stepDays} days, ${p.percent}% off${p.limitedBy ? ` (stopped at your ${p.limitedBy})` : ""}${sale ? ", as an eBay sale" : ""}.`,
    };
  });
}

async function proposeDrops(db: SupabaseClient, userId: string, run: AgingRun, drops: PlannedDrop[], now: number, opts: { notify?: boolean } = {}) {
  const skipped = await skippedRecently(db, userId, "price_drops", now);
  const items = dropItems(run, drops.filter((d) => !skipped.has(d.listingId)), now);
  const record = await dropTrackRecord(db, userId, now).catch(() => null);
  const lines = dropBenefitLines(items.map((i) => ({ from: Number(i.action.from), to: Number(i.action.to), ageDays: i.action.ageDays as number | null, watchCount: i.action.watchCount as number | null, sale: !!i.action.sale })), undefined, record);
  const give = items.reduce((a, i) => a + Number(i.action.from) - Number(i.action.to), 0);
  return createProposal(db, userId, "price_drops", items, { headline: `Lower ${items.length} price${items.length === 1 ? "" : "s"} on items that haven't sold (${money(give)} off in total).`, lines, count: items.length }, now, { notify: opts.notify });
}

/**
 * Round 5 "small changes" lane (seller's own setting, off by default): drops
 * of $N or less on items under $150 go through right away via the normal
 * approve path; everything else stays waiting. Then one alert for what's left.
 */
async function runSmallDrops(db: SupabaseClient, userId: string, connection: EbayConnectionContext, proposalId: string, maxDollars: number): Promise<{ auto: number; left: number }> {
  const { data } = await db.from("automation_proposal_items").select("id, action").eq("proposal_id", proposalId).eq("user_id", userId).eq("decision", "pending").limit(2000);
  const rows = (data ?? []).map((r) => ({ id: String(r.id), from: Number((r.action as { from?: unknown }).from), to: Number((r.action as { to?: unknown }).to) }));
  const ids = smallDropIds(rows, maxDollars);
  let auto = 0;
  if (ids.length) {
    const r = await approveItems(db, userId, proposalId, ids, connection, executeApproved);
    auto = r.done.length;
  }
  return { auto, left: rows.length - ids.length };
}

/** Morning part: price drops, Promoted listings, smart relist. */
export async function runMorningAutomations(db: SupabaseClient, userId: string, connection: EbayConnectionContext, deadline: number, now = Date.now()): Promise<Record<string, unknown>> {
  const modes: ApprovalModes = await readApprovalModes(db, userId);
  const out: Record<string, unknown> = { modes };
  const dropsLive = envOn("PRICE_DROPS_ENABLED") || envOn("MARKDOWN_SALES_ENABLED");
  const promoLive = envOn("PROMOTED_LISTINGS_ENABLED");

  if (dropsLive || promoLive) {
    const dropsAuto = modes.price_drops === "auto" && dropsLive;
    const promoAuto = modes.promoted === "auto" && promoLive;
    if (dropsAuto || promoAuto) {
      const r = await runAging({ db, logDb: db, connection }, userId, { send: true, deadline, parts: { drops: dropsAuto, promo: promoAuto }, holdOver: ALWAYS_ASK_OVER });
      out.aging = { done: r.done, failed: r.failed, promoted: r.promoted, reason: r.reason };
      if (dropsAuto && r.doneIds?.length) {
        const did = (r.plan?.drops ?? []).filter((p) => r.doneIds!.includes(p.listingId));
        await createProposal(db, userId, "price_drops", dropItems(r, did, now), { headline: `Lowered ${did.length} price${did.length === 1 ? "" : "s"} by itself.`, lines: [], count: did.length }, now, { status: "auto_done" });
      }
      // Expensive items always wait for a tap.
      if (dropsAuto && r.held?.length) await proposeDrops(db, userId, r, r.held, now);
    }
    const dropsAsk = modes.price_drops === "ask" && dropsLive;
    const promoAsk = modes.promoted === "ask" && promoLive;
    if (dropsAsk || promoAsk) {
      const p = await runAging({ db, connection }, userId, { send: false, parts: { drops: false, promo: !promoAsk } });
      if (p.reason) out.agingPlan = p.reason;
      if (dropsAsk && p.plan) {
        const small = (await readSpeed(db, userId)).smallDropAuto;
        const id = await proposeDrops(db, userId, p, p.plan.drops, now, { notify: !(small > 0) });
        out.dropsProposal = id;
        if (id && small > 0) {
          const r = await runSmallDrops(db, userId, connection, id, small).catch(() => ({ auto: 0, left: -1 }));
          out.smallDrops = r;
          if (r.left !== 0) await notifyProposal(db, userId, "price_drops", r.auto ? `Lowered ${r.auto} small price${r.auto === 1 ? "" : "s"} by itself; ${Math.max(r.left, 0) || "some"} bigger one${r.left === 1 ? "" : "s"} wait for your OK.` : "Price drops are waiting for your OK.", Math.max(r.left, 0));
        }
      }
      if (promoAsk && p.promoCandidates && p.promo?.enabled) {
        const skipped = await skippedRecently(db, userId, "promoted", now);
        const c = p.promoCandidates.filter((x) => !skipped.has(x.listingId)).slice(0, 200);
        const rate = p.promo.adRate;
        out.promoProposal = await createProposal(db, userId, "promoted", c.map((x) => ({ listingId: x.listingId, draftId: x.draftId, title: x.title, action: { adRate: rate, price: x.price } })), { headline: `Add ${c.length} item${c.length === 1 ? "" : "s"} to Promoted listings at ${rate}%.`, lines: promotedBenefitLines(c.length, rate, c[0]?.price ?? null), count: c.length }, now);
      }
    }
  }

  if (smartRelistLive()) {
    if (modes.smart_relist === "auto") {
      const r = await runSmartRelist({ db, connection }, userId, { send: true, deadline });
      out.relist = { done: r.done, failed: r.failed, reason: r.reason };
      const did = (r.results ?? []).filter((x) => x.newListingId);
      if (did.length) await createProposal(db, userId, "smart_relist", did.map((x) => ({ listingId: x.listingId, draftId: null, title: (r.plan?.relist.find((p) => p.listingId === x.listingId)?.title) ?? x.listingId, action: { newListingId: x.newListingId } })), { headline: `Relisted ${did.length} stale listing${did.length === 1 ? "" : "s"} by itself.`, lines: [], count: did.length }, now, { status: "auto_done" });
    } else {
      const r = await runSmartRelist({ db, connection }, userId, { send: false });
      if (r.enabled && r.plan) {
        const skipped = await skippedRecently(db, userId, "smart_relist", now);
        const list = r.plan.relist.filter((x) => !skipped.has(x.listingId));
        out.relistProposal = await createProposal(db, userId, "smart_relist", list.map((x) => ({ listingId: x.listingId, draftId: x.draftId ?? null, title: x.title, action: { price: x.price, ageDays: x.ageDays }, reason: `${x.ageDays} days live, no watchers, no sale.` })), { headline: `End and relist ${list.length} stale listing${list.length === 1 ? "" : "s"} as new.`, lines: relistBenefitLines(list.length), count: list.length }, now);
      }
    }
  }
  // Advisor round 4 (Dec 11, 2026): always ask first. Each part on its own,
  // so one failing never stops the others.
  const round4: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    if (Date.now() > deadline - 5_000) { round4[name] = "skipped: out of time"; return; }
    try { round4[name] = await fn(); } catch (e) { round4[name] = `error: ${(e as Error).message}`; }
  };
  await step("auctionsBack", () => returnUnsoldAuctions(db, userId, connection, now));
  await step("listDrafts", () => proposeListDrafts(db, userId, connection, now));
  await step("lastChance", () => proposeLastChance(db, userId, connection, now));
  await step("coverPhotos", () => proposeCoverPhotos(db, userId, deadline, now));
  await step("offersReminder", () => remindWaitingOffers(db, userId, now));
  out.round4 = round4;
  return out;
}

/** Evening part: offers to watchers. */
export async function runOffersAutomation(db: SupabaseClient, userId: string, connection: EbayConnectionContext, deadline: number, now = Date.now()): Promise<{ sent?: number; failed?: number; reason?: string; proposal?: string | null }> {
  if (!autoOffersLive()) return { reason: "AUTO_OFFERS_ENABLED is not 1" };
  const modes = await readApprovalModes(db, userId);
  if (modes.watcher_offers === "auto") {
    const r = await runAutoOffers({ db, logDb: db, connection }, userId, { send: true, deadline });
    const did = (r.plan?.send ?? []).filter((o) => r.sentIds?.includes(o.listingId));
    if (did.length) await createProposal(db, userId, "watcher_offers", did.map((o) => ({ listingId: o.listingId, draftId: o.draftId, title: o.title, action: { price: o.price, offerPrice: o.offerPrice, discountPercent: o.discountPercent } })), { headline: `Sent ${did.length} offer${did.length === 1 ? "" : "s"} to watchers by itself.`, lines: [], count: did.length }, now, { status: "auto_done" });
    return { sent: r.sent, failed: r.failed, reason: r.reason };
  }
  return planOffers(db, userId, connection, now);
}

/** "Ask first": plans today's offers and puts them on Approvals. Never sends. A plan that couldn't be read leaves the open one alone. */
async function planOffers(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now: number, opts: { notify?: boolean; ebay?: AutoOfferDeps["ebay"] } = {}): Promise<{ reason?: string; proposal?: string | null; planned?: boolean }> {
  const r = await runAutoOffers({ db, connection, now, ebay: opts.ebay }, userId, { send: false });
  if (!r.settings?.enabled || !r.plan) return { reason: r.reason ?? "Turned off in Settings." };
  const skipped = await skippedRecently(db, userId, "watcher_offers", now);
  const list = r.plan.send.filter((o) => !skipped.has(o.listingId));
  const proposal = await createProposal(db, userId, "watcher_offers", list.map((o) => ({ listingId: o.listingId, draftId: o.draftId, title: o.title, action: { price: o.price, offerPrice: o.offerPrice, discountPercent: o.discountPercent, minAllowed: o.minAllowed }, reason: `${o.discountPercent}% off: ${money(o.price)} → ${money(o.offerPrice)}${o.limitedBy ? ` (stopped at your ${o.limitedBy})` : ""}.` })), { headline: `Send ${list.length} offer${list.length === 1 ? "" : "s"} to people watching your items.`, lines: offerBenefitLines(list.map((o) => ({ price: o.price, offerPrice: o.offerPrice }))), count: list.length }, now, { notify: opts.notify });
  return { reason: r.reason, proposal, planned: true };
}

/**
 * The seller opened Approvals and the offers were planned a while ago: ask
 * eBay again who can get one, so the list is what can really go out now
 * (offers already sent some other way drop off, new watchers come in).
 * Only plans; nothing is sent. Anything in doubt keeps the open plan.
 */
export async function refreshWatcherOffers(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now(), ebay?: AutoOfferDeps["ebay"]): Promise<{ refreshed: boolean; reason?: string }> {
  if (!autoOffersLive()) return { refreshed: false, reason: "off" };
  if ((await readApprovalModes(db, userId)).watcher_offers !== "ask") return { refreshed: false, reason: "not asking first" };
  if ((await readSpeed(db, userId)).automationsPaused) return { refreshed: false, reason: "paused" };
  const { data: open } = await db.from("automation_proposals").select("id, created_at").eq("user_id", userId).eq("kind", "watcher_offers").eq("status", "open").order("created_at", { ascending: false }).limit(1);
  const cur = (open ?? [])[0] as { id: string; created_at: string } | undefined;
  if (!cur || !offersNeedRecheck(String(cur.created_at), now)) return { refreshed: false, reason: "fresh" };
  const { data: running } = await db.from("automation_proposal_items").select("id").eq("proposal_id", cur.id).eq("user_id", userId).eq("exec_status", "executing").limit(1);
  if (running?.length) return { refreshed: false, reason: "sending" };
  // Two screens open at once: only one of them checks (per 5 minutes).
  const { data: mine, error } = await db.rpc("claim_automation_part", { p_user: userId, p_part: "offersRecheck", p_date: String(Math.floor(now / 300_000)) });
  if (error || mine !== true) return { refreshed: false, reason: "busy" };
  const r = await planOffers(db, userId, connection, now, { notify: false, ebay });
  return { refreshed: r.planned === true, reason: r.reason };
}

/** Offers not answered in the evening get one line in the morning roundup. */
async function remindWaitingOffers(db: SupabaseClient, userId: string, now: number): Promise<number> {
  // Roundup sellers: last evening's alert is still in the queue for this morning.
  if ((await loadAlertContext(db, userId)).prefs.types.watcherOffers !== "now") return 0;
  const { data: open } = await db.from("automation_proposals").select("id, expires_at").eq("user_id", userId).eq("kind", "watcher_offers").eq("status", "open").limit(1);
  const p = (open ?? [])[0] as { id: string; expires_at: string | null } | undefined;
  if (!p || (p.expires_at && Date.parse(p.expires_at) <= now)) return 0;
  const { data: items } = await db.from("automation_proposal_items").select("id").eq("proposal_id", p.id).eq("user_id", userId).eq("decision", "pending").limit(500);
  const n = items?.length ?? 0;
  if (!n) return 0;
  await notify(db, userId, "approvals", { title: `${n} offer${n === 1 ? "" : "s"} still waiting to be sent`, body: "From last evening. Tap to check and send.", url: SEND_OFFERS_URL }, { dedup: `offersWaiting:${p.id}`, now });
  return n;
}
