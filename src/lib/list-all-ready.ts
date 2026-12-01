// "List all ready" (release/v3): one tap checks every ready draft with eBay
// (VerifyAddFixedPriceItem — nothing is listed) and hands the ones eBay
// accepts to the app's publish queue (publish-queue.ts: progress tray,
// per-item result, retry). No double posts: a draft is only checked once per
// run, already-queued/listing/listed drafts are skipped, the queue dedupes,
// and POST /api/ebay/list returns an existing listing instead of listing twice.

export type ReadyRowStatus = "waiting" | "checking" | "queued" | "rejected" | "skipped";

export interface ReadyDraft {
  id: string;
  title: string | null;
  thumbnail_url: string | null;
  ebay_listing_id?: string | null;
  ebay_scheduled_for?: string | null;
}

export interface ReadyRow {
  id: string;
  title: string;
  thumbnail: string | null;
  status: ReadyRowStatus;
  message?: string;
}

export interface CheckResult {
  success?: boolean;
  error?: string;
  connect?: boolean;
  reconnect?: boolean;
}

export interface RunDeps {
  check: (draftId: string) => Promise<CheckResult>;
  enqueue: (d: { draftId: string; title: string; thumbnail: string | null }) => void;
  /** Drafts already in the publish queue as queued/listing/listed (never re-queued). */
  inQueue: (draftId: string) => boolean;
  onUpdate: (rows: ReadyRow[]) => void;
  concurrency?: number;
  /** Stop asking eBay (e.g. the sheet was closed). */
  cancelled?: () => boolean;
}

export function initialRows(drafts: ReadyDraft[], inQueue: (id: string) => boolean): ReadyRow[] {
  const seen = new Set<string>();
  const rows: ReadyRow[] = [];
  for (const d of drafts) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const base = { id: d.id, title: d.title || "Untitled", thumbnail: d.thumbnail_url ?? null };
    if (d.ebay_listing_id) rows.push({ ...base, status: "skipped", message: "Already on eBay" });
    else if (d.ebay_scheduled_for) rows.push({ ...base, status: "skipped", message: "Already scheduled on eBay" });
    else if (inQueue(d.id)) rows.push({ ...base, status: "skipped", message: "Already being listed" });
    else rows.push({ ...base, status: "waiting" });
  }
  return rows;
}

/** Checks every waiting row with eBay; accepted ones go to the publish queue. Returns the final rows. */
export async function runListAllReady(rows: ReadyRow[], deps: RunDeps): Promise<ReadyRow[]> {
  let current = rows.map((r) => ({ ...r }));
  const set = (id: string, patch: Partial<ReadyRow>) => {
    current = current.map((r) => (r.id === id ? { ...r, ...patch } : r));
    deps.onUpdate(current);
  };
  const todo = current.filter((r) => r.status === "waiting").map((r) => r.id);
  let stopForConnection: string | null = null;
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const id = todo[next++];
      if (deps.cancelled?.() || stopForConnection) {
        set(id, { status: "waiting", message: stopForConnection ?? "Stopped" });
        continue;
      }
      if (deps.inQueue(id)) {
        set(id, { status: "skipped", message: "Already being listed" });
        continue;
      }
      set(id, { status: "checking", message: undefined });
      let r: CheckResult;
      try {
        r = await deps.check(id);
      } catch (e) {
        r = { error: (e as Error).message || "Network error" };
      }
      if (r.connect || r.reconnect) {
        stopForConnection = r.connect ? "Connect eBay first (Settings → eBay)." : "Reconnect eBay first (Settings → eBay).";
        set(id, { status: "rejected", message: stopForConnection });
        continue;
      }
      if (r.success) {
        const row = current.find((x) => x.id === id)!;
        deps.enqueue({ draftId: id, title: row.title, thumbnail: row.thumbnail });
        set(id, { status: "queued", message: "eBay accepted it — listing now" });
      } else {
        set(id, { status: "rejected", message: r.error || "eBay didn't accept this listing." });
      }
    }
  }
  const n = Math.max(1, Math.min(deps.concurrency ?? 2, 3));
  await Promise.all(Array.from({ length: n }, worker));
  return current;
}

export function summarizeRows(rows: ReadyRow[]) {
  const c = (s: ReadyRowStatus) => rows.filter((r) => r.status === s).length;
  return { total: rows.length, waiting: c("waiting"), checking: c("checking"), queued: c("queued"), rejected: c("rejected"), skipped: c("skipped") };
}
