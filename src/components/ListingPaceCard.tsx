"use client";

// Business -> Last 7 days: "Listed this week: N of 20" with a bar, drafts waiting, and a tap to
// keep going. The weekly goal is set right here (0 hides the card).
import { useEffect, useState } from "react";
import Link from "next/link";
import { TrendingUp, ChevronRight } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { Pace } from "@/lib/listing-pace";

export default function ListingPaceCard() {
  const [pace, setPace] = useState<Pace | null>(null);
  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const load = () => apiFetch<Pace>("/api/listing-pace").then((p) => { setPace(p); setGoal(String(p.goal)); }, () => {});
  useEffect(() => { void load(); }, []);

  if (!pace || (pace.goal <= 0 && !editing)) return null;

  async function saveGoal() {
    const n = Number(goal);
    if (!Number.isFinite(n) || n < 0 || n > 500) { setNote("Type 0 to 500."); return; }
    const r = await fetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listGoal: Math.round(n) }) }).catch(() => null);
    if (!r?.ok) { setNote("Couldn't save."); return; }
    setEditing(false);
    setNote(n === 0 ? "Card hidden. Turn it back on in Settings → Listing speed." : null);
    void load();
  }

  const href = pace.draftsWaiting > 0 ? "/drafts" : "/batch-upload?camera=1";
  return (
    <div className="card p-3" data-testid="listing-pace">
      <div className="flex items-center gap-2">
        <TrendingUp className="w-4 h-4 shrink-0" style={{ color: "var(--accent-text)" }} />
        <p className="flex-1 text-sm font-semibold">{pace.headline}</p>
        <button type="button" className="text-sm underline px-2 -mr-2 min-h-[44px]" onClick={() => setEditing((v) => !v)}>Goal</button>
      </div>
      {pace.goal > 0 && (
        <div className="h-2 rounded-full mt-2 overflow-hidden" style={{ background: "var(--glass-line)" }} aria-hidden>
          <div className="h-full rounded-full" style={{ width: `${pace.percent}%`, background: "var(--accent)" }} />
        </div>
      )}
      {pace.tip && <p className="text-xs mt-2" style={{ color: "var(--text-secondary)" }}>{pace.tip}</p>}
      {editing && (
        <div className="flex items-center gap-2 mt-2 text-xs">
          <span>Listings per week</span>
          <input className="input w-20 text-base" inputMode="numeric" value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="Weekly listing goal" />
          <button type="button" className="btn text-sm min-h-[44px]" onClick={() => void saveGoal()}>Save</button>
        </div>
      )}
      {note && <p className="text-xs mt-1" role="status">{note}</p>}
      <Link href={href} className="text-sm mt-2 inline-flex items-center gap-1 font-medium" style={{ color: "var(--accent-text)" }}>
        {pace.draftsWaiting > 0 ? `Finish ${pace.draftsWaiting} draft${pace.draftsWaiting === 1 ? "" : "s"}` : "Take photos"} <ChevronRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
