// Plan item 29: "show your speed" on Home. Built from the listing-session
// rows the batch screen already logs (app_events timing.session, one row
// per session, updated copies share a sessionId). Pure.
import { parseSessionSummary, type SessionSummary } from "@/lib/session-metrics";

export interface SpeedLine {
  sessions: number;
  items: number;
  /** Seller's own attention per finished item (tapping, typing, checking). */
  secPerItem: number | null;
  /** Finished items per hour of the session's clock time, start to last item. */
  itemsPerHour: number | null;
}

export interface SpeedStats {
  last: (SpeedLine & { at: string }) | null;
  month: SpeedLine | null;
}

/** Newest-most-complete copy of each session with at least one finished item. */
export function uniqueSessions(rows: Array<{ created_at: string; detail?: Record<string, unknown> | null }>): Array<SessionSummary & { at: string }> {
  const best = new Map<string, SessionSummary & { at: string }>();
  for (const r of rows) {
    const s = parseSessionSummary(r.detail);
    if (!s || s.items < 1) continue;
    const prev = best.get(s.sessionId);
    if (!prev || s.items > prev.items || (s.items === prev.items && r.created_at > prev.at)) best.set(s.sessionId, { ...s, at: r.created_at });
  }
  return [...best.values()].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}

function line(list: SessionSummary[]): SpeedLine | null {
  if (!list.length) return null;
  const items = list.reduce((t, s) => t + s.items, 0);
  const active = list.reduce((t, s) => t + s.activeMs, 0);
  const wall = list.reduce((t, s) => t + s.wallMs, 0);
  return {
    sessions: list.length,
    items,
    secPerItem: items && active > 0 ? Math.round(active / items / 1000) : null,
    // Under 2 minutes of clock time is too short to call a rate.
    itemsPerHour: wall >= 120_000 ? Math.round((items / wall) * 3_600_000) : null,
  };
}

export function speedStats(rows: Array<{ created_at: string; detail?: Record<string, unknown> | null }>): SpeedStats {
  const all = uniqueSessions(rows);
  const last = all[0] ? { ...line([all[0]])!, at: all[0].at } : null;
  return { last, month: line(all) };
}
