"use client";

// In the root layout: "Adding 196 photos…" from the instant the phone hands
// photos over on Home or the "+" sheet until the batch page has them (on a
// weak signal that page can take seconds to open), and the note shown when a
// long pick came back empty.
import { useEffect, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { Z } from "@/lib/z-layers";
import { pickStatus, showPickNote } from "@/lib/pending-photos";
import { LOST_PICK_NOTE, takeLostPick } from "@/lib/pick-watch";
import { pickTipAgain } from "@/lib/pick-tip";
import { reportClientError } from "@/lib/report-error";

export default function PickStatusBanner() {
  const s = useSyncExternalStore(pickStatus.subscribe, pickStatus.get, pickStatus.server);
  // The app just started while a pick was still open: that pick is lost. Say so.
  useEffect(() => {
    const ago = takeLostPick();
    if (ago === null) return;
    showPickNote(LOST_PICK_NOTE);
    pickTipAgain();
    reportClientError("photos.pick_lost", new Error(`App restarted ${Math.round(ago / 1000)} s after the photo screen opened`), { agoMs: ago }, "warning");
  }, []);
  if (!s.adding && !s.note) return null;
  return (
    <div
      role="status"
      data-testid="pick-status"
      className="fixed left-4 right-4 mx-auto max-w-md rounded-2xl p-4 text-sm flex items-center gap-3 shadow-lg"
      style={{ zIndex: Z.toast, top: "calc(env(safe-area-inset-top) + 12px)", background: "var(--bg-surface)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
    >
      {s.adding > 0 ? (
        <>
          <Loader2 className="w-5 h-5 animate-spin flex-none" style={{ color: "var(--accent-text)" }} />
          <span className="font-semibold">Adding {s.adding} photo{s.adding === 1 ? "" : "s"}…</span>
        </>
      ) : (
        <>
          <span className="flex-1">{s.note}</span>
          <button type="button" className="tap min-h-[44px] px-2 underline flex-none" onClick={() => showPickNote(null)}>OK</button>
        </>
      )}
    </div>
  );
}
