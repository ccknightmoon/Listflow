// Weekly summary data loaders (server only).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayConnectionContext } from "@/lib/ebay-request-context";
import { loadSalesFeed } from "@/lib/sales-feed-server";
import { selectAllRows } from "@/lib/db-pages";
import { buildWeeklySummary, summaryText, weeklyDue, type LiveLine, type SoldLine, type WeeklySummary } from "@/lib/weekly-summary";
import { normalize } from "@/lib/v3-settings";
import { sendWeeklyEmail } from "@/lib/email";
import { logAppEvent } from "@/lib/app-events";
import { notify } from "@/lib/notify-server";
import { elsewhereHaulSale, haulFromRow, haulSummary, type HaulDraft, type HaulSale } from "@/lib/hauls";
import { estimateEbayFee, EBAY_STANDARD_FEE_PERCENT } from "@/lib/ebay-fees";

const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

async function liveLines(db: Pick<SupabaseClient, "from">, userId: string): Promise<LiveLine[]> {
  const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("title, suggested_price, ebay_listed_at, brand, item_type").eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null), { maxRows: 20_000 });
  return data.map((d) => ({ title: String(d.title ?? ""), price: num(d.suggested_price), listedAt: (d.ebay_listed_at as string) ?? null, brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null }));
}

/** In-app: exact sales from the Sales feed (eBay fees + entered costs). */
export async function weeklySummaryExact(db: SupabaseClient, userId: string, connection: EbayConnectionContext, now = Date.now()): Promise<WeeklySummary | { error: string }> {
  const feed = await loadSalesFeed(db, userId, connection).catch((e: Error) => ({ error: e.message }));
  if ("error" in feed) return { error: feed.error };
  const ids = [...new Set(feed.sales.map((s) => s.listingId))];
  const attrs = new Map<string, { brand: string | null; item_type: string | null }>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("drafts").select("ebay_listing_id, brand, item_type").eq("user_id", userId).in("ebay_listing_id", ids.slice(i, i + 200));
    for (const d of data ?? []) attrs.set(String(d.ebay_listing_id), d as never);
  }
  const sold: SoldLine[] = feed.sales.map((s) => ({ title: s.title, price: s.itemTotal, fee: s.actualFee, cost: s.costBasis, brand: attrs.get(s.listingId)?.brand ?? null, itemType: attrs.get(s.listingId)?.item_type ?? s.itemType ?? null, soldAt: s.bookedAt ?? s.soldAt }));
  return buildWeeklySummary(sold, await liveLines(db, userId), now);
}

/** Cron (service client, one seller): Listflow's own records only (approximate). */
export async function weeklySummaryFromDb(db: Pick<SupabaseClient, "from">, userId: string, now = Date.now()): Promise<WeeklySummary> {
  const since = new Date(now - 31 * 86_400_000).toISOString();
  const { data } = await selectAllRows<Record<string, unknown>>(() => db.from("drafts").select("title, suggested_price, cost_basis, brand, item_type, sold_at").eq("user_id", userId).gte("sold_at", since), { maxRows: 20_000 });
  const sold: SoldLine[] = data.map((d) => ({ title: String(d.title ?? ""), price: num(d.suggested_price) ?? 0, fee: null, cost: num(d.cost_basis), brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null, soldAt: String(d.sold_at) }));
  const summary = buildWeeklySummary(sold, await liveLines(db, userId), now, { approximate: true });
  const hauls = await recentHaulLines(db, userId, now).catch(() => []);
  return hauls.length ? { ...summary, hauls } : summary;
}

/** Hauls bought in the last 90 days, from Listflow's own records (sold price ~ list price). */
export async function recentHaulLines(db: Pick<SupabaseClient, "from">, userId: string, now = Date.now()): Promise<NonNullable<WeeklySummary["hauls"]>> {
  const since = new Date(now - 90 * 86_400_000).toISOString().slice(0, 10);
  const { data: hs, error } = await db.from("hauls").select("id, name, source, bought_on, total_cost, weight_lb, notes, split_mode").eq("user_id", userId).gte("bought_on", since).order("bought_on", { ascending: false }).limit(5);
  if (error || !hs?.length) return [];
  const ids = hs.map((h) => h.id as string);
  const q = (c: string) => db.from("drafts").select(c).eq("user_id", userId).in("haul_id", ids).limit(10_000);
  const base = "id, haul_id, title, cost_basis, ebay_listing_id, suggested_price, sold_at";
  let res = await q(`${base}, sold_elsewhere_platform, sold_elsewhere_price`);
  if (res.error) res = await q(base); // before migration 065
  const ds = res.data as unknown as Array<Record<string, unknown>> | null;
  const drafts: HaulDraft[] = [];
  const sales: HaulSale[] = [];
  for (const d of ds ?? []) {
    const listingId = (d.ebay_listing_id as string | null) ?? (d.sold_at ? `draft:${d.id}` : null);
    drafts.push({ id: String(d.id), haulId: String(d.haul_id), title: (d.title as string) ?? null, costBasis: num(d.cost_basis), listingId, price: num(d.suggested_price) });
    const other = elsewhereHaulSale(d as Parameters<typeof elsewhereHaulSale>[0]);
    if (other && listingId) sales.push({ ...other, listingId });
    else if (d.sold_at && listingId) {
      const price = num(d.suggested_price) ?? 0;
      sales.push({ listingId, itemTotal: price, fee: price > 0 ? estimateEbayFee(price, EBAY_STANDARD_FEE_PERCENT) : 0, soldAt: String(d.sold_at) });
    }
  }
  return hs.map((row) => {
    const h = haulFromRow(row);
    const s = haulSummary(h, drafts, sales);
    return { name: h.name, costIn: s.costIn, netOut: s.netOut, sold: s.sold, items: s.items, breakEvenOn: s.breakEvenOn };
  });
}

/** Mondays: the optional email/push, only for sellers who turned them on. */
export async function maybeSendWeekly(db: SupabaseClient, userId: string, appUrl: string, now = Date.now()): Promise<{ email?: boolean; push?: number; skipped?: string }> {
  const { data, error } = await db.from("app_settings").select("weekly_summary").eq("user_id", userId).maybeSingle();
  if (error) return { skipped: "migration 053" };
  const raw = (data as { weekly_summary?: unknown } | null)?.weekly_summary;
  const s = normalize.weeklySummary(raw);
  if (!s.email && !s.push) return { skipped: "off" };
  if (!weeklyDue(s.lastSentAt, now)) return { skipped: "not due" };
  const summary = await weeklySummaryFromDb(db, userId, now);
  const t = summaryText(summary, appUrl);
  const out: { email?: boolean; push?: number } = {};
  if (s.email) {
    const { data: u } = await db.auth.admin.getUserById(userId);
    out.email = u?.user?.email ? (await sendWeeklyEmail({ to: u.user.email, subject: t.subject, text: t.text })).success : false;
  }
  if (s.push) {
    const r = await notify(db, userId, "weekly", t.push).catch(() => null);
    // Queued for the roundup (or turned off in Notifications) counts as handled.
    out.push = r ? (r.route === "now" ? r.sent ?? 0 : 1) : 0;
  }
  // Only mark it sent when something really went out (review item 16);
  // otherwise log it and try again next hour/day.
  const delivered = out.email === true || (out.push ?? 0) > 0;
  if (!delivered) {
    await logAppEvent(db, userId, { source: "cron", level: "warning", code: "weekly.not_sent", message: `Weekly summary didn't go out${s.email && out.email === false ? " (email failed)" : ""}${s.push && !out.push ? " (no phone notification delivered)" : ""}. It will try again.` });
    return { ...out, skipped: "not delivered" };
  }
  await db.from("app_settings").update({ weekly_summary: { ...(raw as object ?? {}), email: s.email, push: s.push, lastSentAt: new Date(now).toISOString() } }).eq("user_id", userId);
  return out;
}
