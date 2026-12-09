// Item 38: count eBay Trading calls per seller per day (the one app key is
// shared by everyone, about 5,000 calls a day). Counts are buffered in
// memory and written about once a second through add_ebay_calls
// (migration 063). Best effort: counting never slows or breaks an eBay call.
import { ebayContext } from "@/lib/ebay-request-context";

const pending = new Map<string, number>(); // `${userId}|${day}|${call}` -> n
let timer: ReturnType<typeof setTimeout> | null = null;
export const FLUSH_MS = 1000;

type Writer = (userId: string, day: string, call: string, n: number) => Promise<void>;

async function defaultWriter(userId: string, day: string, call: string, n: number): Promise<void> {
  const { getServiceClient } = await import("@/lib/supabase-service");
  await getServiceClient().rpc("add_ebay_calls", { p_user: userId, p_day: day, p_call: call, p_n: n });
}
let writer: Writer = defaultWriter;
/** Tests only. */
export function setCallCountWriter(w: Writer | null): void { writer = w ?? defaultWriter; }

export function countEbayCall(callName: string, now = new Date()): void {
  const userId = ebayContext.getStore()?.userId;
  if (!userId || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const key = `${userId}|${now.toISOString().slice(0, 10)}|${callName.slice(0, 60)}`;
  pending.set(key, (pending.get(key) ?? 0) + 1);
  if (!timer) timer = setTimeout(() => void flushEbayCallCounts(), FLUSH_MS);
}

export async function flushEbayCallCounts(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const rows = [...pending.entries()];
  pending.clear();
  await Promise.all(rows.map(async ([key, n]) => {
    const [userId, day, call] = key.split("|");
    try { await writer(userId, day, call, n); } catch { /* best effort */ }
  }));
}
