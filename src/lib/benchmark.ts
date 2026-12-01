// Accuracy benchmark against Sel's own live listings (gold = Sel's
// hand-made title, category and item specifics). Pure scoring + parsing;
// the API routes under /api/benchmark do the (read-only) eBay/AI calls.
// Browser-safe: the GetItem parser lives in benchmark-gold.ts (server).
import { titleIssues } from "@/lib/seo-title";
import type { Aspects } from "@/lib/item-specifics";

export interface GoldItem {
  itemId: string;
  title: string;
  categoryId: string;
  categoryPath: string; // "Clothing, Shoes & Accessories > Men > …"
  specifics: Aspects;
  pictures: string[];
}

export interface Prediction {
  categoryId: string | null;
  categoryPath: string | null;
  specifics: Aspects;
  title: string;
  missingRequired: string[];
  ready: boolean;
}

export const BENCH_FIELDS = ["Brand", "Size", "Color", "Type", "Department", "Team", "Player", "Material", "Sleeve Length", "Country/Region of Manufacture"] as const;

const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/['’`.]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
  .replace(/^(mens|men s)$/, "men").replace(/^(womens|women s)$/, "women").replace(/^grey$/, "gray").replace(/^(usa|us|united states of america)$/, "united states");

/** Same value ignoring case/punctuation/plural; multi-value: any overlap counts. */
export function valuesAgree(gold: string[], pred: string[]): boolean {
  const g = gold.map(n).map((x) => x.replace(/s$/, ""));
  return pred.map(n).map((x) => x.replace(/s$/, "")).some((p) => g.includes(p));
}

export interface ItemScore {
  itemId: string;
  categoryExact: boolean;
  categoryBranch: boolean; // same top 3 path segments (e.g. Men's Clothing > Shirts)
  requiredComplete: boolean;
  ready: boolean;
  fields: Record<string, "match" | "wrong" | "missing" | "extra" | "n/a">;
  titleScore: number; // 0-100
  titleProblems: string[];
  errors: string[];
}

export function titleScore(title: string, specifics: Aspects): { score: number; problems: string[] } {
  const problems = titleIssues(title, specifics);
  let score = 100 - problems.length * 20;
  if (title.length < 50) { score -= 15; problems.push("Title uses under 50 of 80 characters."); }
  return { score: Math.max(0, score), problems };
}

export function scoreItem(gold: GoldItem, pred: Prediction): ItemScore {
  const errors: string[] = [];
  const categoryExact = !!pred.categoryId && pred.categoryId === gold.categoryId;
  const seg = (p: string | null) => (p ?? "").split(">").map((x) => n(x)).slice(0, 3).join(">");
  const categoryBranch = categoryExact || (!!pred.categoryPath && seg(pred.categoryPath) === seg(gold.categoryPath));
  if (!categoryExact) errors.push(categoryBranch ? "category: sibling leaf" : "category: wrong branch");
  const fields: ItemScore["fields"] = {};
  for (const f of BENCH_FIELDS) {
    const g = gold.specifics[f] ?? [];
    const p = pred.specifics[f] ?? [];
    if (!g.length && !p.length) fields[f] = "n/a";
    else if (!g.length) fields[f] = "extra";
    else if (!p.length) { fields[f] = "missing"; errors.push(`${f}: missing`); }
    else if (valuesAgree(g, p)) fields[f] = "match";
    else { fields[f] = "wrong"; errors.push(`${f}: wrong`); }
  }
  if (pred.missingRequired.length) errors.push("required specifics missing");
  const t = titleScore(pred.title, pred.specifics);
  if (t.score < 80) errors.push("title quality");
  return { itemId: gold.itemId, categoryExact, categoryBranch, requiredComplete: pred.missingRequired.length === 0, ready: pred.ready, fields, titleScore: t.score, titleProblems: t.problems, errors };
}

export interface BenchmarkReport {
  items: number;
  categoryExact: number; // %
  categoryBranch: number;
  requiredComplete: number;
  ready: number;
  /** Ready items whose checked fields were all right (precision of "Ready"). */
  readyPrecision: number | null;
  fieldAccuracy: Record<string, { accuracy: number | null; compared: number }>;
  overallFieldAccuracy: number | null;
  titleScore: number;
  topErrors: Array<{ error: string; count: number }>;
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export function aggregate(scores: ItemScore[]): BenchmarkReport {
  const fieldAccuracy: BenchmarkReport["fieldAccuracy"] = {};
  let allMatch = 0, allCompared = 0;
  for (const f of BENCH_FIELDS) {
    const compared = scores.filter((s) => ["match", "wrong", "missing"].includes(s.fields[f])).length;
    const match = scores.filter((s) => s.fields[f] === "match").length;
    fieldAccuracy[f] = { accuracy: compared ? pct(match, compared) : null, compared };
    allMatch += match; allCompared += compared;
  }
  const counts = new Map<string, number>();
  for (const s of scores) for (const e of s.errors) counts.set(e, (counts.get(e) ?? 0) + 1);
  const ready = scores.filter((s) => s.ready);
  const readyClean = ready.filter((s) => !Object.values(s.fields).some((v) => v === "wrong") && s.categoryBranch);
  return {
    items: scores.length,
    categoryExact: pct(scores.filter((s) => s.categoryExact).length, scores.length),
    categoryBranch: pct(scores.filter((s) => s.categoryBranch).length, scores.length),
    requiredComplete: pct(scores.filter((s) => s.requiredComplete).length, scores.length),
    ready: pct(ready.length, scores.length),
    readyPrecision: ready.length ? pct(readyClean.length, ready.length) : null,
    fieldAccuracy,
    overallFieldAccuracy: allCompared ? pct(allMatch, allCompared) : null,
    titleScore: scores.length ? Math.round(scores.reduce((a, s) => a + s.titleScore, 0) / scores.length) : 0,
    topErrors: [...counts.entries()].map(([error, count]) => ({ error, count })).sort((a, b) => b.count - a.count).slice(0, 10),
  };
}

/** Evenly spread sample across the active list (different categories tend to be listed at different times). */
export function sampleIds(ids: string[], n: number): string[] {
  if (ids.length <= n) return [...ids];
  const step = ids.length / n;
  return Array.from({ length: n }, (_, i) => ids[Math.floor(i * step)]);
}

// ---------------------------------------------------------------- model comparison --

export interface RunRow {
  itemId: string;
  model?: string;
  ms?: number;
  visionMs?: number;
  costUsd?: number | null;
  score?: ItemScore;
  error?: string;
  skipped?: string;
}

export interface ModelStats {
  model: string;
  items: number;
  errors: number;
  report: BenchmarkReport | null;
  /** Average dollars per item (vision + text pass); null if a price is unknown. */
  costPerItem: number | null;
  /** Dollars per 1,000 items, for the monthly picture. */
  costPer1000: number | null;
  avgMs: number | null;
  p90Ms: number | null;
}

function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

export function modelStats(model: string, rows: RunRow[]): ModelStats {
  const scored = rows.filter((r) => r.score);
  const costs = scored.map((r) => r.costUsd);
  const knownCost = costs.length > 0 && costs.every((c) => typeof c === "number");
  const costPerItem = knownCost ? Math.round(((costs as number[]).reduce((a, b) => a + b, 0) / costs.length) * 1_000_000) / 1_000_000 : null;
  const ms = scored.map((r) => r.ms).filter((x): x is number => typeof x === "number");
  return {
    model,
    items: scored.length,
    errors: rows.filter((r) => r.error).length,
    report: scored.length ? aggregate(scored.map((r) => r.score!)) : null,
    costPerItem,
    costPer1000: costPerItem == null ? null : Math.round(costPerItem * 1000 * 100) / 100,
    avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
    p90Ms: percentile(ms, 90),
  };
}

/** Side-by-side verdict lines (B vs A, A = the current model). Only compares items both models finished. */
export function compareModelStats(rowsA: RunRow[], rowsB: RunRow[], modelA: string, modelB: string): { a: ModelStats; b: ModelStats; lines: string[] } {
  const okA = new Set(rowsA.filter((r) => r.score).map((r) => r.itemId));
  const okB = new Set(rowsB.filter((r) => r.score).map((r) => r.itemId));
  const both = (r: RunRow) => okA.has(r.itemId) && okB.has(r.itemId);
  const a = modelStats(modelA, rowsA.filter(both));
  const b = modelStats(modelB, rowsB.filter(both));
  const lines: string[] = [];
  if (a.report && b.report) {
    const d = (x: number | null, y: number | null) => (x == null || y == null ? null : Math.round((y - x) * 10) / 10);
    const field = d(a.report.overallFieldAccuracy, b.report.overallFieldAccuracy);
    if (field != null) lines.push(`Field accuracy: ${field >= 0 ? "+" : ""}${field} points with ${modelB}.`);
    const cat = d(a.report.categoryExact, b.report.categoryExact);
    if (cat != null) lines.push(`Exact category: ${cat >= 0 ? "+" : ""}${cat} points.`);
    lines.push(`Title quality: ${a.report.titleScore} → ${b.report.titleScore}.`);
  }
  if (a.costPerItem != null && b.costPerItem != null && a.costPerItem > 0) {
    const x = b.costPerItem / a.costPerItem;
    lines.push(`Cost per item: $${a.costPerItem.toFixed(4)} → $${b.costPerItem.toFixed(4)} (${x >= 1 ? `${x.toFixed(1)}× more` : `${Math.round((1 - x) * 100)}% less`}).`);
  }
  if (a.avgMs != null && b.avgMs != null) lines.push(`Time per item: ${(a.avgMs / 1000).toFixed(1)}s → ${(b.avgMs / 1000).toFixed(1)}s.`);
  return { a, b, lines };
}
