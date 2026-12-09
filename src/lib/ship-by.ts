// eBay's real "ship by" deadline for the To ship list (plan item 21), and
// pending cancellation requests (item 19). Pure + tested.
import { localClock } from "./automation-schedule";

export interface ShipByLike {
  paidAt: string;
  shipBy?: string | null;
  cancelRequested?: boolean;
}

export type ShipByTone = "overdue" | "today" | "soon" | "ok" | "unknown";

/** Local calendar date (YYYY-MM-DD) of an instant in a time zone. */
function localDate(ms: number, timeZone: string): string {
  return localClock(ms, timeZone).date;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/** Label + tone for one order's ship-by date, in the seller's time zone. */
export function shipByStatus(shipBy: string | null | undefined, now: number, timeZone: string): { tone: ShipByTone; text: string } {
  const t = shipBy ? Date.parse(shipBy) : NaN;
  if (!Number.isFinite(t)) return { tone: "unknown", text: "" };
  if (t < now) return { tone: "overdue", text: "Late: ship now" };
  const days = dayDiff(localDate(t, timeZone), localDate(now, timeZone));
  if (days <= 0) return { tone: "today", text: "Ship by today" };
  if (days === 1) return { tone: "soon", text: "Ship by tomorrow" };
  const label = new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone });
  return { tone: "ok", text: `Ship by ${label}` };
}

/** Cancellation requests first (don't ship those), then earliest ship-by, then oldest payment. */
export function sortForShipping<T extends ShipByLike>(items: T[]): T[] {
  const key = (i: T) => {
    const s = i.shipBy ? Date.parse(i.shipBy) : NaN;
    return Number.isFinite(s) ? s : Date.parse(i.paidAt) + 3 * 86_400_000;
  };
  return [...items].sort((a, b) => Number(!!b.cancelRequested) - Number(!!a.cancelRequested) || key(a) - key(b));
}

/** Orders to ship (not cancel-requested) whose deadline is today or already passed, in the seller's zone. */
export function dueTodayCount(items: ShipByLike[], now: number, timeZone: string): number {
  return items.filter((i) => {
    if (i.cancelRequested) return false;
    const tone = shipByStatus(i.shipBy, now, timeZone).tone;
    return tone === "overdue" || tone === "today";
  }).length;
}

/** eBay Trading CancelStatus values meaning the buyer asked to cancel and it's not closed yet. */
export const CANCEL_REQUEST_STATUSES = new Set(["CancelRequested", "CancelPending"]);
