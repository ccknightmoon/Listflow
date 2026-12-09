// When each daily automation runs, in the seller's own time zone (Dec 9,
// 2026). Recommended times come from an advisor review of eBay buyer
// timing; every seller starts on them and can change each one in
// Settings -> Automation.
//  * morning (price drops, markdowns, promoted, relist, plus the daily eBay
//    check-in): ~5 AM, so prices settle before shoppers wake up and before
//    any offer goes out. The hour barely matters for eBay search.
//  * offers to watchers: ~7 PM, peak phone shopping; offers last ~2 days.
// (Bundle messages to past buyers were removed Dec 9, 2026: eBay's rules
// forbid unsolicited sales messages. A stored bundlesHour is ignored.)
// vercel.json calls the cron route once in every UTC hour (24 daily jobs:
// Vercel Hobby only allows daily schedules, and fires anywhere inside the
// hour). Each call runs the parts whose local hour has come for each seller,
// once per local day.

export type AutomationPart = "morning" | "offers";
export const AUTOMATION_PARTS: AutomationPart[] = ["morning", "offers"];

export interface AutomationSchedule {
  /** IANA time zone, e.g. "America/New_York". */
  timeZone: string;
  morningHour: number;
  offersHour: number;
  /** Email digest hour, local time (null = the older UTC-hour setting). Plan item 10. */
  digestHour?: number | null;
}

export const RECOMMENDED_HOURS: Record<AutomationPart, number> = { morning: 5, offers: 19 };
export const DEFAULT_TIME_ZONE = "America/New_York";
export const DEFAULT_SCHEDULE: AutomationSchedule = {
  timeZone: DEFAULT_TIME_ZONE,
  morningHour: RECOMMENDED_HOURS.morning,
  offersHour: RECOMMENDED_HOURS.offers,
};

/** A tick that Vercel skipped is made up within this many hours. */
export const CATCH_UP_HOURS = 3;

export const hourKey = (p: AutomationPart) => `${p}Hour` as const;

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

const isHour = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23;

/** Stored jsonb -> full schedule; anything missing/invalid = recommended. */
export function parseSchedule(raw: unknown): AutomationSchedule & { timeZoneSet: boolean } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    timeZone: isValidTimeZone(o.timeZone) ? o.timeZone : DEFAULT_TIME_ZONE,
    timeZoneSet: isValidTimeZone(o.timeZone),
    morningHour: isHour(o.morningHour) ? o.morningHour : RECOMMENDED_HOURS.morning,
    offersHour: isHour(o.offersHour) ? o.offersHour : RECOMMENDED_HOURS.offers,
    digestHour: isHour(o.digestHour) ? o.digestHour : null,
  };
}

/** Validate a PATCH body; returns the fields to merge or an error. */
export function parseSchedulePatch(b: unknown): { values: Partial<AutomationSchedule> } | { error: string } {
  if (!b || typeof b !== "object") return { error: "schedule" };
  const o = b as Record<string, unknown>;
  const values: Partial<AutomationSchedule> = {};
  if (o.timeZone !== undefined) { if (!isValidTimeZone(o.timeZone)) return { error: "time zone" }; values.timeZone = o.timeZone; }
  for (const p of AUTOMATION_PARTS) {
    const k = hourKey(p);
    if (o[k] !== undefined) { if (!isHour(o[k])) return { error: `${k} (0-23)` }; values[k] = o[k] as number; }
  }
  if (o.digestHour !== undefined) { if (!isHour(o.digestHour)) return { error: "digestHour (0-23)" }; values.digestHour = o.digestHour; }
  return { values };
}

/** Local date (YYYY-MM-DD) and hour (0-23) in a time zone. */
export function localClock(now: number, timeZone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

/** Gap before a part that was started but never finished may be tried again. */
export const RETRY_AFTER_MS = 3 * 60_000;

export type LastRuns = Record<string, string | undefined>;

/**
 * Parts due now for one seller: their local hour has reached the part's
 * hour (within CATCH_UP_HOURS, for a skipped tick) and either it hasn't
 * started today, or it started (claimed) but never finished -- then ONE
 * retry, at least RETRY_AFTER_MS later. `claim` says which key to claim.
 */
export function duePartsDetailed(schedule: AutomationSchedule, lastRuns: LastRuns | null | undefined, now: number): Array<{ part: AutomationPart; claim: string; date: string }> {
  const { date, hour } = localClock(now, schedule.timeZone);
  const out: Array<{ part: AutomationPart; claim: string; date: string }> = [];
  for (const p of AUTOMATION_PARTS) {
    const late = hour - schedule[hourKey(p)];
    if (late < 0 || late >= CATCH_UP_HOURS) continue;
    const lr = lastRuns ?? {};
    if (lr[p] !== date) { out.push({ part: p, claim: p, date }); continue; }
    if (lr[`${p}Done`] === date || lr[`${p}Retry`] === date) continue;
    const at = Date.parse(lr[`${p}At`] ?? "");
    if (Number.isFinite(at) && now - at < RETRY_AFTER_MS) continue;
    out.push({ part: p, claim: `${p}Retry`, date });
  }
  return out;
}

export function dueParts(schedule: AutomationSchedule, lastRuns: LastRuns | null | undefined, now: number): AutomationPart[] {
  return duePartsDetailed(schedule, lastRuns, now).map((d) => d.part);
}

/** "5 AM", "7 PM" */
export function hourLabel(h: number): string {
  const ampm = h < 12 ? "AM" : "PM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${ampm}`;
}

/** "Off" answers aren't problems: the seller or a server switch turned it off. */
export function isOffReason(reason?: string): boolean {
  return !reason || /^(Off\b|Nothing switched on|Turned off|AUTO_OFFERS_ENABLED is not 1|paused$)/.test(reason);
}
