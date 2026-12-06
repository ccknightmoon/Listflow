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
/** Drafts handed to the server from this page session (never sent twice). */
const sent = new Set<string>();

export function sentToServer(draftId: string): boolean {
  return sent.has(draftId);
}

export async function publishInBackground(item: DurableItem, deps: { publish?: typeof publishReady; now?: () => number } = {}): Promise<"server" | "app"> {
  const publish = deps.publish ?? publishReady;
  const now = (deps.now ?? Date.now)();
  if (sent.has(item.draftId)) return "server";
  if (!serverOff) {
    if (!current || now - current.at > BATCH_IDLE_MS) current = { id: crypto.randomUUID(), at: now };
    current.at = now;
    try {
      const r = await publish(current.id, [item.draftId]);
      if (r?.available === false) throw new Error("unavailable");
      sent.add(item.draftId);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("listflow:jobs-started"));
      return "server";
    } catch {
      serverOff = true; // this page session: in-app from now on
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
