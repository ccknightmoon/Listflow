// "Batch done" screen (advisor, Dec 13, 2026): once nothing in a batch is
// left to review, the Review & list page turns into a short summary with one
// big next step instead of staying on the full list. Pure so it can be tested.

export type DoneItem = {
  /** Analysis failed (no draft to list). */
  error?: boolean;
  /** Still being analysed. */
  pending?: boolean;
  /** Folded into a lot: the lot draft is listed on its own. */
  inLot?: boolean;
  status?: "idle" | "saving" | "listing" | "listed" | "error";
  /** Set when the item was scheduled instead of listed now. */
  scheduledFor?: string | null;
  /** Asking price on screen (dollars), when known. */
  price?: number | null;
};

export type DoneSummary = {
  /** Show the done screen: nothing left to review or list. */
  show: boolean;
  /** Every item has landed (nothing still sending). */
  finished: boolean;
  listed: number;
  scheduled: number;
  sending: number;
  /** Listing failed or analysis failed: these need the seller. */
  needYou: number;
  total: number;
  asking: number;
  headline: string;
  /** Earliest scheduled start, for "1 scheduled · Tue 8 AM". */
  firstScheduled: string | null;
};

export function batchDoneSummary(items: DoneItem[]): DoneSummary {
  const counted = items.filter((it) => !it.inLot);
  let listed = 0, scheduled = 0, sending = 0, needYou = 0, open = 0, asking = 0;
  let firstScheduled: string | null = null;
  for (const it of counted) {
    if (it.pending) { open++; continue; }
    if (it.error || it.status === "error") { needYou++; continue; }
    if (it.status === "listing") { sending++; continue; }
    if (it.status === "listed") {
      if (it.scheduledFor) {
        scheduled++;
        if (!firstScheduled || Date.parse(it.scheduledFor) < Date.parse(firstScheduled)) firstScheduled = it.scheduledFor;
      } else listed++;
      if (typeof it.price === "number" && Number.isFinite(it.price) && it.price > 0) asking += it.price;
      continue;
    }
    open++; // idle / saving: still to review
  }
  const landed = listed + scheduled;
  const show = open === 0 && landed + sending > 0;
  const finished = show && sending === 0;
  const total = counted.length;
  const what = scheduled > 0 && listed > 0 ? "listed or scheduled" : scheduled > 0 ? "scheduled" : "listed";
  const headline = !show ? ""
    : sending > 0 ? `Sending ${sending} of ${landed + sending}…`
    : needYou > 0 ? `${landed} ${what} · ${needYou} need${needYou === 1 ? "s" : ""} you`
    : `${landed} ${what}`;
  return { show, finished, listed, scheduled, sending, needYou, total, asking: Math.round(asking * 100) / 100, headline, firstScheduled };
}
