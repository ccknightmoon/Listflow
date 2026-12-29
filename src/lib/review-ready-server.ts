// "Items ready to review" (speed review, Dec 18, 2026). When the server
// finishes the last photo read of a batch the seller left (Finish without
// me, the iPhone shortcut, or the app sent to the background), one alert
// says how many items wait for review. Nothing is listed by this: the
// seller still reviews every item (Sel's rule).
import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notify-server";

type Finished = { kind: string; outcome: string; userId?: string; batchId?: string };

/** Pure: the batches where a photo read (or the sorting) finished or stopped for good in this worker run. */
export function batchesWithFinishedReads(results: Finished[]): Array<{ userId: string; batchId: string }> {
  const seen = new Map<string, { userId: string; batchId: string }>();
  for (const r of results) {
    const ended = (r.kind === "analyze" && r.outcome === "done") || ((r.kind === "analyze" || r.kind === "group") && r.outcome === "dead");
    if (!ended || !r.userId || !r.batchId) continue;
    seen.set(`${r.userId}:${r.batchId}`, { userId: r.userId, batchId: r.batchId });
  }
  return [...seen.values()];
}

/** Pure: the alert text. 0 items = the whole batch stopped (the seller was told they could leave, so say so). */
export function reviewReadyMessage(items: number, batchId: string) {
  if (items === 0) return { title: "Your batch needs a look", body: "It stopped before any item was ready. Your photos are saved. Open it and tap Retry.", url: `/batches?batch=${encodeURIComponent(batchId)}` };
  return {
    title: `${items} item${items === 1 ? "" : "s"} ready to review`,
    body: "Your batch finished. Nothing is listed until you review it.",
    url: `/batches?batch=${encodeURIComponent(batchId)}`,
  };
}

export async function maybeReviewReadyAlerts(db: SupabaseClient, results: Finished[]): Promise<number> {
  let sent = 0;
  for (const { userId, batchId } of batchesWithFinishedReads(results)) {
    try {
      const { count: open } = await db.from("listing_jobs").select("id", { count: "exact", head: true })
        .eq("user_id", userId).eq("batch_id", batchId).in("kind", ["group", "analyze"]).in("status", ["queued", "running"]);
      if ((open ?? 0) > 0) continue;
      const { data: done } = await db.from("listing_jobs").select("draft_id")
        .eq("user_id", userId).eq("batch_id", batchId).eq("kind", "analyze").eq("status", "done").not("draft_id", "is", null).limit(1000);
      const ids = [...new Set((done ?? []).map((d) => (d as { draft_id: string }).draft_id))];
      if (!ids.length) {
        const { count: dead } = await db.from("listing_jobs").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("batch_id", batchId).in("kind", ["group", "analyze"]).eq("status", "dead");
        if ((dead ?? 0) > 0) {
          const r = await notify(db, userId, "reviewReady", reviewReadyMessage(0, batchId), { dedup: `review-stopped:${batchId}` });
          if (r.route === "now" && r.sent) sent++;
        }
        continue;
      }
      // Only drafts still waiting (not listed, scheduled, deleted or in a lot).
      const { data: waiting } = await db.from("drafts").select("id")
        .eq("user_id", userId).in("id", ids.slice(0, 500)).is("ebay_listing_id", null).is("ebay_scheduled_for", null).is("lot_parent_id", null);
      const n = (waiting ?? []).length;
      if (!n) continue;
      const r = await notify(db, userId, "reviewReady", reviewReadyMessage(n, batchId), { dedup: `review:${batchId}` });
      if (r.route === "now" && r.sent) sent++;
    } catch {
      /* an alert is never worth failing the worker over */
    }
  }
  return sent;
}
