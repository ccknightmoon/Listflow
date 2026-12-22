"use client";
// A batch finished by the server and fully listed must not come back as
// "Continue last batch" (Dec 22, 2026). Items handed to the server
// (`handedOff`) get their draft there, so the phone's copy never learns the
// draft id; when they were later listed from Drafts, the copy still counted
// them as unfinished. Sel's Dec 13 batch (6 items, all on eBay) kept
// reopening for a week, with pictures already cleaned up after listing.
import { checkRecovery, type DraftServerStatus } from "@/lib/batch-recovery";
import type { SessionSnapshot } from "@/lib/batch-session";
import { fetchBatches } from "@/lib/jobs/client";

type AnalyzeJob = { kind: string; item_key: string; status: string; draft_id: string | null };

/** Pure: the copy's draft ids plus the ones the server made for handed-off items. */
export function withServerDrafts(snap: Partial<SessionSnapshot>, jobs: AnalyzeJob[]): Record<number, string> {
  const out: Record<number, string> = { ...(snap.draftIds ?? {}) };
  const handed = new Set(snap.handedOff ?? []);
  for (const j of jobs) {
    if (j.kind !== "analyze" || j.status !== "done" || !j.draft_id || !/^\d{4}$/.test(j.item_key)) continue;
    const i = Number(j.item_key);
    if (handed.has(i) && !out[i]) out[i] = j.draft_id;
  }
  return out;
}

/**
 * True only when the server confirms every item of a handed-off batch is on
 * eBay (or its draft was deleted). Anything unknown, still running or
 * offline = false, and the batch is offered as before.
 */
export async function handoffAllListed(snap: SessionSnapshot | null | undefined): Promise<boolean> {
  if (!snap?.serverBatchId || !snap.handedOff?.length || !snap.results?.length) return false;
  try {
    const { jobs } = await fetchBatches(snap.serverBatchId);
    if (!jobs?.length) return false;
    const draftIds = withServerDrafts(snap, jobs);
    const ids = [...new Set(Object.values(draftIds).filter(Boolean))];
    if (!ids.length) return false;
    const res = await fetch(`/api/drafts/status?ids=${encodeURIComponent(ids.join(","))}`, { cache: "no-store" });
    if (!res.ok) return false;
    const { items } = (await res.json()) as { items?: DraftServerStatus[] };
    if (!items?.length) return false;
    return checkRecovery({ ...snap, draftIds }, items) === null;
  } catch {
    return false;
  }
}
