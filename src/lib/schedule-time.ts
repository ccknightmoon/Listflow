// Scheduled listings (Dec 2026): pick a time, eBay holds the listing and
// puts it live then (Trading API Item.ScheduleTime, free per eBay). eBay
// allows up to 3 weeks ahead; we ask for at least 15 minutes ahead so the
// time is still in the future when eBay receives it.

export const SCHEDULE_MIN_AHEAD_MS = 15 * 60_000;
export const SCHEDULE_MAX_AHEAD_MS = 21 * 86_400_000;

/** Checks a requested time: an ISO string 15 min to 3 weeks ahead, rounded down to the minute. */
export function parseScheduleAt(v: unknown, now = Date.now()): { ok: true; iso: string } | { ok: false; error: string } | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") return { ok: false, error: "Schedule time must be a date." };
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return { ok: false, error: "That schedule time isn't a real date." };
  if (t < now + SCHEDULE_MIN_AHEAD_MS - 60_000) return { ok: false, error: "Pick a time at least 15 minutes from now." };
  if (t > now + SCHEDULE_MAX_AHEAD_MS) return { ok: false, error: "eBay schedules up to 3 weeks ahead." };
  const d = new Date(t);
  d.setUTCSeconds(0, 0);
  return { ok: true, iso: d.toISOString() };
}

/**
 * Publish-time check (lenient): the 15-minute rule applies when the time is
 * picked; by the time a queued job runs it may be closer or past. Under 2
 * minutes ahead (or past) lists now and says so -- never a failed item.
 */
export function scheduleAtForPublish(v: unknown, now = Date.now()): { iso: string | null; note?: string } | { error: string } {
  if (v == null || v === "") return { iso: null };
  if (typeof v !== "string" || !Number.isFinite(Date.parse(v))) return { error: "That schedule time isn't a real date." };
  const t = Date.parse(v);
  if (t > now + SCHEDULE_MAX_AHEAD_MS + 5 * 60_000) return { error: "eBay schedules up to 3 weeks ahead." };
  if (t < now + 2 * 60_000) return { iso: null, note: "The scheduled time had passed, so it was listed right away." };
  const d = new Date(t);
  d.setUTCSeconds(0, 0);
  return { iso: d.toISOString() };
}

/** Quick picks need this much lead so a big batch still queues in time. */
export const QUICK_PICK_MIN_AHEAD_MS = 20 * 60_000;

export interface QuickPick { label: string; at: Date }

/** "Tonight 7 PM" (or "Tomorrow 7 PM" once it's late) and "Tomorrow 8 AM", in the phone's own time. */
export function scheduleQuickPicks(now = new Date()): QuickPick[] {
  const at = (dayOffset: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const tonight = at(0, 19);
  const evening = tonight.getTime() - now.getTime() >= QUICK_PICK_MIN_AHEAD_MS
    ? { label: "Tonight 7 PM", at: tonight }
    : { label: "Tomorrow 7 PM", at: at(1, 19) };
  return [evening, { label: "Tomorrow 8 AM", at: at(1, 8) }].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** "Tue 7:00 PM" (adds the date when it's more than 6 days away). */
export function formatScheduled(iso: string | Date, now = new Date()): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const far = d.getTime() - now.getTime() > 6 * 86_400_000;
  const day = d.toLocaleDateString("en-US", far ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${day} ${time}`;
}

/** Value for <input type="datetime-local"> in the phone's own time. */
export function toLocalInputValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** ReviseFixedPriceItem that only moves a scheduled listing's start time. */
export function rescheduleXml(listingId: string, iso: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ErrorLanguage>en_US</ErrorLanguage><Item><ItemID>${listingId}</ItemID><ScheduleTime>${iso}</ScheduleTime></Item></ReviseFixedPriceItemRequest>`;
}

/**
 * "List now" for a scheduled listing: removes its start time so it goes live
 * right away (eBay KB 1842: DeletedField Item.ScheduleTime).
 */
export function startNowXml(listingId: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ErrorLanguage>en_US</ErrorLanguage><Item><ItemID>${listingId}</ItemID></Item><DeletedField>Item.ScheduleTime</DeletedField></ReviseFixedPriceItemRequest>`;
}

/** sessionStorage key: "Done for now" on batch results → note on Drafts. */
export const DRAFTS_WAITING_KEY = "listflow:drafts-waiting";

/**
 * ReviseFixedPriceItem that only changes the private Custom label (SKU).
 * Pictures, shipping, Best Offer and the start time are left as they are.
 * SKUs are letters and digits only (max 50), so nothing needs escaping.
 */
export function skuOnlyXml(listingId: string, sku: string): string {
  const clean = sku.replace(/[^a-zA-Z0-9]/g, "").slice(0, 50);
  return `<?xml version="1.0" encoding="utf-8"?><ReviseFixedPriceItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ErrorLanguage>en_US</ErrorLanguage><Item><ItemID>${listingId}</ItemID><SKU>${clean}</SKU></Item></ReviseFixedPriceItemRequest>`;
}
