"use client";
// Bulk price changes that run on the server (Dec 2026). The phone hands the
// whole run to /api/jobs/price in one request; the server queue changes the
// prices even with the phone locked or the app closed. While the app is
// open, this mirrors the server's progress into the tray (same rows, same
// Retry button) and tells the Listings screen about new prices. The run id
// is kept on the device, so reopening the app picks the progress back up.
import { getPublishQueue, type PublishStatus } from "@/lib/publish-queue";
import { fetchBatches, kickJobs, retryJob, type JobRow } from "@/lib/jobs/client";

export interface PriceRunItem {
  listingId: string;
  to: number;
  from: number | null;
  draftId: string | null;
  minPrice: number | null;
  title: string;
  thumbnail: string | null;
}

export interface StartResult {
  /** false = the server queue isn't available: run it in the app instead. */
  available: boolean;
  batchId?: string | null;
  queued?: number;
  skipped?: number;
  skippedIds?: string[];
  error?: string;
}

const KEY = "listflow:price-runs";
const POLL_MS = 4000;
/** Stop following a run this long after it started (it's long finished). */
const FORGET_MS = 3 * 24 * 3600_000;
export const PRICE_CHANGED_EVENT = "listflow:price-changed";

type Saved = { batchId: string; startedAt: number };

function loadRuns(): Saved[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Saved[];
    return Array.isArray(raw) ? raw.filter((r) => r && typeof r.batchId === "string" && Date.now() - r.startedAt < FORGET_MS) : [];
  } catch {
    return [];
  }
}
function saveRuns(runs: Saved[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs.slice(-5)));
  } catch {
    // storage full / private mode: progress just won't resume after a reload
  }
}

const money = (n: number | null | undefined) => (n == null ? "" : `$${n.toFixed(2)}`);

/** Pure: a server job as a tray row. */
export function trayRowFromJob(j: Pick<JobRow, "status" | "error" | "result" | "item_key">, local?: Partial<PriceRunItem>): { status: PublishStatus; note: string; title: string; thumbnail: string | null; error?: string } {
  const r = j.result ?? {};
  const from = r.from ?? local?.from ?? null;
  const to = r.to ?? local?.to ?? null;
  const status: PublishStatus = j.status === "done" ? "listed" : j.status === "dead" || j.status === "canceled" ? "failed" : j.status === "running" ? "listing" : "queued";
  return {
    status,
    note: from != null && to != null ? `${money(from)} → ${money(to)}` : money(to),
    title: r.title || local?.title || j.item_key,
    thumbnail: (r.thumbnail ?? local?.thumbnail ?? null) as string | null,
    ...(status === "failed" ? { error: j.status === "canceled" ? "Canceled" : j.error || "eBay didn't accept the price." } : {}),
  };
}

const watching = new Map<string, number>();
const reported = new Set<string>();
const localMeta = new Map<string, PriceRunItem>();

async function pollRun(batchId: string) {
  window.clearTimeout(watching.get(batchId));
  const data = await fetchBatches(batchId).catch(() => null);
  const jobs = (data?.jobs ?? []).filter((j) => j.kind === "price");
  if (data?.available && jobs.length) {
    const queue = getPublishQueue();
    queue.setExternal(
      jobs.map((j) => {
        const row = trayRowFromJob(j, localMeta.get(j.item_key));
        return {
          id: `price:${j.item_key}`,
          kind: "price" as const,
          ...row,
          retry: () => {
            void retryJob(j.id).then(() => {
              window.dispatchEvent(new Event("listflow:jobs-started"));
              void pollRun(batchId);
            }).catch(() => void pollRun(batchId));
          },
        };
      }),
    );
    for (const j of jobs) {
      const key = `${batchId}:${j.item_key}`;
      const to = j.result?.to ?? localMeta.get(j.item_key)?.to;
      if (j.status === "done" && to != null && !reported.has(key)) {
        reported.add(key);
        window.dispatchEvent(new CustomEvent(PRICE_CHANGED_EVENT, { detail: { listingId: j.item_key, price: to } }));
      }
    }
    if (jobs.some((j) => j.status === "queued" || j.status === "running")) {
      void kickJobs(); // keeps a dropped worker chain moving while the app is open
      watching.set(batchId, window.setTimeout(() => void pollRun(batchId), POLL_MS));
      return;
    }
    // Finished: shown once in the tray; stop following it on later opens.
    saveRuns(loadRuns().filter((r) => r.batchId !== batchId));
  }
  watching.delete(batchId);
}

/** Hand a bulk price change to the server. */
export async function startServerPriceRun(items: PriceRunItem[], keepAboveOfferFloor: boolean, opts: { undo?: boolean } = {}): Promise<StartResult> {
  let res: Response;
  try {
    res = await fetch("/api/jobs/price", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, keepAboveOfferFloor, ...(opts.undo ? { undo: true } : {}) }) });
  } catch {
    return { available: false };
  }
  const data = (await res.json().catch(() => ({}))) as StartResult & { error?: string };
  if (!res.ok) return { available: true, error: data.error || `Couldn't start the price change (HTTP ${res.status}).` };
  if (data.available !== true) return { available: false };
  for (const it of items) localMeta.set(it.listingId, it);
  if (data.batchId) {
    saveRuns([...loadRuns(), { batchId: data.batchId, startedAt: Date.now() }]);
    // Show every row at once ("queued"), then follow the server.
    getPublishQueue().setExternal(
      items.filter((it) => !data.skippedIds?.includes(it.listingId)).map((it) => ({
        id: `price:${it.listingId}`, kind: "price" as const, title: it.title, thumbnail: it.thumbnail, note: `${money(it.from)} → ${money(it.to)}`, status: "queued" as const, retry: () => {},
      })),
    );
    window.dispatchEvent(new Event("listflow:jobs-started"));
    void pollRun(data.batchId);
  }
  return { ...data, available: true };
}

/** On app open / back to the app: pick up any run still going. */
export function resumePriceRuns() {
  for (const r of loadRuns()) if (!watching.has(r.batchId)) void pollRun(r.batchId);
}
