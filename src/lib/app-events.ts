// Plain-English error log per seller (migration 050, table app_events).
// Settings -> App health shows the latest ones, so a problem is visible the
// same day even with no Sentry DSN. Server writes use whatever client the
// caller has (RLS client: own rows only; service client: cron). Every call is
// best-effort and never throws: logging must not break the thing it logs.
import type { SupabaseClient } from "@supabase/supabase-js";

export type EventSource = "client" | "server" | "cron" | "self-check";
export type EventLevel = "error" | "warning" | "info";

export interface AppEventInput {
  source: EventSource;
  level?: EventLevel;
  /** Short stable code, e.g. "sync.ebay_error", "import.failed", "client.crash". */
  code: string;
  message: string;
  detail?: Record<string, unknown> | null;
}

export interface AppEventRow {
  id?: number;
  created_at: string;
  source: EventSource;
  level: EventLevel;
  code: string;
  message: string;
  detail?: Record<string, unknown> | null;
}

export const EVENT_RETENTION_DAYS = 30;
const MAX_MESSAGE = 500;
const MAX_DETAIL = 2_000;

type Db = Pick<SupabaseClient, "from">;

/** Pure: trims and strips anything that looks like a secret or an email before it's stored. */
export function cleanEventText(s: unknown, max = MAX_MESSAGE): string {
  const t = String(s ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [hidden]")
    .replace(/\b(v\^1\.1#|AgAAAA)[A-Za-z0-9#^._+/=-]{10,}/g, "[token]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function cleanDetail(d: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!d) return null;
  try {
    const json = JSON.stringify(d);
    if (json.length <= MAX_DETAIL) return JSON.parse(cleanEventText(json, MAX_DETAIL + 50)) as Record<string, unknown>;
    return { truncated: cleanEventText(json, MAX_DETAIL) };
  } catch {
    return null;
  }
}

export async function logAppEvent(db: Db, userId: string, e: AppEventInput): Promise<boolean> {
  const row = {
    user_id: userId,
    created_at: new Date().toISOString(),
    source: e.source,
    level: e.level ?? "error",
    code: cleanEventText(e.code, 60) || "unknown",
    message: cleanEventText(e.message) || "Unknown problem",
    detail: cleanDetail(e.detail),
  };
  if (row.level === "error") console.error(`[app-event] ${row.code}: ${row.message}`);
  try {
    const { error } = await db.from("app_events").insert([row]);
    return !error;
  } catch {
    return false;
  }
}

/** Newest first. [] when migration 050 isn't applied. */
export async function recentEvents(db: Db, userId: string, limit = 20): Promise<{ available: boolean; events: AppEventRow[] }> {
  try {
    const { data, error } = await db
      .from("app_events")
      .select("id, created_at, source, level, code, message, detail")
      .eq("user_id", userId)
      // Step timings (src/lib/step-timing.ts) live in the same log but aren't problems.
      .not("code", "like", "timing.%")
      // eBay new-API comparisons (ebay-modern/shadow.ts) are for the migration runbook, not problems.
      .not("code", "like", "ebay.shadow.%")
      .order("created_at", { ascending: false })
      .range(0, Math.max(0, limit - 1));
    if (error) return { available: false, events: [] };
    return { available: true, events: (data ?? []) as AppEventRow[] };
  } catch {
    return { available: false, events: [] };
  }
}

/** Same code+message already logged in the last `withinMs`? (stops a loop flooding the log) */
export function isRepeat(recent: Pick<AppEventRow, "code" | "message" | "created_at">[], e: Pick<AppEventInput, "code" | "message">, now: number, withinMs = 10 * 60_000): boolean {
  const msg = cleanEventText(e.message);
  return recent.some((r) => r.code === e.code && r.message === msg && now - Date.parse(r.created_at) < withinMs);
}

/** Service client only (cron): drop rows older than the retention window. */
export async function purgeOldEvents(db: Db, now = Date.now()): Promise<void> {
  try {
    await db.from("app_events").delete().lt("created_at", new Date(now - EVENT_RETENTION_DAYS * 86_400_000).toISOString());
  } catch {
    // table missing: nothing to purge
  }
}
