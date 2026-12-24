"use client";

// Home: "Continue last batch · N to list" when a batch was left unfinished
// (Done for now, app closed). New photos always start a new batch, so this
// is the way back to the last one. Reads the phone's copy, then the server's.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Layers, ChevronRight } from "lucide-react";
import { loadBatchRecovery, unfinishedCount } from "@/lib/batch-recovery";
import { fetchLatestSession, fetchTakenOver } from "@/lib/batch-session-client";
import { pickNewer, type SessionSnapshot } from "@/lib/batch-session";
import { handoffAllListed } from "@/lib/finished-handoff";
import { forgetParkedBatch, parkedLeft } from "@/lib/parked-batch";

export function unfinishedInSnapshot(s: Partial<SessionSnapshot> | null | undefined): number {
  if (!s || (s.step !== "results" && s.step !== "review")) return 0;
  const results = Array.isArray(s.results) ? s.results : [];
  // Grouped but not analysed yet (left on the item check): every item is still to do.
  if (results.length === 0) return Array.isArray(s.groups) ? s.groups.length : 0;
  return unfinishedCount(results, s.listedUrls ?? {});
}

/** Photos added but not sorted into items yet (the app was closed before that). */
export function unsortedPhotos(s: Partial<SessionSnapshot> | null | undefined): number {
  return s && (s.step === "upload" || s.step === "grouping") && Array.isArray(s.photos) ? s.photos.length : 0;
}

export default function ContinueBatchCard() {
  const [count, setCount] = useState(0);
  const [photos, setPhotos] = useState(0);
  const [parked, setParked] = useState(0);
  useEffect(() => {
    let off = false;
    void loadBatchRecovery().catch(() => null).then(async (phone) => {
      const { session: server, phoneOver } = await fetchLatestSession(phone as SessionSnapshot | null);
      const local = phoneOver ? null : phone;
      if (off) return;
      void parkedLeft().then((n) => { if (!off) setParked(n); });
      const serverSnap = server ? ({ ...(server.state as SessionSnapshot), savedAt: (server.state as SessionSnapshot).savedAt ?? 0 }) : null;
      const pick = pickNewer<SessionSnapshot | null>(local as SessionSnapshot | null, serverSnap).pick;
      const left = unfinishedInSnapshot(pick);
      // Finished on the server and listed since: nothing to continue.
      const done = left > 0 && (await handoffAllListed(pick));
      // Not sorted yet: still waiting here, unless the server took it over (then it's on Batches).
      const unsorted = unsortedPhotos(pick);
      const took = unsorted > 0 && !!pick?.sessionId && !!(await fetchTakenOver(pick.sessionId));
      if (off) return;
      setCount(done ? 0 : left);
      setPhotos(took ? 0 : unsorted);
    }).catch(() => {});
    return () => { off = true; };
  }, []);
  if (count <= 0 && photos <= 0 && parked > 0) {
    return (
      <Link href="/inventory?status=draft" onClick={forgetParkedBatch} className="card col-span-2 p-3 flex items-center gap-3 min-h-[52px] lg:col-start-1 lg:col-span-3 lg:row-start-4" data-testid="parked-batch">
        <Layers className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
        <span className="flex-1 text-sm font-semibold">Earlier batch <span className="font-normal" style={{ color: "var(--text-secondary)" }}>· {parked} item{parked === 1 ? "" : "s"} going into Drafts</span></span>
        <ChevronRight className="w-4 h-4" />
      </Link>
    );
  }
  if (count <= 0 && photos <= 0) return null;
  return (
    <Link href="/batch-upload" className="card col-span-2 p-3 flex items-center gap-3 min-h-[52px] lg:col-start-1 lg:col-span-3 lg:row-start-4" data-testid="continue-batch">
      <Layers className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
      <span className="flex-1 text-sm font-semibold">Continue last batch <span className="font-normal" style={{ color: "var(--text-secondary)" }}>· {count > 0 ? `${count} to list` : `${photos} photo${photos === 1 ? "" : "s"} added`}</span></span>
      <ChevronRight className="w-4 h-4" />
    </Link>
  );
}
