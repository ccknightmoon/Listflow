// Speed plan P1-3: what every AI fill needs from the database (learned
// fixes, the seller's history), loaded once per seller per minute instead of
// on every item. Batch upload sends one request per item, 6 at a time, so a
// 30-item batch used to re-read the same rows ~30 times (4 reads each).
// In-memory per server instance; best-effort (a miss just reloads).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Correction } from "@/lib/learned-fixes";
import type { HistoryLookup } from "@/lib/seller-history";
import { loadLearnedRules, loadTitleFixes } from "@/lib/learned-fixes-server";
import { titleFixesPromptText } from "@/lib/learned-fixes";
import { loadSellerHistory } from "@/lib/seller-history-server";
import { loadSellingWordsPrompt } from "@/lib/selling-words-server";

export const CONTEXT_TTL_MS = 60_000;
const MAX_ENTRIES = 200;

export interface AnalyzeContext { rules: Correction[]; history: HistoryLookup | null; /** Plan item 25: extra prompt text with the seller's own title fixes ("" = none). */ titleHints?: string }

const cache = new Map<string, { at: number; value: Promise<AnalyzeContext> }>();

/** Cached per user for CONTEXT_TTL_MS. `loaders` is for tests. */
export function loadAnalyzeContext(
  db: SupabaseClient,
  userId: string,
  now = Date.now(),
  loaders: { rules: typeof loadLearnedRules; history: typeof loadSellerHistory; titleFixes?: typeof loadTitleFixes; sellingWords?: typeof loadSellingWordsPrompt } = { rules: loadLearnedRules, history: loadSellerHistory, titleFixes: loadTitleFixes, sellingWords: loadSellingWordsPrompt },
): Promise<AnalyzeContext> {
  const hit = cache.get(userId);
  if (hit && now - hit.at < CONTEXT_TTL_MS) return hit.value;
  const value = Promise.all([
    loaders.rules(db as never, userId).catch(() => [] as Correction[]),
    loaders.history(db, userId).catch(() => null),
    (loaders.titleFixes ? loaders.titleFixes(db, userId) : Promise.resolve([])).catch(() => []),
    (loaders.sellingWords ? loaders.sellingWords(db, userId) : Promise.resolve("")).catch(() => ""),
  ]).then(([rules, history, fixes, words]) => ({ rules, history, titleHints: titleFixesPromptText(fixes) + words }));
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(userId, { at: now, value });
  return value;
}

/** Tests / settings changes. */
export function clearAnalyzeContext(userId?: string): void {
  if (userId) cache.delete(userId);
  else cache.clear();
}
