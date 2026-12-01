// Daily self-check (Dec 2026 bug hunt): the consistency checks that found
// the "listed item still shows as a draft" class of problem, run for every
// seller by the daily cron and on demand from Settings -> App health.
//
// It reads only Listflow's own database (never eBay) and repairs only cases
// where the right value is unambiguous:
//   * missing app_settings row                -> create it (defaults)
//   * "live on eBay, not in Listflow" entries
//     that are in fact linked                 -> drop them from the alert list
//   * a draft whose exact title matches
//     exactly one such eBay listing (and no
//     other draft/listing shares that title)  -> link it (it was listed; the
//                                                link save was lost). The daily
//     run only does this when the draft was saved in the 24 h before eBay
//     showed the listing; otherwise it waits for a tap on Fix.
//   * an import lease stuck far in the future -> clear it
// Everything else is reported in plain English, never changed.
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAllRows } from "@/lib/db-pages";
import { parseState, type SyncState } from "@/lib/ebay-auto-sync";
import { parseImportState, type ImportState } from "@/lib/ebay-import-state";
import { ensureSettingsRow } from "@/lib/settings-row";
import { saveListingLink } from "@/lib/listing-link";
import { logAppEvent, type EventSource } from "@/lib/app-events";

export interface DraftLite {
  id: string;
  title: string | null;
  custom_sku: string | null;
  ebay_listing_id: string | null;
  ebay_listed_at: string | null;
  updated_at: string | null;
}

export type IssueCode =
  | "no_settings_row"
  | "stale_unlinked"
  | "listed_still_draft"
  | "dup_listing"
  | "dup_sku"
  | "listed_no_date"
  | "sync_stale"
  | "sync_error"
  | "import_failures"
  | "import_paused"
  | "import_error"
  | "import_lease_stuck"
  | "trash_overdue";

export interface Issue {
  code: IssueCode;
  level: "error" | "warning";
  count: number;
  /** Plain English, phone-sized. */
  text: string;
  /** A few affected draft ids / item numbers. */
  sample?: string[];
  /** true = "Fix" can repair it safely. */
  fixable: boolean;
}

export type Repair =
  | { kind: "settings_row" }
  | { kind: "drop_unlinked"; listingIds: string[] }
  | { kind: "link"; draftId: string; listingId: string; title: string; seenAt?: string | null; /** Safe without asking: the draft was saved in the 24 h before eBay showed the listing (same rule as auto-import). */ auto?: boolean }
  | { kind: "clear_lease" };

export interface CheckInput {
  drafts: DraftLite[];
  sync: SyncState | null;
  importState: ImportState | null;
  importEnabled: boolean;
  connected: boolean;
  hasSettingsRow: boolean;
  leaseUntil: string | null;
  trashOverdue: number;
  now: number;
}

const DAY = 86_400_000;
const norm = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Pure: what's wrong, and which of it is safe to repair. */
export function findIssues(input: CheckInput): { issues: Issue[]; repairs: Repair[] } {
  const issues: Issue[] = [];
  const repairs: Repair[] = [];
  const { drafts, now } = input;

  if (!input.hasSettingsRow) {
    issues.push({ code: "no_settings_row", level: "error", count: 1, text: "Your settings record was missing, so sync and import couldn't save their progress.", fixable: true });
    repairs.push({ kind: "settings_row" });
  }

  // eBay listing linked to more than one item.
  const byListing = new Map<string, string[]>();
  const bySku = new Map<string, string[]>();
  for (const d of drafts) {
    if (d.ebay_listing_id) byListing.set(String(d.ebay_listing_id), [...(byListing.get(String(d.ebay_listing_id)) ?? []), d.id]);
    const sku = (d.custom_sku ?? "").trim();
    if (sku) bySku.set(sku, [...(bySku.get(sku) ?? []), d.id]);
  }
  const dupListings = [...byListing.entries()].filter(([, ids]) => ids.length > 1);
  if (dupListings.length) issues.push({ code: "dup_listing", level: "error", count: dupListings.length, text: `${plural(dupListings.length, "eBay listing")} ${dupListings.length === 1 ? "is" : "are"} linked to more than one Listflow item.`, sample: dupListings.slice(0, 5).map(([id]) => id), fixable: false });
  const dupSkus = [...bySku.entries()].filter(([, ids]) => ids.length > 1);
  if (dupSkus.length) issues.push({ code: "dup_sku", level: "warning", count: dupSkus.length, text: `${plural(dupSkus.length, "SKU")} ${dupSkus.length === 1 ? "is" : "are"} used on more than one item (the pick list may point to the wrong box).`, sample: dupSkus.slice(0, 5).map(([s]) => s), fixable: false });

  const noDate = drafts.filter((d) => d.ebay_listing_id && !d.ebay_listed_at);
  if (noDate.length) issues.push({ code: "listed_no_date", level: "warning", count: noDate.length, text: `${plural(noDate.length, "live item")} ${noDate.length === 1 ? "has" : "have"} no listing date, so aging and price drops skip ${noDate.length === 1 ? "it" : "them"}.`, sample: noDate.slice(0, 5).map((d) => d.id), fixable: false });

  // The sync's "live on eBay, not in Listflow" list vs what's linked.
  const unlinked = input.sync?.unlinked ?? [];
  const stale = unlinked.filter((u) => byListing.has(u.listingId));
  if (stale.length) {
    issues.push({ code: "stale_unlinked", level: "warning", count: stale.length, text: `${plural(stale.length, "listing")} showed as "not in Listflow" although ${stale.length === 1 ? "it is" : "they are"} linked.`, sample: stale.slice(0, 5).map((u) => u.listingId), fixable: true });
    repairs.push({ kind: "drop_unlinked", listingIds: stale.map((u) => u.listingId) });
  }
  // A draft that is actually live: exact title, exactly one each side.
  const open = unlinked.filter((u) => !byListing.has(u.listingId));
  const draftsByTitle = new Map<string, DraftLite[]>();
  for (const d of drafts) {
    const k = norm(d.title);
    if (!k) continue;
    draftsByTitle.set(k, [...(draftsByTitle.get(k) ?? []), d]);
  }
  const openByTitle = new Map<string, number>();
  for (const u of open) openByTitle.set(norm(u.title), (openByTitle.get(norm(u.title)) ?? 0) + 1);
  const stuck: Repair[] = [];
  for (const u of open) {
    const k = norm(u.title);
    const same = draftsByTitle.get(k) ?? [];
    if (!k || openByTitle.get(k) !== 1 || same.length !== 1 || same[0].ebay_listing_id) continue;
    const saved = same[0].updated_at ? Date.parse(same[0].updated_at) : NaN;
    const seen = u.seenAt ? Date.parse(u.seenAt) : NaN;
    const auto = Number.isFinite(saved) && Number.isFinite(seen) && saved <= seen && seen - saved <= DAY;
    stuck.push({ kind: "link", draftId: same[0].id, listingId: u.listingId, title: u.title, seenAt: u.seenAt ?? null, auto });
  }
  if (stuck.length) {
    issues.push({ code: "listed_still_draft", level: "error", count: stuck.length, text: `${plural(stuck.length, "item")} ${stuck.length === 1 ? "is" : "are"} live on eBay but still showed as a draft.`, sample: stuck.slice(0, 5).map((r) => (r as { title: string }).title), fixable: true });
    repairs.push(...stuck);
  }

  if (input.connected) {
    const last = input.sync?.lastRunAt ? Date.parse(input.sync.lastRunAt) : NaN;
    if (!Number.isFinite(last) || now - last > 26 * 3600_000) {
      issues.push({ code: "sync_stale", level: "warning", count: 1, text: Number.isFinite(last) ? `eBay hasn't synced for ${Math.floor((now - last) / DAY) || 1} day(s). Sales and ended listings may be out of date.` : "eBay hasn't synced yet.", fixable: false });
    }
    if (input.sync?.lastError) issues.push({ code: "sync_error", level: "warning", count: 1, text: `Last eBay sync failed: ${input.sync.lastError}`, fixable: false });
  }

  const st = input.importState;
  if (input.importEnabled && st) {
    const blocked = st.failures.filter((f) => f.attempts >= 3);
    if (blocked.length) issues.push({ code: "import_failures", level: "warning", count: blocked.length, text: `${plural(blocked.length, "eBay listing")} couldn't be imported (tap Retry in Settings → eBay).`, sample: blocked.slice(0, 5).map((f) => f.listingId), fixable: false });
    if (st.paused) issues.push({ code: "import_paused", level: "warning", count: 1, text: `Import paused: ${st.paused}. It carries on by itself tomorrow.`, fixable: false });
    if (st.lastError) issues.push({ code: "import_error", level: "warning", count: 1, text: `Last import problem: ${st.lastError}`, fixable: false });
  }
  if (input.leaseUntil && Date.parse(input.leaseUntil) - now > 3600_000) {
    issues.push({ code: "import_lease_stuck", level: "warning", count: 1, text: "The import was locked by a run that never finished.", fixable: true });
    repairs.push({ kind: "clear_lease" });
  }
  if (input.trashOverdue > 0) issues.push({ code: "trash_overdue", level: "warning", count: input.trashOverdue, text: `${plural(input.trashOverdue, "item")} in the Recycle bin ${input.trashOverdue === 1 ? "is" : "are"} past ${input.trashOverdue === 1 ? "its" : "their"} delete date (the nightly clean-up may not be running).`, fixable: false });

  return { issues, repairs };
}

export function describeRepair(r: Repair): string {
  switch (r.kind) {
    case "settings_row": return "Created the missing settings record.";
    case "drop_unlinked": return `Cleared ${plural(r.listingIds.length, "stale \"not in Listflow\" entry", "stale \"not in Listflow\" entries")}.`;
    case "link": return `Linked "${r.title}" to its live eBay listing ${r.listingId} (it was showing as a draft).`;
    case "clear_lease": return "Unlocked the eBay import.";
  }
}

export interface SelfCheckResult {
  checkedAt: string;
  issues: Issue[];
  repaired: string[];
  failed: string[];
}

type Db = SupabaseClient;

/** Load everything the checks need (Listflow's DB only). */
export async function loadCheckInput(db: Db, userId: string, now = Date.now()): Promise<CheckInput> {
  const { data: drafts } = await selectAllRows<DraftLite>(() => db.from("drafts").select("id, title, custom_sku, ebay_listing_id, ebay_listed_at, updated_at").eq("user_id", userId));
  const settings = await db.from("app_settings").select("ebay_sync_state, ebay_import_state, auto_import_enabled, ebay_import_lease_until").eq("user_id", userId).maybeSingle();
  const basic = settings.error ? await db.from("app_settings").select("user_id").eq("user_id", userId).maybeSingle() : null;
  const s = (settings.data ?? null) as { ebay_sync_state?: unknown; ebay_import_state?: unknown; auto_import_enabled?: boolean | null; ebay_import_lease_until?: string | null } | null;
  const conn = await db.from("ebay_connections").select("user_id").eq("user_id", userId).maybeSingle();
  let trashOverdue = 0;
  try {
    const t = await db.from("draft_trash").select("id", { count: "exact", head: true }).eq("user_id", userId).lt("purge_after", new Date(now - DAY).toISOString());
    trashOverdue = t.error ? 0 : (t.count ?? 0);
  } catch {
    trashOverdue = 0;
  }
  return {
    drafts: drafts ?? [],
    sync: s ? parseState(s.ebay_sync_state) : null,
    importState: s ? parseImportState(s.ebay_import_state) : null,
    importEnabled: s?.auto_import_enabled !== false,
    connected: !!conn.data,
    hasSettingsRow: !!(s ?? basic?.data),
    leaseUntil: s?.ebay_import_lease_until ?? null,
    trashOverdue,
    now,
  };
}

async function applyRepair(db: Db, userId: string, r: Repair, input: CheckInput): Promise<boolean> {
  switch (r.kind) {
    case "settings_row":
      return ensureSettingsRow(db, userId);
    case "drop_unlinked": {
      if (!input.sync) return false;
      const drop = new Set(r.listingIds);
      const next = { ...input.sync, unlinked: input.sync.unlinked.filter((u) => !drop.has(u.listingId)) };
      input.sync = next;
      const { error } = await db.from("app_settings").update({ ebay_sync_state: next }).eq("user_id", userId);
      return !error;
    }
    case "link": {
      // Only while it's still an unlinked draft (re-checked by the write itself).
      const cur = await db.from("drafts").select("id, ebay_listing_id").eq("id", r.draftId).eq("user_id", userId).maybeSingle();
      if (!cur.data || (cur.data as { ebay_listing_id: string | null }).ebay_listing_id) return false;
      const link = await saveListingLink(db, userId, r.draftId, r.listingId, {}, { attempts: 1 });
      // Closest known start time: when the sync first saw it live (not "now").
      if (link.ok && r.seenAt) await db.from("drafts").update({ ebay_listed_at: r.seenAt }).eq("id", r.draftId).eq("user_id", userId);
      if (link.ok && input.sync) {
        const next = { ...input.sync, unlinked: input.sync.unlinked.filter((u) => u.listingId !== r.listingId) };
        input.sync = next;
        await db.from("app_settings").update({ ebay_sync_state: next }).eq("user_id", userId);
      }
      return link.ok;
    }
    case "clear_lease": {
      const { error } = await db.from("app_settings").update({ ebay_import_lease_until: null }).eq("user_id", userId);
      return !error;
    }
  }
}

/**
 * Run the checks for one seller; with `repair`, apply the safe repairs.
 * Never touches eBay. Records the result (app_settings.self_check_state,
 * migration 050) and logs repairs + new errors to app_events.
 */
export async function runSelfCheck(db: Db, userId: string, opts: { repair?: boolean; only?: IssueCode[]; now?: number; source?: EventSource; /** false = just look (App health screen): nothing saved or logged. */ record?: boolean } = {}): Promise<SelfCheckResult> {
  const now = opts.now ?? Date.now();
  const source = opts.source ?? "self-check";
  const input = await loadCheckInput(db, userId, now);
  const first = findIssues(input);
  const repaired: string[] = [];
  const failed: string[] = [];
  if (opts.repair) {
    const allowed = opts.only ? new Set<Repair["kind"]>(opts.only.flatMap((c) => REPAIR_FOR[c] ?? [])) : null;
    for (const r of first.repairs) {
      if (allowed && !allowed.has(r.kind)) continue;
      // The daily run links a draft by title only under the auto-import rule
      // (two identical shirts must not be merged); a tap on Fix may link it.
      if (!allowed && r.kind === "link" && !r.auto) continue;
      const ok = await applyRepair(db, userId, r, input).catch(() => false);
      (ok ? repaired : failed).push(describeRepair(r));
    }
  }
  // Re-check after repairing (reload only if something changed).
  const after = repaired.length ? findIssues(await loadCheckInput(db, userId, now)) : first;
  const result: SelfCheckResult = { checkedAt: new Date(now).toISOString(), issues: after.issues, repaired, failed };
  if (opts.record === false && !opts.repair) return result;
  try {
    await db.from("app_settings").update({ self_check_state: { checkedAt: result.checkedAt, issues: result.issues.map(({ code, level, count, text }) => ({ code, level, count, text })), repaired, failed } }).eq("user_id", userId);
  } catch {
    // migration 050 not applied: the result is still returned
  }
  for (const msg of repaired) await logAppEvent(db, userId, { source, level: "info", code: "self_check.repaired", message: msg });
  for (const msg of failed) await logAppEvent(db, userId, { source, level: "warning", code: "self_check.repair_failed", message: `Couldn't repair: ${msg}` });
  for (const i of after.issues.filter((x) => x.level === "error")) await logAppEvent(db, userId, { source, level: "error", code: `self_check.${i.code}`, message: i.text, detail: i.sample ? { sample: i.sample } : null });
  return result;
}

const REPAIR_FOR: Partial<Record<IssueCode, Repair["kind"][]>> = {
  no_settings_row: ["settings_row"],
  stale_unlinked: ["drop_unlinked"],
  listed_still_draft: ["link"],
  import_lease_stuck: ["clear_lease"],
};
