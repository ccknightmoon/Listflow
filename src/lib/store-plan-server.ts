// Reads the seller's eBay Store plan from eBay (Account API
// GET /sell/account/v1/subscription, sell.account.readonly). Cached per
// seller for 6 hours. A failed read is logged to App health (warning) so
// it can be traced, and callers fall back to the plan the seller picked.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { logAppEvent } from "@/lib/app-events";
import { planFromSubscription, type StorePlan } from "@/lib/listing-fees";

type Connection = Parameters<typeof ebayContext.run>[0];
const cache = new Map<string, { at: number; plan: StorePlan | null }>();
const TTL = 6 * 60 * 60_000;

export async function detectStorePlan(db: SupabaseClient, userId: string, connection: Connection, opts: { refresh?: boolean } = {}): Promise<StorePlan | null> {
  const hit = cache.get(userId);
  if (!opts.refresh && hit && Date.now() - hit.at < TTL) return hit.plan;
  let plan: StorePlan | null = null;
  try {
    const r = await ebayContext.run(connection, () => inventoryRequest("GET", "/sell/account/v1/subscription", undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" }));
    if (r.status >= 200 && r.status < 300) plan = planFromSubscription(r.data);
    if (!plan) {
      await logAppEvent(db, userId, { source: "server", level: "warning", code: "ebay.store_plan_unread", message: "Couldn't read the Store plan from eBay; using the plan picked in Settings.", detail: { status: r.status, data: r.data } });
    }
  } catch (e) {
    await logAppEvent(db, userId, { source: "server", level: "warning", code: "ebay.store_plan_unread", message: "Couldn't reach eBay for the Store plan.", detail: { error: (e as Error).message } });
  }
  // Only cache a real answer, so a passing hiccup is retried next time.
  if (plan) cache.set(userId, { at: Date.now(), plan });
  return plan;
}
