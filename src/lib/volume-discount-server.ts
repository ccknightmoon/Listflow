// Multi-buy discount requests (review item 21). A "requested" row in
// automation_log (kind volume_discount) is created on eBay by the next
// hourly call, so it can be set up without the seller's phone open.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { buildVolumeDiscount, createVolumeDiscount, validVolumeTiers, RECOMMENDED_VOLUME_TIERS } from "@/lib/ebay-marketing";
import { logAppEvent } from "@/lib/app-events";

export async function runVolumeDiscountRequests(
  db: SupabaseClient,
  connectionFor: (userId: string) => EbayConnectionContext | null,
  create: typeof createVolumeDiscount = createVolumeDiscount,
): Promise<Array<{ userId: string; ok: boolean; error?: string }>> {
  const { data, error } = await db.from("automation_log").select("id, user_id, detail").eq("kind", "volume_discount").eq("status", "requested").limit(20);
  if (error || !data?.length) return [];
  const out: Array<{ userId: string; ok: boolean; error?: string }> = [];
  for (const r of data as Array<{ id: number; user_id: string; detail: { tiers?: unknown } | null }>) {
    // Claim it first so two overlapping calls can't both create it.
    const { data: claimed } = await db.from("automation_log").update({ status: "pending" }).eq("id", r.id).eq("status", "requested").select("id");
    if (!claimed?.length) continue;
    const conn = connectionFor(r.user_id);
    const tiers = validVolumeTiers(r.detail?.tiers) ? (r.detail!.tiers as number[]) : [...RECOMMENDED_VOLUME_TIERS];
    let res: { ok: boolean; error?: string };
    if (!conn) res = { ok: false, error: "eBay isn't connected." };
    else if (!hasScope(conn.grantedScopes, EBAY_EXTRA_SCOPES.marketing)) res = { ok: false, error: "Needs eBay's marketing permission (Reconnect eBay)." };
    else {
      const promo = buildVolumeDiscount(tiers, new Date(Date.now() + 60_000));
      res = await ebayContext.run(conn, () => create(promo)).catch((e) => ({ ok: false, error: (e as Error).message }));
      await db.from("automation_log").update({ status: res.ok ? "done" : "failed", detail: { tiers, endDate: promo.endDate, error: res.ok ? undefined : res.error } }).eq("id", r.id);
    }
    if (!conn || !res.ok) {
      if (!conn || !("endDate" in (r.detail ?? {}))) await db.from("automation_log").update({ status: "failed", detail: { tiers, error: res.error } }).eq("id", r.id);
      await logAppEvent(db, r.user_id, { source: "cron", level: "warning", code: "volume_discount.failed", message: `Multi-buy discount wasn't set up on eBay: ${res.error}` });
    }
    out.push({ userId: r.user_id, ...res });
  }
  return out;
}
