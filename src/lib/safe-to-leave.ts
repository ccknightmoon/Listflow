// "Can I close the app now?" (Sel, Dec 22, 2026). Pure rules behind the one
// line on the batch screen, and the match for a pick that was cut off.

export interface LeaveInput {
  step: "upload" | "grouping" | "review" | "results";
  total: number;
  /** Photos with a storage link. */
  saved: number;
  /** The server holds the batch and will finish it if the page goes quiet. */
  serverReady: boolean;
  /** Listflow is about to sort the photos by itself. */
  starting: boolean;
  partial: boolean;
  /** Items still being read, and whether every one of them also waits on the server. */
  pending: number;
  covered: boolean;
  /** This phone gets alerts. */
  alerts: boolean;
}

/** null = nothing to say (no photos, or every item is done). */
export function leaveStatus(s: LeaveInput): { safe: boolean; title: string; text: string } | null {
  if (s.total === 0 || (s.step === "results" && s.pending === 0)) return null;
  const goesOn = { safe: true, title: "Safe to leave now.", text: `Listflow keeps going without you. ${s.alerts ? "You'll get an alert when the items are ready to review." : "Your items will be on Batches."}` };
  if (s.step === "results" && s.covered) return goesOn;
  if (s.saved < s.total) return { safe: false, title: "Keep Listflow open.", text: `${s.saved} of ${s.total} photos saved.` };
  if (s.step === "review") return { safe: true, title: "Your photos are saved.", text: "You can close the app. This batch waits here for your check." };
  if (s.step === "results") return { safe: false, title: "Keep Listflow open.", text: "Almost safe to leave…" };
  if (s.serverReady) return goesOn;
  if (s.step === "grouping" || s.starting) return { safe: false, title: "Keep Listflow open.", text: "All photos are saved. Items are being sorted…" };
  return { safe: true, title: "Your photos are saved.", text: s.partial ? "" : "Nothing is lost if you close the app. Tap Make drafts when you're ready." };
}

/**
 * Is this file one of the photos already in the batch? Same camera time and
 * same file size; a time with milliseconds is enough by itself (iPhones write
 * them, and a photo converted again can change size). No camera time: the
 * size alone has to match a photo that has none either.
 */
export function alreadyPicked(file: { takenAt: number | null; size: number }, photos: ReadonlyArray<{ takenAt?: number | null; srcSize?: number }>): boolean {
  return photos.some((p) => {
    const sameSize = !!p.srcSize && p.srcSize === file.size;
    if (file.takenAt === null) return p.takenAt == null && sameSize;
    return p.takenAt === file.takenAt && (sameSize || file.takenAt % 1000 !== 0);
  });
}
