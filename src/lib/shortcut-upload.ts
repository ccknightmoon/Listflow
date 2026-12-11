// iPhone "Send to Listflow" shortcut (advisor #7, Dec 11, 2026). The seller
// shoots in the normal Camera app, runs one Shortcut, and the photos upload
// with a private key; "finish" turns them into a batch the server groups and
// analyses into drafts (same background queue as a batch upload). Nothing is
// listed: drafts wait for the seller. Pure parts here, tested.
import { createHash, randomBytes } from "node:crypto";

export const SHORTCUT_MAX_BYTES = 4 * 1024 * 1024; // Vercel's request limit is 4.5 MB
export const SHORTCUT_DAILY_LIMIT = 600;
export const SHORTCUT_FILE_PREFIX = "sc-";

export function newUploadKey(): string {
  return `lf_${randomBytes(32).toString("hex")}`;
}

export function hashUploadKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** "Bearer lf_..." -> the key, else null (shape-checked before any lookup). */
export function keyFromHeader(h: string | null): string | null {
  const k = (h ?? "").replace(/^Bearer\s+/i, "").trim();
  return /^lf_[0-9a-f]{64}$/.test(k) ? k : null;
}

/** JPEG or PNG by their first bytes (never trust the content-type alone). */
export function imageKind(b: Uint8Array): "jpeg" | "png" | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return null;
}

/** Today's count after one more upload, or null when the daily cap is reached. */
export function nextDayCount(row: { day: string | null; day_count: number | null }, today: string): number | null {
  const count = row.day === today ? (row.day_count ?? 0) : 0;
  return count >= SHORTCUT_DAILY_LIMIT ? null : count + 1;
}

export function shortcutFileName(userId: string, kind: "jpeg" | "png", now = Date.now()): string {
  return `${userId}/${SHORTCUT_FILE_PREFIX}${now}-${randomBytes(4).toString("hex")}.${kind === "png" ? "png" : "jpg"}`;
}

/** Upload time from a shortcut file name ("sc-<ms>-<hex>.jpg"), else null. */
export function shortcutFileTime(name: string): number | null {
  const m = /^sc-(\d{13})-[0-9a-f]{8}\.(jpg|png)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/** Shortcut photos uploaded after the last batch, oldest first (photo order = shooting order). */
export function pendingShortcutFiles(names: string[], lastBatchAt: string | null, max = 600): string[] {
  const after = lastBatchAt ? Date.parse(lastBatchAt) : 0;
  return names
    .map((n) => ({ n, t: shortcutFileTime(n) }))
    .filter((x): x is { n: string; t: number } => x.t != null && x.t > after)
    .sort((a, b) => a.t - b.t)
    .slice(0, max)
    .map((x) => x.n);
}

export { SHORTCUT_STEPS } from "@/lib/shortcut-steps";
