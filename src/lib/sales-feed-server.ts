// The seller's cached Sales feed for server routes other than the Sales
// page (own-history pricing, tax export). Same builder and the same
// per-seller cache as /api/ebay/sales/analytics, so this rarely calls eBay.
import { ebayContext, type EbayConnectionContext } from "@/lib/ebay-request-context";
import { EBAY_STANDARD_FEE_PERCENT, isValidFeePercent } from "@/lib/ebay-fees";
import { buildSalesFeed, type SalesFeed } from "@/lib/sales-feed";
import { getSalesFeed } from "@/lib/sales-feed-cache";
import type { getServerSupabase } from "@/lib/auth";

type Supabase = Awaited<ReturnType<typeof getServerSupabase>>;

export async function feePercentFor(supabase: Supabase, userId: string): Promise<number> {
  const { data } = await supabase.from("app_settings").select("ebay_fee_percent_override").eq("user_id", userId).maybeSingle();
  return isValidFeePercent(data?.ebay_fee_percent_override) ? data!.ebay_fee_percent_override : EBAY_STANDARD_FEE_PERCENT;
}

export async function loadSalesFeed(supabase: Supabase, userId: string, connection: EbayConnectionContext): Promise<SalesFeed | { error: string }> {
  const build = () => ebayContext.run(connection, async () => buildSalesFeed(supabase, await feePercentFor(supabase, userId)));
  const r = await getSalesFeed(userId, build);
  return r.value;
}
