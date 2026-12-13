// Storage + download warnings (photo storage plan, Dec 13, 2026).
//
// Two free-plan limits can stop the app (Supabase Free: 1 GB file storage,
// 5 GB downloads a month; going over downloads can get the whole project
// restricted after a grace period). Neither number is readable from inside
// the app through Supabase's own usage page, so:
//   * storage = the real total of every file (storage_usage_bytes(), 074);
//   * downloads = the app's own running tally of photo bytes it serves
//     (photo_traffic_daily: eBay proxy exact, AI reads estimated). It
//     misses small things (thumbnails in the app, database reads), so the
//     warning starts early (60%) and the text points at Supabase -> Usage.
// Warnings go to admins (ADMIN_USER_IDS): the limits are the app's, not a
// seller's. Home shows a card; a phone alert goes once a day per level.
import type { SupabaseClient } from "@supabase/supabase-js";

const MB = 1024 * 1024;
const GB = 1024 * MB;

export interface UsageLimits {
  storageBytes: number;
  downloadBytes: number;
}

export function usageLimits(env: Record<string, string | undefined> = process.env): UsageLimits {
  const storageMb = Number(env.STORAGE_LIMIT_MB);
  const downloadGb = Number(env.DOWNLOAD_LIMIT_GB);
  return {
    storageBytes: (Number.isFinite(storageMb) && storageMb > 0 ? storageMb : 1024) * MB,
    downloadBytes: (Number.isFinite(downloadGb) && downloadGb > 0 ? downloadGb : 5) * GB,
  };
}

export type UsageLevel = "ok" | "warn" | "full";

export const STORAGE_WARN = 0.75;
export const STORAGE_FULL = 0.9;
/** Downloads are an estimate that misses some traffic: warn earlier. */
export const DOWNLOAD_WARN = 0.6;
export const DOWNLOAD_FULL = 0.85;

export function levelFor(fraction: number, warn: number, full: number): UsageLevel {
  return fraction >= full ? "full" : fraction >= warn ? "warn" : "ok";
}

export interface UsageReport {
  storage: { bytes: number; limit: number; fraction: number; level: UsageLevel };
  downloads: { bytes: number; limit: number; fraction: number; level: UsageLevel; since: string };
  /** Photos eBay got straight from the app this month (not downloads). */
  sentToEbay: { files: number; bytes: number };
}

export function firstOfMonthUtc(now = Date.now()): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

export function buildReport(storageBytes: number, traffic: Array<{ kind: string; bytes: number; files: number }>, limits: UsageLimits, since: string): UsageReport {
  const dl = traffic.filter((t) => t.kind === "ebay_proxy" || t.kind === "ai").reduce((n, t) => n + Number(t.bytes || 0), 0);
  const up = traffic.filter((t) => t.kind === "ebay_upload");
  const sf = storageBytes / limits.storageBytes;
  const df = dl / limits.downloadBytes;
  return {
    storage: { bytes: storageBytes, limit: limits.storageBytes, fraction: sf, level: levelFor(sf, STORAGE_WARN, STORAGE_FULL) },
    downloads: { bytes: dl, limit: limits.downloadBytes, fraction: df, level: levelFor(df, DOWNLOAD_WARN, DOWNLOAD_FULL), since },
    sentToEbay: { files: up.reduce((n, t) => n + Number(t.files || 0), 0), bytes: up.reduce((n, t) => n + Number(t.bytes || 0), 0) },
  };
}

/** Reads both numbers (service role). null = couldn't read (migration 074 missing). */
export async function readUsage(db: SupabaseClient, now = Date.now(), env: Record<string, string | undefined> = process.env): Promise<UsageReport | null> {
  const since = firstOfMonthUtc(now);
  const [st, tr] = await Promise.all([
    db.rpc("storage_usage_bytes"),
    db.from("photo_traffic_daily").select("kind, bytes, files").gte("day", since),
  ]);
  if (st.error) return null;
  const storageBytes = ((st.data ?? []) as Array<{ bytes: number | string }>).reduce((n, r) => n + Number(r.bytes || 0), 0);
  const traffic = tr.error ? [] : ((tr.data ?? []) as Array<{ kind: string; bytes: number; files: number }>);
  return buildReport(storageBytes, traffic, usageLimits(env), since);
}

const fmt = (bytes: number) => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / MB)} MB`);
const pct = (f: number) => `${Math.round(f * 100)}%`;

/** Plain-words warning lines (empty when all is fine). */
export function warningLines(r: UsageReport): string[] {
  const out: string[] = [];
  if (r.storage.level !== "ok") {
    out.push(
      `Photo storage is ${pct(r.storage.fraction)} full (${fmt(r.storage.bytes)} of ${fmt(r.storage.limit)}). ` +
        (r.storage.level === "full" ? "New photos may stop uploading soon. " : "") +
        "List or delete waiting drafts: listed items' photos are cleared about an hour after listing."
    );
  }
  if (r.downloads.level !== "ok") {
    out.push(
      `Photo downloads this month are about ${pct(r.downloads.fraction)} of the free ${fmt(r.downloads.limit)} (${fmt(r.downloads.bytes)}, estimated). ` +
        "Check Supabase → Usage for the exact number; past the limit the app can be paused until the month resets or you upgrade."
    );
  }
  return out;
}

/** Admins who get the warning: ADMIN_USER_IDS (comma-separated). */
export function usageAdmins(env: Record<string, string | undefined> = process.env): string[] {
  return (env.ADMIN_USER_IDS ?? "").split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
}
