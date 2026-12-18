// "Items ready to review" (speed review, Dec 18, 2026). When the server
// finishes the last photo read of a batch the seller left (Finish without
// me, the iPhone shortcut, or the app sent to the background), one alert
// says how many items wait for review. Nothing is listed by this: the
// seller still reviews every item (Sel's rule).
import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notify-server";

type Finished = { kind: string; outcome: string; userId?: string; batchId?: string };

/** Pure: the batches where a photo read finished in this worker run. */
export function batchesWithFinishedReads(results: Finished[]): Array<{ userId: string; batchId: string }> {
  const seen = new Map<string, { userId: string; batchId: string }>();
  for (const r of results) {
    if (r.kind !== "analyze" || r.outcome !== "done" || !r.userId || !r.batchId) continue;
    seen.set(`${r.userId}:${r.batchId}`, { userId: r.userId, batchId: r.batchId });
  }
  return [...seen.values()];
}

/** Pure: the alert text. */
export function reviewReadyMessage(items: number, batchId: string) {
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
      if (!ids.length) continue;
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
