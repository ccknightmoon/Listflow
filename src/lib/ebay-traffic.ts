// Views / impressions per listing from eBay's Analytics API traffic report
// (Phase 2). Read-only; needs sell.analytics.readonly ("Reconnect eBay to
// unlock"). Request/parse are pure and tested.
import { inventoryRequest } from "@/lib/ebay-inventory";

export interface ListingTraffic {
  listingId: string;
  impressions: number | null;
  views: number | null;
  ctr: number | null; // percent
  transactions: number | null;
}

export const TRAFFIC_METRICS = ["LISTING_IMPRESSION_TOTAL", "LISTING_VIEWS_TOTAL", "CLICK_THROUGH_RATE", "TRANSACTION"] as const;

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

/** GET path for the last `days` days (eBay allows up to 2 years; we use 30). */
export function trafficPath(now: Date, days = 30): string {
  const from = new Date(now.getTime() - days * 86_400_000);
  const filter = `marketplace_ids:{EBAY_US},date_range:[${ymd(from)}..${ymd(now)}]`;
  return `/sell/analytics/v1/traffic_report?dimension=LISTING&metric=${TRAFFIC_METRICS.join(",")}&filter=${encodeURIComponent(filter)}`;
}

interface Report {
  header?: { metrics?: Array<{ key?: string }> };
  records?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: unknown }> }>;
}

export function parseTraffic(data: unknown): ListingTraffic[] {
  const r = (data ?? {}) as Report;
  const keys = (r.header?.metrics ?? []).map((m) => m.key ?? "");
  const idx = (k: string) => keys.indexOf(k);
  const val = (vals: Array<{ value?: unknown }> | undefined, k: string) => {
    const i = idx(k);
    if (i < 0 || !vals?.[i]) return null;
    const n = Number(vals[i].value);
    return Number.isFinite(n) ? n : null;
  };
  return (r.records ?? []).flatMap((rec) => {
    const id = rec.dimensionValues?.[0]?.value;
    if (!id || !/^\d{6,20}$/.test(id)) return [];
    return [{
      listingId: id,
      impressions: val(rec.metricValues, "LISTING_IMPRESSION_TOTAL"),
      views: val(rec.metricValues, "LISTING_VIEWS_TOTAL"),
      ctr: val(rec.metricValues, "CLICK_THROUGH_RATE"),
      transactions: val(rec.metricValues, "TRANSACTION"),
    }];
  });
}

export async function fetchTraffic(now = new Date()): Promise<{ rows: ListingTraffic[]; error?: string; reconnect?: boolean }> {
  const { status, data } = await inventoryRequest("GET", trafficPath(now), undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" });
  if (status === 401 || status === 403) return { rows: [], error: "Views need one more eBay permission — tap “Reconnect eBay to unlock” in Settings.", reconnect: true };
  if (status >= 400) return { rows: [], error: `eBay traffic report unavailable (HTTP ${status}).` };
  return { rows: parseTraffic(data) };
}
