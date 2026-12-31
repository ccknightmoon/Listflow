"use client";

// "Batch done" screen (advisor, Dec 13, 2026). Replaces the Review & list page
// once nothing is left to review: big check, one line of numbers, weekly pace,
// only the rows that need the seller, and one big next step. Never moves to
// another page by itself.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, Check, Loader2, AlertTriangle, CalendarClock } from "lucide-react";
import { fetchPace } from "@/lib/fetch-pace";
import type { Pace } from "@/lib/listing-pace";
import type { DoneSummary } from "@/lib/batch-done";
import { formatScheduled } from "@/lib/schedule-time";

const money = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export default function BatchDoneCard({ summary, problems = [], timeText, onFix, onShowAll, onDone }: {
  summary: DoneSummary;
  /** The items that didn't list, and why. */
  problems?: { key: string; title: string; reason: string }[];
  /** "6 min" etc.; null hides it. */
  timeText: string | null;
  /** Opens the first item that needs the seller, with its fix. */
  onFix: () => void;
  onShowAll: () => void;
  /** Leaving for Home (flush saves first). */
  onDone: () => void;
}) {
  const [pace, setPace] = useState<Pace | null>(null);
  const buzzed = useRef(false);

  useEffect(() => {
    if (!summary.finished) return;
    fetchPace().then(setPace, () => {});
    if (!buzzed.current) {
      buzzed.current = true;
      try { navigator.vibrate?.(30); } catch { /* not supported */ }
    }
  }, [summary.finished]);

  const fixFirst = summary.finished && summary.needYou > 0;
  const nextBatch = () => { onDone(); window.location.assign("/batch-upload?camera=1"); };
  const stats = [summary.asking > 0 ? `${money(summary.asking)} asking` : null, timeText].filter(Boolean).join(" · ");

  return (
    <div className="card p-5 flex flex-col items-center text-center gap-3" data-testid="batch-done" role="status">
      <div className="w-16 h-16 rounded-full flex items-center justify-center"
        style={{ background: summary.finished ? "var(--success)" : "var(--glass-line)" }}>
        {summary.finished
          ? <Check className="w-9 h-9 text-white batch-done-check" strokeWidth={3} />
          : <Loader2 className="w-8 h-8 animate-spin" style={{ color: "var(--accent-text)" }} />}
      </div>
      <p className="text-xl font-bold" data-testid="batch-done-headline">{summary.headline}</p>
      {stats && <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{stats}</p>}
      {pace && pace.goal > 0 && (
        <div className="w-full max-w-xs">
          <p className="text-sm">This week {pace.thisWeek}/{pace.goal}{pace.thisWeek >= pace.goal ? " ✓ Goal hit" : ""}</p>
          <div className="h-1.5 rounded-full mt-1 overflow-hidden" style={{ background: "var(--glass-line)" }} aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${pace.percent}%`, background: "var(--accent)" }} />
          </div>
        </div>
      )}
      {summary.scheduled > 0 && summary.firstScheduled && (
        <p className="text-sm flex items-center gap-1.5"><CalendarClock className="w-4 h-4" />
          {summary.scheduled} scheduled · {summary.scheduled > 1 ? "from " : ""}{formatScheduled(summary.firstScheduled)}</p>
      )}
      {summary.needYou > 0 && (
        <p className="text-sm flex items-center gap-1.5" style={{ color: "var(--danger)" }}>
          <AlertTriangle className="w-4 h-4" /> {summary.needYou} didn&apos;t list
        </p>
      )}
      {problems.length > 0 && (
        <ul className="w-full max-w-md text-left flex flex-col gap-2" data-testid="batch-done-problems">
          {problems.slice(0, 3).map((p) => (
            <li key={p.key} className="text-sm rounded-lg p-2" style={{ background: "var(--glass)" }}>
              <span className="font-semibold block truncate">{p.title}</span>
              <span style={{ color: "var(--text-secondary)" }}>{p.reason}</span>
            </li>
          ))}
          {problems.length > 3 && <li className="text-sm" style={{ color: "var(--text-secondary)" }}>and {problems.length - 3} more</li>}
        </ul>
      )}
      {!summary.finished && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>They keep sending if you leave.</p>}

      <div className="w-full flex flex-col gap-2 mt-2">
        {fixFirst ? (
          <>
            <button type="button" className="btn btn-primary w-full min-h-[56px] text-base" onClick={onFix}>
              Fix {summary.needYou} item{summary.needYou === 1 ? "" : "s"}
            </button>
            <button type="button" className="btn w-full min-h-[48px]" onClick={nextBatch}><Camera className="w-4 h-4" /> Take next batch</button>
          </>
        ) : (
          <button type="button" className="btn btn-primary w-full min-h-[56px] text-base" onClick={nextBatch} data-testid="next-batch">
            <Camera className="w-5 h-5" /> Take next batch
          </button>
        )}
        <div className="flex justify-center gap-6 text-sm">
          <Link href="/dashboard" onClick={onDone} className="underline py-2">Done</Link>
          <Link href="/inventory?status=live" onClick={onDone} className="underline py-2">See in Inventory</Link>
        </div>
        <button type="button" className="text-xs underline self-center py-1" style={{ color: "var(--text-tertiary)" }} onClick={onShowAll}>
          See all {summary.total}
        </button>
      </div>
    </div>
  );
}
