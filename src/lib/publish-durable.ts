"use client";
// No work lost (Dec 2026): "List" taps outside the batch screen (a draft's
// swipe action, "List all ready", "List & next") used to go to the in-app
// queue only -- close the app and the rest never listed. They now go to the
// server queue (keeps going with the app closed; the tray follows it), and
// fall back to the in-app queue when the server queue isn't available.
import { publishReady } from "@/lib/jobs/client";
import { getPublishQueue } from "@/lib/publish-queue";

export interface DurableItem {
  draftId: string;
  title: string;
  thumbnail: string | null;
}

/** One server batch per burst of taps (a new one after 10 quiet minutes). */
const BATCH_IDLE_MS = 10 * 60_000;
let current: { id: string; at: number } | null = null;
let serverOff = false;
/**
 * Drafts handed to the server from this page session, and when. A repeat
 * tap within 5 seconds is ignored (double tap); after that it is sent again,
 * e.g. after a failed listing was fixed. Re-sending is safe: the server
 * skips a draft that is already listed.
 */
const sent = new Map<string, { batch: string; at: number }>();
const REPEAT_TAP_MS = 5_000;
/** Shown on a tray row that lists from this phone because the server didn't answer. */
export const PHONE_ONLY_NOTE = "Listing from this phone: keep Listflow open";
/** How long "List all ready" treats a sent draft as still on its way. */
const IN_FLIGHT_MS = 5 * 60_000;

export function sentToServer(draftId: string, now = Date.now()): boolean {
  const s = sent.get(draftId);
  return !!s && now - s.at < IN_FLIGHT_MS;
}

/** Forget a draft (its server publish failed), so List sends it again. */
export function forgetSent(draftId: string) {
  sent.delete(draftId);
}

export async function publishInBackground(item: DurableItem, deps: { publish?: typeof publishReady; now?: () => number } = {}): Promise<"server" | "app"> {
  const publish = deps.publish ?? publishReady;
  const now = (deps.now ?? Date.now)();
  const before = sent.get(item.draftId);
  if (before && now - before.at < REPEAT_TAP_MS) return "server";
  if (!serverOff) {
    // The server keeps one job per draft per batch, so a draft sent again
    // goes into a fresh batch.
    if (!current || now - current.at > BATCH_IDLE_MS || before?.batch === current.id) current = { id: crypto.randomUUID(), at: now };
    current.at = now;
    // One retry on a failed call (same batch: the server keeps one job per
    // draft per batch, so a lost answer can't make two). Only a definite
    // "queue switched off" answer moves the rest of the session to the
    // phone; a passing error falls back for this item only, and says so.
    let r: { available?: boolean } | undefined;
    let failed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        r = (await publish(current.id, [item.draftId])) as { available?: boolean } | undefined;
        failed = false;
        break;
      } catch {
        failed = true;
      }
    }
    if (!failed && r?.available !== false) {
      sent.set(item.draftId, { batch: current.id, at: now });
      if (typeof window !== "undefined") window.dispatchEvent(new Event("listflow:jobs-started"));
      return "server";
    }
    if (!failed) serverOff = true; // the server said its queue is off
    else {
      getPublishQueue().enqueue({ ...item, note: PHONE_ONLY_NOTE });
      return "app";
    }
  }
  getPublishQueue().enqueue(item);
  return "app";
}

/** Tests only. */
export function _resetDurable() {
  current = null;
  serverOff = false;
  sent.clear();
}
