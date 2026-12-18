// Automatic import of listings made in the eBay app (Nov 26, 2026). Server only.
//
// Every live eBay listing that isn't linked to a Listflow item yet becomes a
// linked "Live" item, filled from eBay's own data (GetItem): title, price,
// quantity, photos (eBay's image URLs, nothing re-uploaded), category, item
// specifics, SKU, listing start date, Best Offer floor.
//
// READ-ONLY on eBay (GetMyeBaySelling + GetItem only). Writes go to
// Listflow's own database, and only:
//   * new `drafts` rows (marked imported_from_ebay_at), or linking a draft
//     that already carries the same SKU (the same item, published from
//     Listflow, whose link wasn't saved yet), and
//   * this seller's app_settings bookkeeping (state + a short lease).
// Store intro / description templates are NOT applied: the description is
// stored exactly as eBay has it; the intro is only added if the seller
// later edits the item and taps "Update on eBay" (idempotent there).
//
// Dedupe: by eBay item number (UNIQUE (user_id, ebay_listing_id), migration
// 049 -> inserts are ON CONFLICT DO NOTHING, so two overlapping syncs can
// never create a duplicate) and by SKU. Resumable by design: "what's
// missing" is recomputed from eBay's live list minus what's already linked,
// so a step that times out just leaves the rest for the next step.
//
// Where it runs: after each background sync pass (app open, every 5 min),
// in a short loop while the first big import is going (POST
// /api/ebay/import), and from the daily / external crons.
import { skuConfirmed } from "@/lib/sku-live-core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { draftFieldsFromLiveItem, getLiveItem, isEndedStatus, liveItemHash, type LiveItem } from "@/lib/ebay-item";
import { fetchAllOfListType, isListTypeError, toListing } from "@/lib/ebay-listings";
import { selectAllRows } from "@/lib/db-pages";
import { titleWords } from "@/lib/draft-reconcile";
import {
  CONCURRENCY, DAILY_GETITEM_LIMIT, DISABLED_STATUS, LEASE_MS, MAX_ATTEMPTS, MAX_FAILURES, STEP_BUDGET_MS, STEP_MAX_ITEMS, VERIFY_EVERY_MS,
  importStatusView, isItemId, pickMissing, readImportSettings, saveImportState,
  type Candidate, type ImportStatus,
} from "@/lib/ebay-import-state";
export * from "@/lib/ebay-import-state";

const SKU_RE = /^[A-Za-z0-9]{1,50}$/;

/** The new Listflow row for a live eBay listing (pure). */
export function importRow(live: LiveItem, userId: string, nowIso: string, sku: string | null) {
  const f = draftFieldsFromLiveItem(live);
  return {
    ...f,
    user_id: userId,
    custom_sku: sku,
    ebay_listed_at: live.startTime ?? nowIso,
    best_offer_floor: live.bestOfferEnabled && live.minimumBestOfferPrice ? live.minimumBestOfferPrice : null,
    imported_from_ebay_at: nowIso,
    // Two-way sync baseline: "in step with eBay as of now".
    ebay_revision_hash: liveItemHash(live),
    ebay_synced_at: nowIso,
  };
}

type Db = SupabaseClient;
type Outcome = { kind: "created" | "linked" | "exists"; draftId?: string } | { kind: "error"; error: string };
type DbErr = { code?: string; message?: string } | null;

const listingConflict = (e: DbErr) => !!e && e.code === "23505" && /ebay_listing|user_listing/i.test(e.message ?? "");
const skuConflict = (e: DbErr) => !!e && e.code === "23505" && /custom_sku/i.test(e.message ?? "");

async function insertImported(db: Db, row: Record<string, unknown>): Promise<{ id: string | null; conflict: boolean; error: DbErr }> {
  // ON CONFLICT (user_id, ebay_listing_id) DO NOTHING: an overlapping run
  // that got there first wins; nothing is duplicated.
  const up = await db.from("drafts").upsert([row], { onConflict: "user_id,ebay_listing_id", ignoreDuplicates: true }).select("id");
  if (!up.error) {
    const id = (up.data as Array<{ id: string }> | null)?.[0]?.id ?? null;
    return { id, conflict: !id, error: null };
  }
  // 42P10 = the unique index isn't there (migration 049 not applied yet):
  // plain insert; the existence check before this still dedupes.
  if (up.error.code === "42P10" || /no unique or exclusion constraint/i.test(up.error.message ?? "")) {
    const ins = await db.from("drafts").insert([row]).select("id");
    if (ins.error) return { id: null, conflict: listingConflict(ins.error), error: listingConflict(ins.error) ? null : ins.error };
    return { id: (ins.data as Array<{ id: string }> | null)?.[0]?.id ?? null, conflict: false, error: null };
  }
  if (listingConflict(up.error)) return { id: null, conflict: true, error: null };
  return { id: null, conflict: false, error: up.error };
}

/** A draft id hidden in one of Listflow's older automatic SKUs (listflow-<uuid> / listflow<32 hex>). */
export function draftIdFromListflowSku(sku: string | null | undefined): string | null {
  const m = /^listflow-?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i.exec((sku ?? "").trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}-${m[5]}`.toLowerCase() : null;
}

/** How close (before/after eBay's start time) a draft's last save must be to count as "this listing". */
export const TITLE_LINK_BEFORE_MS = 24 * 3600_000;
export const TITLE_LINK_AFTER_MS = 15 * 60_000;

/**
 * Pure: the one unlinked draft that is clearly this listing by title + time
 * (every title word the same, saved within a day before eBay's start time).
 * null when none, or when more than one would fit (never guess).
 */
export function draftByTitleAndTime(
  drafts: Array<{ id: string; title: string | null; updated_at: string | null; created_at?: string | null }>,
  live: Pick<LiveItem, "title" | "startTime">,
): string | null {
  const start = live.startTime ? Date.parse(live.startTime) : NaN;
  const want = titleWords(live.title).join(" ");
  if (!want || !Number.isFinite(start)) return null;
  const hits = drafts.filter((d) => {
    if (titleWords(d.title).join(" ") !== want) return false;
    const t = Date.parse(d.updated_at ?? d.created_at ?? "");
    return Number.isFinite(t) && t >= start - TITLE_LINK_BEFORE_MS && t <= start + TITLE_LINK_AFTER_MS;
  });
  return hits.length === 1 ? hits[0].id : null;
}

/** Link an existing unlinked draft to this listing (only if it's still unlinked). */
async function linkDraft(db: Db, userId: string, draftId: string, live: LiveItem, nowIso: string): Promise<Outcome | null> {
  const upd = await db.from("drafts").update({ ebay_listing_id: live.itemId, ebay_listed_at: live.startTime ?? nowIso }).eq("id", draftId).eq("user_id", userId).is("ebay_listing_id", null).select("id");
  if (!upd.error && (upd.data as unknown[] | null)?.length) return { kind: "linked", draftId };
  if (listingConflict(upd.error)) return { kind: "exists" };
  return null;
}

/** Import (or link) one live listing. Idempotent. */
export async function importOne(db: Db, userId: string, live: LiveItem, nowIso: string): Promise<Outcome> {
  const itemId = live.itemId;
  const existing = await db.from("drafts").select("id").eq("user_id", userId).eq("ebay_listing_id", itemId).limit(1).maybeSingle();
  if (existing.error) return { kind: "error", error: existing.error.message };
  if (existing.data?.id) return { kind: "exists", draftId: existing.data.id as string };

  // Listflow's older automatic SKUs carry the draft id itself.
  const skuDraftId = draftIdFromListflowSku(live.sku);
  if (skuDraftId) {
    const linked = await linkDraft(db, userId, skuDraftId, live, nowIso);
    if (linked) return linked;
  }

  let sku = live.sku && SKU_RE.test(live.sku) ? live.sku : null;
  if (sku) {
    // A SKU the seller allowed on two items (sku_live_ok, migration 079) can
    // be on more than one draft. A draft that took it "anyway" is never
    // linked by SKU alone: it may be a different item from this listing.
    type SameRow = { id: string; ebay_listing_id: string | null; sku_live_ok?: string | null };
    const same = await db.from("drafts").select("id, ebay_listing_id, sku_live_ok").eq("user_id", userId).eq("custom_sku", sku).limit(10);
    const rows = (same.error
      ? (await db.from("drafts").select("id, ebay_listing_id").eq("user_id", userId).eq("custom_sku", sku).limit(10)).data ?? []
      : same.data ?? []) as SameRow[];
    const mine = rows.find((x) => x.ebay_listing_id === itemId);
    const plain = rows.filter((x) => !skuConfirmed(sku, x.sku_live_ok));
    const row: SameRow | null = mine ?? (plain.length === 1 ? plain[0] : plain.find((x) => x.ebay_listing_id) ?? null);
    if (!mine && rows.some((x) => !x.ebay_listing_id && skuConfirmed(sku, x.sku_live_ok)) && (!row || !row.ebay_listing_id)) {
      sku = null; // allowed twice: import as its own item, never guess the link
    } else if (row && !row.ebay_listing_id) {
      // Same SKU, not on eBay yet in Listflow's eyes: it's this item (listed
      // from Listflow, link not saved yet) -> link it, never a second copy.
      const upd = await db.from("drafts").update({ ebay_listing_id: itemId, ebay_listed_at: live.startTime ?? nowIso }).eq("id", row.id).eq("user_id", userId).is("ebay_listing_id", null).select("id");
      if (!upd.error && (upd.data as unknown[] | null)?.length) return { kind: "linked", draftId: row.id };
      if (listingConflict(upd.error)) return { kind: "exists" };
      // Linked by someone else meanwhile: fall through to the checks below.
      const again = await db.from("drafts").select("id").eq("user_id", userId).eq("ebay_listing_id", itemId).limit(1).maybeSingle();
      if (again.data?.id) return { kind: "exists", draftId: again.data.id as string };
      sku = null;
    } else if (row && row.ebay_listing_id === itemId) {
      return { kind: "exists", draftId: row.id };
    } else if (row) {
      sku = null; // that SKU is on another of your items already
    }
  }

  // Published from Listflow but the link was never saved, and eBay has no
  // SKU we recognise: the one unlinked draft with exactly this title, saved
  // shortly before the listing started, is this item -> link it instead of
  // making a second copy (Dec 1, 2026).
  const unlinked = await db.from("drafts").select("id, title, updated_at, created_at").eq("user_id", userId).is("ebay_listing_id", null).is("imported_from_ebay_at", null).is("lot_parent_id", null).limit(1000);
  if (!unlinked.error) {
    const hit = draftByTitleAndTime((unlinked.data ?? []) as Array<{ id: string; title: string | null; updated_at: string | null; created_at: string | null }>, live);
    if (hit) {
      const linked = await linkDraft(db, userId, hit, live, nowIso);
      if (linked) return linked;
    }
  }

  const row = importRow(live, userId, nowIso, sku);
  let r = await insertImported(db, row);
  if (r.error && skuConflict(r.error)) r = await insertImported(db, { ...row, custom_sku: null });
  if (r.error) return { kind: "error", error: r.error.message ?? "Couldn't save." };
  if (r.conflict || !r.id) {
    const again = await db.from("drafts").select("id").eq("user_id", userId).eq("ebay_listing_id", itemId).limit(1).maybeSingle();
    return { kind: "exists", draftId: (again.data?.id as string | undefined) ?? undefined };
  }
  return { kind: "created", draftId: r.id };
}

/** One run at a time per seller (another tab, the cron): a short lease. */
async function claimLease(db: Db, userId: string, now: number): Promise<string | null> {
  const nowIso = new Date(now).toISOString();
  const until = new Date(now + LEASE_MS).toISOString();
  const { data, error } = await db
    .from("app_settings")
    .update({ ebay_import_lease_until: until })
    .eq("user_id", userId)
    .or(`ebay_import_lease_until.is.null,ebay_import_lease_until.lt."${nowIso}"`)
    .select("user_id");
  // Can't take a lease (e.g. column missing): run anyway -- the unique index
  // still makes a duplicate impossible; the lease only saves eBay calls.
  if (error) return NO_LEASE;
  return (data as unknown[] | null)?.length ? until : null;
}

const NO_LEASE = "none";

async function releaseLease(db: Db, userId: string, until: string): Promise<void> {
  if (until === NO_LEASE) return;
  await db.from("app_settings").update({ ebay_import_lease_until: null }).eq("user_id", userId).eq("ebay_import_lease_until", until);
}

// ---------------------------------------------------------------- step --

export interface StepDeps {
  /** Live listings on eBay (id, title, start). Default: GetMyeBaySelling ActiveList (cached). */
  activeList?: () => Promise<Candidate[] | { error: string }>;
  getItem?: (itemId: string) => Promise<LiveItem | { error: string }>;
}

export interface StepResult {
  status: ImportStatus;
  /** Item numbers linked to Listflow in this step (new or by SKU). */
  importedIds: string[];
  created: number;
  linked: number;
  failed: number;
  skipped?: string;
}

async function defaultActiveList(): Promise<Candidate[] | { error: string }> {
  const r = await fetchAllOfListType("ActiveList");
  if (isListTypeError(r)) return { error: r.error };
  return r.items.map((x) => toListing(x, "active")).filter((l) => l.listingId).map((l) => ({ listingId: l.listingId, title: l.title, startTime: l.startTime }));
}

async function linkedAmong(db: Db, userId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("drafts").select("ebay_listing_id").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ ebay_listing_id: string | null }>) if (r.ebay_listing_id) out.add(String(r.ebay_listing_id));
  }
  return out;
}

/** Item numbers of linked drafts sitting in the recycle bin. */
async function trashedListingIds(db: Db, userId: string): Promise<Set<string>> {
  const { data, error } = await selectAllRows<{ listing?: unknown }>(() => db.from("draft_trash").select("listing:row->>ebay_listing_id").eq("user_id", userId));
  if (error) return new Set();
  return new Set(data.map((r) => r.listing).filter(isItemId));
}

const today = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * One import step: must run inside an eBay request context. `candidates`
 * (from the sync pass) is enough once the first import is done; otherwise
 * (and every VERIFY_EVERY_MS) the whole live list is checked.
 */
export async function runImportStep(db: Db, userId: string, opts: { now?: () => number; budgetMs?: number; maxItems?: number; candidates?: Candidate[]; full?: boolean; retry?: boolean; deps?: StepDeps } = {}): Promise<StepResult> {
  const clock = opts.now ?? Date.now;
  const started = clock();
  const settings = await readImportSettings(db, userId);
  const none = (status: ImportStatus, skipped: string): StepResult => ({ status, importedIds: [], created: 0, linked: 0, failed: 0, skipped });
  if (!settings.available) return none({ ...DISABLED_STATUS, available: false }, "migration 049 not applied");
  let state = settings.state;
  if (!settings.enabled) return none(importStatusView(state, false), "turned off");

  if (state.day !== today(started)) state = { ...state, day: today(started), callsToday: 0, paused: null };
  if (opts.retry) state = { ...state, paused: null, failures: state.failures.map((f) => ({ ...f, attempts: 0 })) };
  if (state.callsToday >= DAILY_GETITEM_LIMIT) {
    return none(importStatusView({ ...state, paused: state.paused ?? "daily limit" }, true), "daily limit");
  }

  const full = !!opts.full || !!opts.retry || !state.backfillDone || !state.lastFullAt || started - Date.parse(state.lastFullAt) >= VERIFY_EVERY_MS;
  const cands = full ? null : (opts.candidates ?? []).filter((c) => isItemId(c.listingId));
  if (cands && !cands.length) return none(importStatusView(state, true), "nothing new");

  const lease = await claimLease(db, userId, started);
  if (!lease) return { ...none(importStatusView(state, true), "busy"), status: { ...importStatusView(state, true), busy: true } };

  const deps = { activeList: opts.deps?.activeList ?? defaultActiveList, getItem: opts.deps?.getItem ?? getLiveItem };
  const importedIds: string[] = [];
  let created = 0, linkedNow = 0, failed = 0;
  try {
    let list: Candidate[];
    if (full) {
      const a = await deps.activeList();
      if ("error" in a) {
        state = { ...state, lastError: a.error.slice(0, 200), lastRunAt: new Date(clock()).toISOString() };
        await saveImportState(db, userId, state);
        return none(importStatusView(state, true), "eBay error");
      }
      list = a;
      if (!state.startedAt) state = { ...state, startedAt: new Date(started).toISOString() };
    } else {
      list = cands!;
    }
    const ids = list.map((c) => c.listingId);
    const linked = await linkedAmong(db, userId, ids);
    const ignored = new Set([...state.ignored, ...(await trashedListingIds(db, userId))]);
    const { todo, waiting } = pickMissing(list, linked, ignored, state.failures, started, { retry: opts.retry });

    const failures = new Map(state.failures.map((f) => [f.listingId, f]));
    const max = opts.maxItems ?? STEP_MAX_ITEMS;
    const budget = opts.budgetMs ?? STEP_BUDGET_MS;
    let next = 0;
    let calls = state.callsToday;
    const nowIso = () => new Date(clock()).toISOString();
    const worker = async () => {
      while (next < todo.length && next < max && clock() - started < budget && calls < DAILY_GETITEM_LIMIT) {
        const c = todo[next++];
        calls++;
        let live: LiveItem | { error: string };
        try { live = await deps.getItem(c.listingId); } catch (e) { live = { error: (e as Error).message }; }
        let outcome: Outcome;
        if ("error" in live) outcome = { kind: "error", error: live.error };
        else if (isEndedStatus(live.status)) { failures.delete(c.listingId); continue; } // ended meanwhile: nothing to import
        else outcome = await importOne(db, userId, live, nowIso()).catch((e) => ({ kind: "error" as const, error: (e as Error).message }));
        if (outcome.kind === "error") {
          failed++;
          const prev = failures.get(c.listingId);
          failures.set(c.listingId, { listingId: c.listingId, title: (("title" in live && live.title) || c.title || `eBay item ${c.listingId}`).slice(0, 120), error: outcome.error.slice(0, 200), attempts: (prev?.attempts ?? 0) + 1, at: nowIso() });
        } else {
          failures.delete(c.listingId);
          linked.add(c.listingId);
          if (outcome.kind === "created") { created++; importedIds.push(c.listingId); }
          if (outcome.kind === "linked") { linkedNow++; importedIds.push(c.listingId); }
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    const at = nowIso();
    // Still to do: not linked and not given up on (a failure is retried up to MAX_ATTEMPTS).
    const remainingTodo = todo.filter((c) => !linked.has(c.listingId) && (failures.get(c.listingId)?.attempts ?? 0) < MAX_ATTEMPTS).length;
    state = {
      ...state,
      callsToday: calls,
      paused: calls >= DAILY_GETITEM_LIMIT && remainingTodo > 0 ? "daily limit" : null,
      lastRunAt: at,
      lastError: null,
      importedTotal: state.importedTotal + created,
      unseen: state.unseen + created,
      unseenSince: created && !state.unseenSince ? at : state.unseenSince,
      failures: [...failures.values()].filter((f) => !linked.has(f.listingId)).slice(-MAX_FAILURES),
    };
    if (full) {
      const counted = list.filter((c) => !ignored.has(c.listingId));
      const total = new Set(counted.map((c) => c.listingId)).size;
      const inListflow = new Set(counted.filter((c) => linked.has(c.listingId)).map((c) => c.listingId)).size;
      const doneNow = remainingTodo === 0;
      state = {
        ...state,
        total,
        inListflow,
        waiting,
        backfillDone: state.backfillDone || doneNow,
        doneAt: state.doneAt ?? (doneNow ? at : null),
        lastFullAt: doneNow ? at : state.lastFullAt,
      };
    } else if (state.inListflow != null) {
      // New listings since the last full check: both counts grow.
      state = { ...state, inListflow: state.inListflow + created + linkedNow, total: (state.total ?? state.inListflow) + created + linkedNow };
    }
    await saveImportState(db, userId, state);
    return { status: importStatusView(state, true), importedIds, created, linked: linkedNow, failed };
  } finally {
    await releaseLease(db, userId, lease).catch(() => {});
  }
}
