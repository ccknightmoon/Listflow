"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { hasStoredAccent, setStoredAccent, toAccentColor } from "@/lib/accent";

const PUBLIC = ["/", "/login", "/privacy", "/terms", "/forgot-password", "/reset-password"];

/**
 * The accent color lives in app_settings (synced across devices); the
 * `accent` cookie is only this device's fast copy, read by the root layout
 * for a flash-free first paint. A device that had never opened Settings had
 * no cookie, so it stayed on the default color until Settings was visited.
 * This fills the cookie (and applies the color) once, on the first signed-in
 * page, and does nothing afterwards.
 */
export default function AccentSync() {
  const pathname = usePathname() ?? "";
  const isPublic = PUBLIC.includes(pathname) || pathname.startsWith("/account/pending");
  useEffect(() => {
    if (isPublic || hasStoredAccent()) return;
    let alive = true;
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { accentColor?: unknown } | null) => {
        if (alive && data) setStoredAccent(toAccentColor(data.accentColor));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isPublic]);

  // Review item 14: save this device's time zone for the automations (so
  // "5 AM" is the seller's 5 AM) on the first signed-in page, not only when
  // Settings → Automation is opened. Never overrides a zone already saved.
  useEffect(() => {
    if (isPublic) return;
    let tz: string | null = null;
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { /* old browser */ }
    if (!tz) return;
    const key = "listflow.tzSaved";
    try { if (localStorage.getItem(key) === tz) return; } catch { /* private mode */ }
    fetch("/api/settings/automation")
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data: { schedule?: { timeZoneSet?: boolean } | null } | null) => {
        if (!data || !data.schedule) return;
        if (!data.schedule.timeZoneSet) {
          const r = await fetch("/api/settings/automation", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ schedule: { timeZone: tz } }) });
          if (!r.ok) return;
        }
        try { localStorage.setItem(key, tz!); } catch { /* ignore */ }
      })
      .catch(() => {});
  }, [isPublic]);
  return null;
}
