// Hourly storage/download check (photo storage plan, Dec 13, 2026). Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notify-server";
import { logAppEvent } from "@/lib/app-events";
import { readUsage, usageAdmins, warningLines, type UsageReport } from "@/lib/storage-usage";

/** Warns each admin at most once a day per level (warn / full) per limit. */
export async function maybeWarnUsage(db: SupabaseClient, now = Date.now()): Promise<UsageReport | null> {
  const r = await readUsage(db, now).catch(() => null);
  if (!r) return null;
  const lines = warningLines(r);
  if (!lines.length) return r;
  const day = new Date(now).toISOString().slice(0, 10);
  const key = `usage:${r.storage.level}:${r.downloads.level}:${day}`;
  for (const userId of usageAdmins()) {
    const res = await notify(db, userId, "storage", { title: "Listflow space running low", body: lines.join(" "), url: "/settings?s=photos&open=photo-storage" }, { dedup: key }).catch(() => null);
    if (res && res.route !== "dup") {
      await logAppEvent(db, userId, { source: "cron", level: "warning", code: "storage.usage_high", message: lines.join(" ") }).catch(() => {});
    }
  }
  return r;
}
