// Seller level tracker (round-3 upgrade 4): eBay's seller standards profile
// (Analytics API, read-only, sell.analytics.readonly). Shows the seller's
// level now and projected for the next evaluation (eBay evaluates on the
// 20th), and how close each limit is, so 2 or 3 problems on a small store
// don't surprise the seller. Parsing is tolerant: eBay's metric values are
// numbers, fractions or amounts depending on the metric.

export type StandardsLevel = "TOP_RATED" | "ABOVE_STANDARD" | "BELOW_STANDARD";
export type MetricStatus = "ok" | "close" | "over" | "short";

export interface StandardsMetric {
  key: string;
  name: string;
  value: number | null;
  /** eBay's limit: stay at or under it (problem rates), or reach it (sales counts / amounts). */
  limit: number | null;
  limitKind: "max" | "min" | null;
  rate: boolean;
  amount: boolean;
  level: string | null;
  status: MetricStatus;
}

export interface StandardsProfile {
  cycle: "CURRENT" | "PROJECTED";
  level: StandardsLevel | null;
  evaluatedAt: string | null;
  metrics: StandardsMetric[];
}

/** "Close" when a problem rate has used this much of its limit. */
export const CLOSE_SHARE = 0.75;

export function sellerStandardsPath(cycle: "CURRENT" | "PROJECTED", program = "PROGRAM_US"): string {
  return `/sell/analytics/v1/seller_standards_profile/${program}/${cycle}`;
}

/** A metric value, whatever shape eBay sent (number, "0.5", {value}, {numerator,denominator}, {amount}). */
export function metricNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") { const n = Number(v); return v.trim() && Number.isFinite(n) ? n : null; }
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("numerator" in o && "denominator" in o) {
      const n = metricNumber(o.numerator), d = metricNumber(o.denominator);
      return n !== null && d ? n / d : n === 0 ? 0 : null;
    }
    if ("value" in o) return metricNumber(o.value);
    if ("amount" in o) return metricNumber(o.amount);
  }
  return null;
}

const LEVELS: StandardsLevel[] = ["TOP_RATED", "ABOVE_STANDARD", "BELOW_STANDARD"];
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

function isRate(key: string, type: string | null, value: unknown): boolean {
  if (type && /FRACTION|PERCENT|RATE/i.test(type)) return true;
  if (/RATE/i.test(key)) return true;
  return !!value && typeof value === "object" && "numerator" in (value as object);
}

export function parseStandardsProfile(raw: unknown, cycle: "CURRENT" | "PROJECTED"): StandardsProfile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const lvl = str(r.standardsLevel);
  const metrics: StandardsMetric[] = (Array.isArray(r.metrics) ? r.metrics : []).flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const o = m as Record<string, unknown>;
    const key = str(o.metricKey);
    if (!key) return [];
    const type = str(o.type);
    const value = metricNumber(o.value);
    const upper = metricNumber(o.thresholdUpperBound);
    const lower = metricNumber(o.thresholdLowerBound);
    const limitKind = upper !== null ? "max" as const : lower !== null ? "min" as const : null;
    const limit = upper ?? lower;
    let status: MetricStatus = "ok";
    if (value !== null && limit !== null) {
      if (limitKind === "max") status = value > limit ? "over" : limit > 0 && value / limit >= CLOSE_SHARE ? "close" : "ok";
      else status = value < limit ? "short" : "ok";
    }
    return [{
      key, name: str(o.name) ?? key, value, limit, limitKind,
      rate: isRate(key, type, o.value), amount: /AMOUNT|GMV/i.test(`${type ?? ""} ${key}`),
      level: str(o.level), status,
    }];
  });
  return {
    cycle,
    level: lvl && (LEVELS as string[]).includes(lvl) ? (lvl as StandardsLevel) : null,
    evaluatedAt: str(r.evaluationDate) ?? str((r as { lastEvaluationDate?: unknown }).lastEvaluationDate),
    metrics,
  };
}

export function levelLabel(l: StandardsLevel | null): string {
  return l === "TOP_RATED" ? "Top Rated" : l === "ABOVE_STANDARD" ? "Above Standard" : l === "BELOW_STANDARD" ? "Below Standard" : "Unknown";
}

/**
 * Rates may come as fractions (0.005) or percents (0.5). eBay's limits are
 * 0.3% to 8%, so a limit under 0.1 means fractions: show value and limit on
 * the same scale.
 */
export function rateScale(m: Pick<StandardsMetric, "limit" | "value">): number {
  const ref = m.limit ?? null;
  return ref !== null && ref > 0 && ref < 0.1 ? 100 : 1;
}

export function formatMetric(m: Pick<StandardsMetric, "rate" | "amount" | "limit" | "value">, n: number | null): string {
  if (n === null) return "—";
  if (m.rate) return `${(n * rateScale(m)).toFixed(2).replace(/\.?0+$/, "")}%`;
  if (m.amount) return `$${Math.round(n).toLocaleString("en-US")}`;
  return Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2);
}

export interface StandardsSummary {
  level: StandardsLevel | null;
  projected: StandardsLevel | null;
  /** Plain-words headline for the Home card. */
  headline: string;
  /** Warnings, worst first ("Late shipping is at 3 of 4 allowed"). */
  warnings: string[];
  /** Why Top Rated isn't reached yet when only volume is short ("needs 100 sales in 12 months; you have 45"). */
  shortfalls: string[];
  tone: "good" | "watch" | "bad";
}

const RANK: Record<StandardsLevel, number> = { TOP_RATED: 2, ABOVE_STANDARD: 1, BELOW_STANDARD: 0 };

export function summarizeStandards(current: StandardsProfile | null, projected: StandardsProfile | null): StandardsSummary {
  const level = current?.level ?? null;
  const proj = projected?.level ?? null;
  const all = [...(projected?.metrics ?? []), ...(current?.metrics ?? [])];
  const seen = new Set<string>();
  const metrics = all.filter((m) => (seen.has(m.key) ? false : (seen.add(m.key), true)));
  const warnings = metrics
    .filter((m) => m.status === "over" || m.status === "close")
    .sort((a, b) => (a.status === "over" ? 0 : 1) - (b.status === "over" ? 0 : 1))
    .map((m) => `${m.name}: ${formatMetric(m, m.value)} — ${m.status === "over" ? "over" : "close to"} eBay's limit of ${formatMetric(m, m.limit)}`);
  const shortfalls = metrics
    .filter((m) => m.status === "short")
    .map((m) => `${m.name}: ${formatMetric(m, m.value)} of ${formatMetric(m, m.limit)} needed`);
  const dropping = level && proj && RANK[proj] < RANK[level];
  const tone: StandardsSummary["tone"] = level === "BELOW_STANDARD" || proj === "BELOW_STANDARD" || metrics.some((m) => m.status === "over") ? "bad" : dropping || warnings.length ? "watch" : "good";
  const headline = !level
    ? "eBay hasn't rated this account yet."
    : dropping
      ? `${levelLabel(level)} now, but on track for ${levelLabel(proj)} at the next check (the 20th).`
      : proj && proj !== level
        ? `${levelLabel(level)} now, on track for ${levelLabel(proj)} at the next check (the 20th).`
        : `${levelLabel(level)}.${warnings.length ? "" : " Everything is inside eBay's limits."}`;
  return { level, projected: proj, headline, warnings, shortfalls, tone };
}
