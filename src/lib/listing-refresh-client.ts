// Browser side of "Refresh listing": fetch the plan, the optional photo
// cleanup (same Auto photo fix + best cover as Batch upload; originals kept),
// and the bulk runner (one item at a time, spaced out, waits when eBay says
// slow down, never sends the same item twice in a run).
import { pickCover, withCoverFirst } from "@/lib/photo-enhance";
import { pickChanges, summarizeChanges, type ChangeKey, type PlanChange, type RefreshChanges, type RefreshPlan } from "@/lib/listing-refresh";

export async function fetchRefreshPlan(draftId: string): Promise<{ plan?: RefreshPlan; error?: string; connect?: boolean }> {
  const res = await fetch("/api/listings/refresh/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draftId }) });
  const j = (await res.json().catch(() => ({}))) as { plan?: RefreshPlan; error?: string; connect?: boolean };
  if (!res.ok && !j.error) j.error = `Couldn't prepare the refresh (HTTP ${res.status}).`;
  return j;
}

export interface PhotoProposal {
  /** Before → after, in the new order (after = data URL when cleaned up). */
  items: Array<{ original: string; after: string; changed: boolean }>;
  coverMoved: boolean;
  changedCount: number;
}

/**
 * Runs the photo cleanup on the item's current photos (in the browser). Any
 * photo that can't be read (eBay-hosted, offline) stays as it is. null =
 * nothing would change.
 */
export async function proposePhotos(urls: string[], enhance: (src: string) => Promise<{ dataUrl: string; changed: boolean; score: number }>): Promise<PhotoProposal | null> {
  if (!urls.length) return null;
  const out = await Promise.all(urls.map(async (u) => {
    try {
      const e = await enhance(u);
      return { original: u, after: e.changed ? e.dataUrl : u, changed: e.changed, score: e.score };
    } catch {
      return { original: u, after: u, changed: false, score: 0 };
    }
  }));
  const front = pickCover(out.map((o) => o.score));
  const ordered = withCoverFirst(out, front);
  const changedCount = out.filter((o) => o.changed).length;
  if (!changedCount && front === 0) return null;
  return { items: ordered.map(({ original, after, changed }) => ({ original, after, changed })), coverMoved: front !== 0, changedCount };
}

export function photoChange(p: PhotoProposal): PlanChange {
  const bits = [p.changedCount ? `${p.changedCount} cleaned up (straightened/trimmed/brightened)` : "", p.coverMoved ? "better cover photo first" : ""].filter(Boolean);
  return {
    key: "photos", label: "Photos", short: "photos", before: `${p.items.length} photos`, after: bits.join(", "),
    defaultOn: true, note: "Re-sends the photos to eBay (heavier). Your originals are kept — “Use original” in the editor undoes one.",
  };
}

/** Uploads the cleaned photos; returns the new list + {new: original} for "Use original". */
export async function uploadPhotoProposal(p: PhotoProposal, upload: (dataUrl: string) => Promise<string>): Promise<{ urls: string[]; originals: Record<string, string> }> {
  const urls: string[] = [];
  const originals: Record<string, string> = {};
  for (const it of p.items) {
    if (!it.changed) { urls.push(it.original); continue; }
    const u = await upload(it.after);
    urls.push(u);
    originals[u] = it.original;
  }
  return { urls, originals };
}

export interface ApplyAnswer {
  success?: boolean;
  unchanged?: boolean;
  applied?: ChangeKey[];
  skipped?: string[];
  warning?: string;
  hash?: string;
  error?: string;
  conflict?: boolean;
  busy?: boolean;
  rateLimited?: boolean;
  retryAfterMs?: number;
  connect?: boolean;
}

export async function applyRefreshChanges(draftId: string, changes: RefreshChanges, baseHash: string | null, force = false): Promise<ApplyAnswer> {
  const res = await fetch("/api/listings/refresh/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draftId, changes, baseHash, ...(force ? { force: true } : {}) }),
  });
  const j = (await res.json().catch(() => ({}))) as ApplyAnswer;
  if (res.status === 429 && !j.rateLimited) { j.rateLimited = true; j.retryAfterMs = 60_000; }
  if (!res.ok && !j.error) j.error = `Update failed (HTTP ${res.status}).`;
  return j;
}

// ------------------------------------------------------------------ bulk --

export type BulkStatus = "planning" | "ready" | "nothing" | "plan-error" | "queued" | "updating" | "done" | "unchanged" | "conflict" | "error";

export interface BulkItem {
  id: string;
  title: string;
  sku: string | null;
  imported: boolean;
  selected: boolean;
  status: BulkStatus;
  plan?: RefreshPlan;
  ticks: ChangeKey[];
  /** Edited title (else the plan's). */
  title2?: string;
  message?: string;
  /** Photo cleanup proposal (browser-made), when there is one. */
  photos?: PhotoProposal | null;
}

export function bulkSummary(it: BulkItem): string {
  if (!it.plan) return it.message ?? "";
  return summarizeChanges(it.plan.changes, new Set(it.ticks));
}

/** The changes to send for one bulk item (ticked only; edited title wins). */
export function bulkChanges(it: BulkItem): RefreshChanges {
  if (!it.plan) return {};
  const c = pickChanges(it.plan.proposal, it.ticks.filter((k) => k !== "photos"));
  if (it.title2 !== undefined && c.title !== undefined) c.title = it.title2;
  return c;
}

export interface RunDeps {
  apply: (it: BulkItem) => Promise<ApplyAnswer>;
  onUpdate: (id: string, patch: Partial<BulkItem>) => void;
  sleep: (ms: number) => Promise<void>;
  cancelled: () => boolean;
  /** Pause between items (eBay rate-limit safety). */
  gapMs?: number;
}

/**
 * One item at a time. An item already done in this run (`sent`) is never
 * sent again; "eBay says slow down" waits and retries that item once, then
 * stops the run (the rest stay queued for Retry). Conflicts are reported,
 * never forced.
 */
export async function runBulkRefresh(items: BulkItem[], sent: Set<string>, deps: RunDeps): Promise<void> {
  const gap = deps.gapMs ?? 1500;
  let first = true;
  for (const it of items) {
    if (deps.cancelled()) return;
    if (sent.has(it.id) || !it.plan) continue;
    if (!first) await deps.sleep(gap);
    first = false;
    deps.onUpdate(it.id, { status: "updating", message: undefined });
    let r = await deps.apply(it).catch((e: Error) => ({ error: e.message } as ApplyAnswer));
    if (r.rateLimited) {
      deps.onUpdate(it.id, { status: "updating", message: "eBay asked to slow down — waiting a minute…" });
      await deps.sleep(r.retryAfterMs ?? 60_000);
      if (deps.cancelled()) { deps.onUpdate(it.id, { status: "queued", message: undefined }); return; }
      r = await deps.apply(it).catch((e: Error) => ({ error: e.message } as ApplyAnswer));
      if (r.rateLimited) { deps.onUpdate(it.id, { status: "error", message: "eBay is still limiting updates. Try again later." }); return; }
    }
    if (r.success) {
      sent.add(it.id);
      deps.onUpdate(it.id, { status: r.unchanged ? "unchanged" : "done", message: [r.unchanged ? "Already up to date on eBay." : "", ...(r.skipped ?? []), r.warning ?? ""].filter(Boolean).join(" ") || undefined });
    } else if (r.conflict) {
      deps.onUpdate(it.id, { status: "conflict", message: "Changed on eBay since the preview — refresh its preview." });
    } else if (r.busy) {
      deps.onUpdate(it.id, { status: "error", message: "Already updating in another tab." });
    } else {
      deps.onUpdate(it.id, { status: "error", message: r.error ?? "Update failed." });
    }
  }
}
