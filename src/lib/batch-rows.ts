// The Batches list, built from what each batch's drafts are NOW (Dec 16, Sel:
// "make sure it's accurate"; advisor rules). Pure, tested.
//
// - One row = one photo batch = the drafts it made. Numbers never come from
//   job counts: a listing that failed and was listed later counts as listed;
//   a deleted draft no longer counts.
// - Listing runs (a burst of List taps = publish jobs only) are not rows:
//   their drafts belong to the batch that made them. Runs whose batch isn't
//   known any more (closed before Dec 16) are joined into one "recovered" row
//   per set of overlapping drafts.
// - Sections: needs work, not started (photos only, no items made), completed.
//   Newest first by when the batch was made; opening a batch never reorders.
import { inSkuOrder } from "@/lib/sku-order";

export interface RowJob {
  batch_id: string;
  kind: string;
  status: string;
  created_at: string;
  draft_id: string | null;
  /** input.draftId (publish jobs). */
  input_draft?: string | null;
}

export interface RowDraft {
  id: string;
  sku: string | null;
  listed: boolean;
  scheduled: boolean;
  lot: boolean;
  /** Held: photos may be mixed / being read again. */
  held: boolean;
  thumbnail?: string | null;
}

export interface RowSession {
  id: string;
  createdAt: string;
  /** Closed on the phone (finished or set aside). */
  closed: boolean;
  draftIds: string[];
  serverBatchId: string | null;
  photoCount: number;
  itemCount: number;
  /** Items handed to the server (they show on that batch's row). */
  handedOff: number;
  /** The phone batch's own words when nothing was made yet ("2 items to check"). */
  line: string;
  cover: string | null;
}

export type RowSection = "needs" | "notStarted" | "done";

export interface BatchRow {
  key: string;
  kind: "server" | "session" | "recovered";
  section: RowSection;
  createdAt: string;
  /** "SKU 1778-1787" (or null when no item has a SKU). */
  skuRange: string | null;
  items: number;
  listed: number;
  scheduled: number;
  listing: number;
  toList: number;
  /** SKUs still to list, named when 3 or fewer. */
  toListSkus: string[];
  held: number;
  /** Photo sets that stopped before becoming an item (server). */
  stopped: number;
  /** Items still on the photo screen, not made into drafts yet. */
  unmade: number;
  running: boolean;
  line: string;
  href: string;
  cover: string | null;
  /** Can be taken off the list (phone batches only). */
  sessionId?: string;
  /** Server batch ids whose drafts make this row (item list). */
  batchIds: string[];
  /** Drafts of this batch not on eBay yet (not listed, scheduled or listing now). */
  openDraftIds: string[];
  /** Taken off the list by the seller (shown only under "Removed"). */
  hidden: boolean;
  /** Other keys this row was known by (a phone batch merged into it). */
  aliases?: string[];
}

/** Every key a removal is saved under, so the row stays off the list even if
 *  it's rebuilt a little differently later (a phone batch merging into its
 *  server batch, a recovered row gaining a run). */
export function hideKeysFor(r: Pick<BatchRow, "key" | "batchIds" | "sessionId" | "aliases">): string[] {
  return [...new Set([r.key, ...r.batchIds.map((b) => `b:${b}`), ...(r.sessionId ? [`s:${r.sessionId}`] : []), ...(r.aliases ?? [])])];
}

/** Taken off by the seller. Never hides a batch that is working right now. */
function isHidden(r: Pick<BatchRow, "key" | "batchIds" | "sessionId" | "aliases" | "running" | "listing">, hidden: Set<string>): boolean {
  if (hidden.size === 0 || r.running || r.listing > 0) return false;
  return hideKeysFor(r).some((k) => hidden.has(k));
}

const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** "SKU 1778-1787", "SKU 1751-1760, 1799", "+1 no SKU". */
export function skuRangeText(skus: Array<string | null | undefined>): string | null {
  const have = [...new Set(skus.map((s) => (s ?? "").trim()).filter(Boolean))].sort(coll.compare);
  const none = skus.filter((s) => !(s ?? "").trim()).length;
  if (have.length === 0) return null;
  const parts: string[] = [];
  let start = have[0];
  let prev = have[0];
  const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
  for (let i = 1; i <= have.length; i++) {
    const cur = have[i];
    if (cur !== undefined && num(cur) === num(prev) + 1) { prev = cur; continue; }
    parts.push(start === prev ? start : `${start}-${prev}`);
    if (cur !== undefined) { start = cur; prev = cur; }
  }
  const shown = parts.length > 3 ? [...parts.slice(0, 3), "…"] : parts;
  return `SKU ${shown.join(", ")}${none ? ` +${none} no SKU` : ""}`;
}

type DState = "gone" | "listed" | "scheduled" | "listing" | "held" | "open";

function draftState(id: string, drafts: Map<string, RowDraft>, listingNow: Set<string>): DState {
  const d = drafts.get(id);
  if (!d || d.lot) return "gone";
  if (d.listed) return "listed";
  if (d.scheduled) return "scheduled";
  if (listingNow.has(id)) return "listing";
  if (d.held) return "held";
  return "open";
}

interface Acc {
  key: string;
  kind: BatchRow["kind"];
  createdAt: string;
  drafts: Set<string>;
  stopped: number;
  unmade: number;
  running: boolean;
  href: string;
  cover: string | null;
  sessionId?: string;
  batchIds: string[];
  aliases: string[];
}

export function buildBatchRows(jobs: RowJob[], drafts: Map<string, RowDraft>, sessions: RowSession[], hidden: Set<string> = new Set()): BatchRow[] {
  const byBatch = new Map<string, RowJob[]>();
  for (const j of jobs) {
    let list = byBatch.get(j.batch_id);
    if (!list) byBatch.set(j.batch_id, (list = []));
    list.push(j);
  }
  const isActive = (j: RowJob) => j.status === "queued" || j.status === "running";
  const listingNow = new Set(jobs.filter((j) => j.kind === "publish" && isActive(j)).map((j) => j.input_draft ?? j.draft_id).filter((x): x is string => !!x));

  const accs: Acc[] = [];
  const owner = new Map<string, Acc>();
  const own = (a: Acc, id: string | null | undefined) => {
    if (!id || owner.has(id)) return;
    owner.set(id, a);
    a.drafts.add(id);
  };

  // 1) Server batches that made items (grouping / analysis).
  const runs: Array<{ id: string; createdAt: string; drafts: string[]; running: boolean }> = [];
  const serverAcc = new Map<string, Acc>();
  const ordered = [...byBatch.entries()].map(([id, js]) => ({ id, js, createdAt: js.reduce((m, j) => (j.created_at < m ? j.created_at : m), js[0].created_at) }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // oldest first: a draft belongs to the batch that made it first
  for (const { id, js, createdAt } of ordered) {
    const makes = js.some((j) => j.kind === "group" || j.kind === "analyze");
    const priceOnly = js.every((j) => j.kind === "price");
    if (priceOnly) continue; // bulk price changes aren't photo batches
    if (!makes) {
      runs.push({ id, createdAt, drafts: js.filter((j) => j.kind === "publish").map((j) => j.input_draft ?? j.draft_id).filter((x): x is string => !!x), running: js.some(isActive) });
      continue;
    }
    const a: Acc = { key: `b:${id}`, kind: "server", createdAt, drafts: new Set(), stopped: 0, unmade: 0, running: js.some((j) => j.kind !== "publish" && isActive(j)), href: `/batches?batch=${id}`, cover: null, batchIds: [id], aliases: [] };
    for (const j of js) if (j.kind === "analyze") own(a, j.draft_id);
    // Stopped before becoming an item: a dead grouping, or a dead analysis with no draft.
    a.stopped = js.filter((j) => j.status === "dead" && (j.kind === "group" || (j.kind === "analyze" && !j.draft_id))).length;
    accs.push(a);
    serverAcc.set(id, a);
  }

  // 2) Phone batches.
  const notStarted: BatchRow[] = [];
  for (const s of [...sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const merged = s.serverBatchId ? serverAcc.get(s.serverBatchId) : undefined;
    if (merged) {
      for (const id of s.draftIds) own(merged, id);
      merged.cover ??= s.cover;
      merged.aliases.push(`s:${s.id}`);
      if (s.createdAt < merged.createdAt) merged.createdAt = s.createdAt;
      continue;
    }
    if (s.draftIds.length === 0) {
      // Nothing made yet. Open with photos = not started; else nothing to show.
      if (!s.closed && s.photoCount > 0 && s.handedOff === 0) {
        notStarted.push({
          key: `s:${s.id}`, kind: "session", section: "notStarted", createdAt: s.createdAt, skuRange: null,
          items: s.itemCount, listed: 0, scheduled: 0, listing: 0, toList: 0, toListSkus: [], held: 0, stopped: 0, unmade: s.itemCount, running: false,
          line: s.line, href: `/batch-upload?session=${s.id}`, cover: s.cover, sessionId: s.id, batchIds: [], openDraftIds: [], hidden: false,
        });
      }
      continue;
    }
    const a: Acc = { key: `s:${s.id}`, kind: "session", createdAt: s.createdAt, drafts: new Set(), stopped: 0, unmade: 0, running: false, href: s.closed ? `/batches?session=${s.id}` : `/batch-upload?session=${s.id}`, cover: s.cover, sessionId: s.id, batchIds: [], aliases: [] };
    for (const id of s.draftIds) own(a, id);
    if (!s.closed) a.unmade = Math.max(0, s.itemCount - s.draftIds.length - s.handedOff);
    accs.push(a);
  }

  // 3) Listing runs: drafts already owned go with their batch; the rest are
  //    joined into recovered rows (runs that share a draft become one row).
  const orphanRuns = runs.map((r) => ({ ...r, left: r.drafts.filter((d) => !owner.has(d)) })).filter((r) => r.left.length > 0);
  for (const r of runs) if (r.running) for (const d of r.drafts) { const a = owner.get(d); if (a) a.running = true; }
  const parent = orphanRuns.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const seen = new Map<string, number>();
  orphanRuns.forEach((r, i) => r.left.forEach((d) => { const j = seen.get(d); if (j === undefined) seen.set(d, i); else parent[find(i)] = find(j); }));
  const groups = new Map<number, typeof orphanRuns>();
  orphanRuns.forEach((r, i) => { const k = find(i); groups.set(k, [...(groups.get(k) ?? []), r]); });
  for (const g of groups.values()) {
    const first = [...g].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    const a: Acc = { key: `r:${first.id}`, kind: "recovered", createdAt: first.createdAt, drafts: new Set(), stopped: 0, unmade: 0, running: g.some((r) => r.running), href: `/batches?run=${g.map((r) => r.id).join(",")}`, cover: null, batchIds: g.map((r) => r.id), aliases: [] };
    for (const r of g) for (const d of r.left) own(a, d);
    accs.push(a);
  }

  const rows: BatchRow[] = accs.map((a): BatchRow => {
    let listed = 0, scheduled = 0, listing = 0, held = 0;
    const open: string[] = [];
    const heldIds: string[] = [];
    const skus: Array<string | null> = [];
    // Picture: the lowest SKU's draft picture (eBay's copy once listed). The
    // phone batch's own cover can point at a photo already cleaned up.
    const pics: Array<{ sku: string | null; url: string }> = [];
    for (const id of a.drafts) {
      const st = draftState(id, drafts, listingNow);
      if (st === "gone") continue;
      const d = drafts.get(id)!;
      skus.push(d.sku);
      if (d.thumbnail) pics.push({ sku: d.sku, url: d.thumbnail });
      if (st === "listed") listed++;
      else if (st === "scheduled") scheduled++;
      else if (st === "listing") listing++;
      else if (st === "held") { held++; heldIds.push(id); }
      else open.push(id);
    }
    const toList = open.length;
    const openSkus = inSkuOrder(open.map((_, i) => i), (i) => drafts.get(open[i])?.sku).map((i) => drafts.get(open[i])?.sku ?? "").filter(Boolean);
    const cover = inSkuOrder(pics.map((_, i) => i), (i) => pics[i].sku).map((i) => pics[i].url)[0] ?? a.cover;
    const items = listed + scheduled + listing + held + toList + a.stopped + a.unmade;
    const needs = a.running || listing > 0 || toList > 0 || held > 0 || a.stopped > 0 || a.unmade > 0;
    return {
      key: a.key, kind: a.kind, section: needs ? "needs" : "done", createdAt: a.createdAt, skuRange: skuRangeText(skus),
      items, listed, scheduled, listing, toList, toListSkus: toList <= 3 ? openSkus : [], held, stopped: a.stopped, unmade: a.unmade, running: a.running,
      line: "", href: a.href, cover, sessionId: a.sessionId, batchIds: a.batchIds, openDraftIds: [...open, ...heldIds], hidden: false, aliases: a.aliases,
    };
  }).filter((r) => r.items > 0 || r.running);

  for (const r of rows) r.line = rowLine(r);
  for (const r of [...rows, ...notStarted]) r.hidden = isHidden(r, hidden);
  return [...rows, ...notStarted].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** "9 listed · 1 not listed yet (1771) · 1 scheduled · 1 needs a look". Only non-zero parts. */
export function rowLine(r: Pick<BatchRow, "listed" | "scheduled" | "listing" | "toList" | "toListSkus" | "held" | "stopped" | "unmade" | "running" | "items">): string {
  const parts: string[] = [];
  if (r.running && r.listing === 0) parts.push("Working on it…");
  if (r.listed) parts.push(`${r.listed} listed`);
  if (r.listing) parts.push(`${r.listing} listing now`);
  if (r.scheduled) parts.push(`${r.scheduled} scheduled`);
  if (r.toList) parts.push(`${r.toList} not listed yet${r.toListSkus.length ? ` (${r.toListSkus.join(", ")})` : ""}`);
  if (r.held) parts.push(`${r.held} need${r.held === 1 ? "s" : ""} a photo check`);
  if (r.unmade) parts.push(`${r.unmade} not made into drafts yet`);
  if (r.stopped) parts.push(`${r.stopped} photo set${r.stopped === 1 ? "" : "s"} didn't become an item`);
  return parts.join(" · ") || "Nothing left in it";
}
