// Ask-first automations, server side (migration 068). The cron builds
// proposals for parts in "ask" mode; the seller approves (all or some) or
// skips on /approvals; approval runs ONLY those items through the same code
// the automatic run uses, after re-checking they still match eBay.
import type { SupabaseClient } from "@supabase/supabase-js";
import { logAppEvent } from "@/lib/app-events";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { ebayContext } from "@/lib/ebay-request-context";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { notify, loadAlertContext } from "@/lib/notify-server";
import { approvalExpiryHours } from "@/lib/notifications";
import { localClock } from "@/lib/automation-schedule";
import { applyEdits, type ApproveEdits } from "@/lib/approval-edits";
import { APPROVAL_LABELS, SEND_OFFERS_URL, carryFirstAsked, expiresAt, parseApprovalModes, recentlySkipped, type ApprovalModes, type ProposalKind, type DropTrackRecord } from "@/lib/approvals";

export interface ProposalItemInput {
  listingId: string | null;
  draftId: string | null;
  title: string;
  action: Record<string, unknown>;
  reason?: string | null;
}

export interface ProposalSummary {
  headline: string;
  lines: string[];
  count: number;
  [k: string]: unknown;
}

export async function readApprovalModes(db: SupabaseClient, userId: string): Promise<ApprovalModes> {
  const { data, error } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  if (error) return parseApprovalModes(null); // can't read -> ask (fails safe)
  const raw = (data as { speed_settings?: unknown } | null)?.speed_settings;
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return parseApprovalModes(o.approval);
}

/** Listing ids the seller skipped for this kind in the last 14 days. */
export async function skippedRecently(db: SupabaseClient, userId: string, kind: ProposalKind, now = Date.now()): Promise<Set<string>> {
  const since = new Date(now - 14 * 86_400_000).toISOString();
  const { data: props } = await db.from("automation_proposals").select("id").eq("user_id", userId).eq("kind", kind).gte("created_at", since).limit(200);
  const ids = (props ?? []).map((p) => String(p.id));
  if (!ids.length) return new Set();
  const { data } = await db.from("automation_proposal_items").select("ebay_listing_id, decided_at").eq("user_id", userId).in("proposal_id", ids).eq("decision", "skipped").limit(5000);
  return recentlySkipped((data ?? []) as Array<{ ebay_listing_id: string | null; decided_at: string | null }>, now);
}

/** Drops Listflow made in the last 90 days and how many of those items sold within 14 days. */
export async function dropTrackRecord(db: SupabaseClient, userId: string, now = Date.now()): Promise<DropTrackRecord | null> {
  const { data: drops } = await db.from("price_drop_log").select("draft_id, created_at").eq("user_id", userId).eq("status", "done").gte("created_at", new Date(now - 90 * 86_400_000).toISOString()).not("draft_id", "is", null).limit(5000);
  if (!drops?.length) return { drops: 0, soldWithin14: 0 };
  const ids = [...new Set(drops.map((d) => String(d.draft_id)))];
  const sold = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("drafts").select("id, sold_at").eq("user_id", userId).in("id", ids.slice(i, i + 200)).not("sold_at", "is", null);
    for (const d of data ?? []) sold.set(String(d.id), Date.parse(String(d.sold_at)));
  }
  let soldWithin14 = 0;
  for (const d of drops) {
    const s = sold.get(String(d.draft_id));
    const t = Date.parse(String(d.created_at));
    if (s && s >= t && s - t <= 14 * 86_400_000) soldWithin14++;
  }
  return { drops: drops.length, soldWithin14 };
}

/**
 * Replaces the open proposal of this kind with a new one (or just closes the
 * old one when there's nothing to ask). Notifies the seller. Returns the id.
 */
export async function createProposal(db: SupabaseClient, userId: string, kind: ProposalKind, items: ProposalItemInput[], summary: ProposalSummary, now = Date.now(), opts: { notify?: boolean; status?: "open" | "auto_done" } = {}): Promise<string | null> {
  const status = opts.status ?? "open";
  let firstAsked: Array<string | null> = items.map(() => null);
  if (status === "open") {
    // Items the seller never answered carry their "first asked" day into the new plan (shown as "Waiting N days").
    firstAsked = await previousFirstAsked(db, userId, kind, items).catch(() => firstAsked);
    await db.from("automation_proposals").update({ status: "superseded", decided_at: new Date(now).toISOString() }).eq("user_id", userId).eq("kind", kind).eq("status", "open");
  }
  if (!items.length) return null;
  // Requests sent in the daily roundup stay open until the roundup after next + 3 h (min 23 h).
  let minHours = 23;
  if (status === "open") {
    const ctx = await loadAlertContext(db, userId).catch(() => null);
    if (ctx) minHours = approvalExpiryHours(ctx.prefs, localClock(now, ctx.timeZone).hour);
  }
  const waiting = firstAsked.filter((x): x is string => !!x).sort()[0];
  if (waiting) summary = { ...summary, waitingSince: waiting };
  const { data, error } = await db.from("automation_proposals").insert({
    user_id: userId, kind, status, summary, created_at: new Date(now).toISOString(), expires_at: status === "open" ? expiresAt(kind, now, minHours) : null,
  }).select("id").single();
  if (error || !data) return null;
  const id = String((data as { id: unknown }).id);
  const rows = items.map((it, i) => ({
    proposal_id: id, user_id: userId, ebay_listing_id: it.listingId, draft_id: it.draftId, title: it.title.slice(0, 200),
    action: firstAsked[i] ? { ...it.action, firstAskedAt: firstAsked[i] } : it.action, reason: it.reason ?? null,
    ...(status === "auto_done" ? { decision: "approved", exec_status: "done", decided_at: new Date(now).toISOString(), executed_at: new Date(now).toISOString() } : {}),
  }));
  for (let i = 0; i < rows.length; i += 200) await db.from("automation_proposal_items").insert(rows.slice(i, i + 200));
  if (status === "open" && opts.notify !== false) await notifyProposal(db, userId, kind, summary.headline, items.length);
  if (status === "auto_done") await notify(db, userId, "didIt", { title: `Listflow did: ${APPROVAL_LABELS[kind].title}`, body: summary.headline, url: "/approvals" }).catch(() => null);
  return id;
}

/** App health line + phone alert for a plan waiting for the seller's OK. */
export async function notifyProposal(db: SupabaseClient, userId: string, kind: ProposalKind, headline: string, count: number): Promise<void> {
  const label = APPROVAL_LABELS[kind].title;
  await logAppEvent(db, userId, { source: "cron", level: "info", code: "automation.proposal", message: `${label}: ${headline} Waiting for your OK in Approvals.`, detail: { kind, count } }).catch(() => false);
  // Offers to watchers have their own alert: it comes the same evening and
  // opens straight on the offers, instead of being one of "4 OKs waiting" the next morning.
  if (kind === "watcher_offers") {
    await notify(db, userId, "watcherOffers", { title: `${count} offer${count === 1 ? "" : "s"} ready to send`, body: count === 1 ? "Someone is watching this item and hasn't bought it yet. Tap to check and send." : "People are watching these items and haven't bought yet. Tap to check and send.", url: SEND_OFFERS_URL }).catch(() => null);
    return;
  }
  await notify(db, userId, "approvals", { title: `${label}: your OK needed`, body: headline, url: "/approvals" }).catch(() => null);
}

async function previousFirstAsked(db: SupabaseClient, userId: string, kind: ProposalKind, items: ProposalItemInput[]): Promise<Array<string | null>> {
  const { data: open } = await db.from("automation_proposals").select("id, created_at").eq("user_id", userId).eq("kind", kind).eq("status", "open").limit(5);
  if (!open?.length) return items.map(() => null);
  const created = new Map(open.map((p) => [String(p.id), String(p.created_at)]));
  const { data } = await db.from("automation_proposal_items").select("proposal_id, ebay_listing_id, draft_id, action").eq("user_id", userId).in("proposal_id", [...created.keys()]).eq("decision", "pending").limit(5000);
  const prev = (data ?? []).map((r) => ({
    listingId: (r.ebay_listing_id as string | null) ?? null,
    draftId: (r.draft_id as string | null) ?? null,
    firstAskedAt: typeof (r.action as { firstAskedAt?: unknown } | null)?.firstAskedAt === "string" ? String((r.action as { firstAskedAt: string }).firstAskedAt) : null,
    proposalCreatedAt: created.get(String(r.proposal_id)) ?? new Date().toISOString(),
  }));
  return carryFirstAsked(prev, items);
}

/** Open plan items waiting for the seller's OK (for the email digest and Home). */
export async function waitingApprovals(db: SupabaseClient, userId: string, now = Date.now()): Promise<number> {
  const { data: open } = await db.from("automation_proposals").select("id, expires_at").eq("user_id", userId).eq("status", "open").limit(20);
  const ids = (open ?? []).filter((p) => !p.expires_at || Date.parse(String(p.expires_at)) > now).map((p) => String(p.id));
  if (!ids.length) return 0;
  const { count } = await db.from("automation_proposal_items").select("id", { count: "exact", head: true }).eq("user_id", userId).in("proposal_id", ids).eq("decision", "pending");
  return count ?? 0;
}

export interface ExecResult { done: string[]; failed: Array<{ id: string; error: string }>; stale: string[]; reason?: string }

type ClaimedItem = { id: string; ebay_listing_id: string | null; draft_id: string | null; action: Record<string, unknown> };

/** Claims items for this approval in one atomic update, so a double tap or two devices can't run them twice. */
async function claimItems(db: SupabaseClient, userId: string, proposalId: string, itemIds: string[] | "all"): Promise<ClaimedItem[]> {
  let q = db.from("automation_proposal_items").update({ decision: "approved", exec_status: "executing", decided_at: new Date().toISOString() })
    .eq("user_id", userId).eq("proposal_id", proposalId).eq("decision", "pending").is("exec_status", null);
  if (itemIds !== "all") q = q.in("id", itemIds.slice(0, 500));
  const { data } = await q.select("id, ebay_listing_id, draft_id, action");
  return (data ?? []) as ClaimedItem[];
}

export async function loadOpenProposal(db: SupabaseClient, userId: string, proposalId: string, now = Date.now()): Promise<{ id: string; kind: ProposalKind; status: string; expired: boolean } | null> {
  const { data } = await db.from("automation_proposals").select("id, kind, status, expires_at").eq("id", proposalId).eq("user_id", userId).maybeSingle();
  if (!data) return null;
  const exp = data.expires_at ? Date.parse(String(data.expires_at)) : Infinity;
  return { id: String(data.id), kind: data.kind as ProposalKind, status: String(data.status), expired: now > exp };
}

/** Closes the proposal when nothing is left to decide. */
async function closeIfDecided(db: SupabaseClient, userId: string, proposalId: string) {
  const { count } = await db.from("automation_proposal_items").select("id", { count: "exact", head: true }).eq("proposal_id", proposalId).eq("user_id", userId).eq("decision", "pending");
  if (!count) await db.from("automation_proposals").update({ status: "done", decided_at: new Date().toISOString() }).eq("id", proposalId).eq("user_id", userId).eq("status", "open");
}

export async function skipItems(db: SupabaseClient, userId: string, proposalId: string, itemIds: string[] | "all"): Promise<number> {
  let q = db.from("automation_proposal_items").update({ decision: "skipped", decided_at: new Date().toISOString() }).eq("user_id", userId).eq("proposal_id", proposalId).eq("decision", "pending");
  if (itemIds !== "all") q = q.in("id", itemIds.slice(0, 500));
  const { data } = await q.select("id");
  await closeIfDecided(db, userId, proposalId);
  return data?.length ?? 0;
}

/** The kind-specific "do it" step, injected so tests can run without eBay. */
export type Executor = (kind: ProposalKind, items: ClaimedItem[], ctx: { db: SupabaseClient; userId: string; connection: EbayConnectionContext; deadline: number }) => Promise<ExecResult>;

export async function approveItems(db: SupabaseClient, userId: string, proposalId: string, itemIds: string[] | "all", connection: EbayConnectionContext, execute: Executor, now = Date.now(), edits: ApproveEdits = {}): Promise<ExecResult & { error?: string; unchanged?: number }> {
  const p = await loadOpenProposal(db, userId, proposalId, now);
  if (!p) return { done: [], failed: [], stale: [], error: "This request isn't there anymore." };
  if (p.status !== "open") return { done: [], failed: [], stale: [], error: "This request was already handled or replaced by a newer one." };
  if (p.expired) {
    await db.from("automation_proposals").update({ status: "expired" }).eq("id", proposalId).eq("user_id", userId);
    return { done: [], failed: [], stale: [], error: "This request expired: prices or buyers may have changed. A fresh one comes with the next run." };
  }
  // Paused or on vacation: nothing runs, even when approved.
  const { data: ss } = await db.from("app_settings").select("speed_settings").eq("user_id", userId).maybeSingle();
  if (parseSpeedSettings((ss as { speed_settings?: unknown } | null)?.speed_settings ?? null).automationsPaused) {
    return { done: [], failed: [], stale: [], error: "Automations are paused (Settings → Quick switches). Turn the pause off, then approve." };
  }
  const hasEdits = !!(edits.choice && edits.choice !== "planned") || !!(edits.prices && Object.keys(edits.prices).length) || edits.offerPercent != null;
  if (hasEdits) {
    // Check typed prices BEFORE anything is claimed, so a bad one changes nothing.
    let q = db.from("automation_proposal_items").select("id, action").eq("user_id", userId).eq("proposal_id", proposalId).eq("decision", "pending");
    if (itemIds !== "all") q = q.in("id", itemIds.slice(0, 500));
    const { data: rows } = await q;
    for (const r of (rows ?? []) as Array<{ id: string; action: Record<string, unknown> }>) {
      const x = applyEdits(p.kind, String(r.id), r.action ?? {}, edits);
      if ("error" in x) return { done: [], failed: [], stale: [], error: x.error };
    }
  }
  let claimed = await claimItems(db, userId, proposalId, itemIds);
  if (!claimed.length) return { done: [], failed: [], stale: [], error: "Nothing left to approve here." };
  let unchanged = 0;
  if (hasEdits) {
    const keep: ClaimedItem[] = [];
    for (const c of claimed) {
      const x = applyEdits(p.kind, c.id, c.action ?? {}, edits);
      if ("skip" in x) {
        unchanged++;
        await db.from("automation_proposal_items").update({ decision: "skipped", exec_status: null, error: x.skip }).eq("id", c.id).eq("user_id", userId);
        continue;
      }
      if ("error" in x) { keep.push(c); continue; } // checked above; can't happen
      if (x.action !== c.action) await db.from("automation_proposal_items").update({ action: x.action }).eq("id", c.id).eq("user_id", userId);
      keep.push({ ...c, action: x.action });
    }
    claimed = keep;
    if (!claimed.length) { await closeIfDecided(db, userId, proposalId); return { done: [], failed: [], stale: [], unchanged }; }
  }
  let r: ExecResult;
  try {
    r = await ebayContext.run(connection, () => execute(p.kind, claimed, { db, userId, connection, deadline: Date.now() + 45_000 }));
  } catch (e) {
    r = { done: [], failed: claimed.map((c) => ({ id: c.id, error: (e as Error).message })), stale: [] };
  }
  const at = new Date().toISOString();
  const byItem = new Map<string, { exec_status: string; error: string | null }>();
  for (const id of r.done) byItem.set(id, { exec_status: "done", error: null });
  for (const f of r.failed) byItem.set(f.id, { exec_status: "failed", error: f.error.slice(0, 500) });
  for (const id of r.stale) byItem.set(id, { exec_status: "stale", error: "Changed since you were asked (price or buyers). It will be asked again next time if it still applies." });
  for (const c of claimed) {
    const u = byItem.get(c.id) ?? { exec_status: "failed", error: r.reason ?? "Ran out of time; it will come up again next run." };
    await db.from("automation_proposal_items").update({ ...u, executed_at: at }).eq("id", c.id).eq("user_id", userId);
  }
  await closeIfDecided(db, userId, proposalId);
  return { ...r, unchanged };
}
