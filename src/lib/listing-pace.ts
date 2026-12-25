// Listing pace (round 5, Dec 11, 2026). Items take about 70 days to sell, so
// a week with no new listings shows up as fewer sales two months later. Home
// shows "Listed this week: N of your goal" and the drafts waiting; after 3
// days with nothing listed the evening run sends one phone reminder (at most
// every 3 days). Pure parts here; tested.

export const PACE_REMINDER_DAYS = 3;

export interface PaceInput {
  /** When each of the seller's listings went live (ISO), last ~2 weeks is plenty. */
  listedAt: Array<string | null>;
  draftsWaiting: number;
  goal: number;
  /** Newest listing time ever (ISO) or null. */
  lastListedAt: string | null;
  /** The device's Date.getTimezoneOffset(); null = no device (the evening reminder), plain 7 x 24 h. */
  tzOffsetMin?: number | null;
}

export interface Pace {
  thisWeek: number;
  /** Listed per local day, oldest first, today last (adds up to thisWeek); null without a time zone. */
  days: number[] | null;
  goal: number;
  draftsWaiting: number;
  daysSinceLast: number | null;
  /** 0-100, for the bar. */
  percent: number;
  headline: string;
  tip: string | null;
}

export function listingPace(i: PaceInput, now = Date.now()): Pace {
  const times = i.listedAt.map((t) => (t ? Date.parse(t) : NaN)).filter((t) => t <= now);
  let days: number[] | null = null;
  if (typeof i.tzOffsetMin === "number") {
    const dayOf = (t: number) => Math.floor((t - i.tzOffsetMin! * 60_000) / 86_400_000);
    const today = dayOf(now);
    days = new Array(7).fill(0);
    for (const t of times) {
      const ago = today - dayOf(t);
      if (ago < 7) days[6 - ago]++;
    }
  }
  const thisWeek = days ? days.reduce((a, b) => a + b, 0) : times.filter((t) => t >= now - 7 * 86_400_000).length;
  const last = i.lastListedAt ? Date.parse(i.lastListedAt) : NaN;
  const daysSinceLast = Number.isFinite(last) ? Math.max(0, Math.floor((now - last) / 86_400_000)) : null;
  const goal = Math.max(0, Math.round(i.goal));
  const percent = goal > 0 ? Math.min(100, Math.round((thisWeek / goal) * 100)) : 0;
  const headline = goal > 0 ? `Listed this week: ${thisWeek} of ${goal}` : `Listed this week: ${thisWeek}`;
  let tip: string | null = null;
  if (i.draftsWaiting > 0 && thisWeek < goal) tip = `${i.draftsWaiting} draft${i.draftsWaiting === 1 ? " is" : "s are"} ready to finish.`;
  else if (daysSinceLast != null && daysSinceLast >= PACE_REMINDER_DAYS) tip = `Nothing new in ${daysSinceLast} days. Items take about 2 months to sell, so a gap now means fewer sales later.`;
  else if (goal > 0 && thisWeek >= goal) tip = "Goal reached this week. Nice.";
  return { thisWeek, days, goal, draftsWaiting: i.draftsWaiting, daysSinceLast, percent, headline, tip };
}

/** Send the reminder? Only with a goal, after 3+ quiet days, and not again within 3 days. */
export function shouldRemind(p: Pick<Pace, "goal" | "daysSinceLast">, lastReminderAt: string | null, now = Date.now()): boolean {
  if (p.goal <= 0 || p.daysSinceLast == null || p.daysSinceLast < PACE_REMINDER_DAYS) return false;
  if (lastReminderAt && now - Date.parse(lastReminderAt) < PACE_REMINDER_DAYS * 86_400_000) return false;
  return true;
}

export function reminderText(p: Pick<Pace, "daysSinceLast" | "draftsWaiting">): { title: string; body: string; url: string } {
  return {
    title: `Nothing listed in ${p.daysSinceLast} days`,
    body: p.draftsWaiting > 0 ? `${p.draftsWaiting} draft${p.draftsWaiting === 1 ? "" : "s"} waiting. A few listings today keep sales coming in a couple of months.` : "A few listings today keep sales coming in a couple of months.",
    url: p.draftsWaiting > 0 ? "/drafts" : "/batch-upload?camera=1",
  };
}
