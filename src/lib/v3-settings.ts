// release/v3 settings (migration 053), one normalizer per column. Every
// automation is OFF unless the seller switches it on (and, for anything
// that writes to eBay, the server env switch is exactly "1" too). The only
// default-ON one is Auto photo fix, which only touches NEW uploads and
// always keeps the original.

export interface PhotoEnhanceSettings { enabled: boolean }
export interface SmartRelistSettings { enabled: boolean; minDays: number; maxPerRun: number; skipWatchersAtOrAbove: number }
export interface BundleOfferSettings { enabled: boolean; percentOff: number; windowDays: number; maxPerRun: number }
export interface WeeklySummarySettings { email: boolean; push: boolean; lastSentAt: string | null }

export interface V3Settings {
  photoEnhance: PhotoEnhanceSettings;
  aiHistory: boolean;
  smartRelist: SmartRelistSettings;
  bundleOffers: BundleOfferSettings;
  weeklySummary: WeeklySummarySettings;
}

export const V3_COLUMNS = {
  photoEnhance: "photo_enhance",
  aiHistory: "ai_history_enabled",
  smartRelist: "smart_relist",
  bundleOffers: "bundle_offers",
  weeklySummary: "weekly_summary",
} as const;
export type V3Key = keyof typeof V3_COLUMNS;

const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d;
};

export const SMART_RELIST_DEFAULT: SmartRelistSettings = { enabled: false, minDays: 60, maxPerRun: 10, skipWatchersAtOrAbove: 3 };
export const BUNDLE_DEFAULT: BundleOfferSettings = { enabled: false, percentOff: 10, windowDays: 30, maxPerRun: 10 };

export const normalize = {
  photoEnhance: (v: unknown): PhotoEnhanceSettings => ({ enabled: o(v).enabled !== false }),
  aiHistory: (v: unknown): boolean => v === true,
  smartRelist: (v: unknown): SmartRelistSettings => {
    const x = o(v);
    return {
      enabled: x.enabled === true,
      minDays: int(x.minDays, 30, 365, SMART_RELIST_DEFAULT.minDays),
      maxPerRun: int(x.maxPerRun, 1, 25, SMART_RELIST_DEFAULT.maxPerRun),
      skipWatchersAtOrAbove: int(x.skipWatchersAtOrAbove, 1, 50, SMART_RELIST_DEFAULT.skipWatchersAtOrAbove),
    };
  },
  bundleOffers: (v: unknown): BundleOfferSettings => {
    const x = o(v);
    return {
      enabled: x.enabled === true,
      percentOff: int(x.percentOff, 5, 30, BUNDLE_DEFAULT.percentOff),
      windowDays: int(x.windowDays, 7, 90, BUNDLE_DEFAULT.windowDays),
      maxPerRun: int(x.maxPerRun, 1, 25, BUNDLE_DEFAULT.maxPerRun),
    };
  },
  weeklySummary: (v: unknown): WeeklySummarySettings => {
    const x = o(v);
    return { email: x.email === true, push: x.push === true, lastSentAt: typeof x.lastSentAt === "string" ? x.lastSentAt : null };
  },
};

export function v3FromRow(row: Record<string, unknown> | null | undefined): V3Settings {
  const r = row ?? {};
  return {
    photoEnhance: normalize.photoEnhance(r.photo_enhance),
    aiHistory: normalize.aiHistory(r.ai_history_enabled),
    smartRelist: normalize.smartRelist(r.smart_relist),
    bundleOffers: normalize.bundleOffers(r.bundle_offers),
    weeklySummary: normalize.weeklySummary(r.weekly_summary),
  };
}

/** PATCH body (partial) -> column values. Unknown keys refused. */
export function v3PatchToColumns(body: unknown): { values: Record<string, unknown> } | { error: string } {
  const b = o(body);
  const keys = Object.keys(b);
  if (!keys.length) return { error: "Nothing to save." };
  const values: Record<string, unknown> = {};
  for (const k of keys) {
    if (!(k in V3_COLUMNS)) return { error: `Unknown setting ${k}.` };
    const key = k as V3Key;
    const v = normalize[key](b[k]);
    // lastSentAt is server-owned.
    if (key === "weeklySummary") delete (v as Partial<WeeklySummarySettings>).lastSentAt;
    values[V3_COLUMNS[key]] = v;
  }
  return { values };
}
