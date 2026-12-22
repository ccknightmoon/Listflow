"use client";

// Pop-up while a pick comes in (Sel, Dec 22, 2026): how many photos are ready,
// how many are saved, and about how long is left. Behind it, each picture
// appears as it's ready. Touches pass through everywhere but the pop-up.
import { useSyncExternalStore } from "react";
import { Z } from "@/lib/z-layers";
import { timeLeftText, type IntakeStore } from "@/lib/photo-intake";

export default function IntakeProgress({ store, showPhotos, saved }: { store: IntakeStore; showPhotos: boolean; saved: number }) {
  const s = useSyncExternalStore(store.subscribe, store.get, () => null);
  if (!s) return null;
  const pct = s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0;
  const left = timeLeftText(s.leftSec);
  return (
    <div data-testid="preparing">
      <div className={`fixed inset-0 flex justify-center px-4 pointer-events-none ${showPhotos ? "items-center" : "items-end pb-24"}`} style={{ zIndex: Z.sheet, ...(showPhotos ? { background: "rgba(0,0,0,0.35)" } : {}) }}>
        <div className="card p-5 w-full max-w-sm shadow-xl pointer-events-auto" style={{ background: "var(--bg-surface)" }}>
          <p className="text-base font-semibold" role="status">Adding {s.total} photo{s.total === 1 ? "" : "s"}…</p>
          <p className="text-3xl font-bold tabular-nums mt-1">{pct}%</p>
          <div className="h-2.5 rounded-full mt-3 overflow-hidden" style={{ background: "var(--border)" }} role="progressbar" aria-label="Photos ready" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${Math.max(3, pct)}%`, background: "var(--accent)" }} />
          </div>
          <div className="flex items-baseline justify-between gap-3 mt-2.5 text-sm tabular-nums">
            <span>{s.done} of {s.total} ready</span>
            <span style={{ color: "var(--text-secondary)" }}>{left ?? "Starting…"}</span>
          </div>
          {showPhotos && (
            <p className="text-sm tabular-nums mt-1" style={{ color: "var(--text-secondary)" }}>{Math.min(saved, s.total)} of {s.total} saved</p>
          )}
          <p className="text-xs mt-3" style={{ color: "var(--text-tertiary)" }}>Keep Listflow open. Each photo is kept as soon as it&apos;s ready.</p>
        </div>
      </div>
      {showPhotos && (
        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-8 gap-2 mb-4">
          {Array.from({ length: s.total }, (_, i) => s.thumbs[i] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={s.thumbs[i]} alt="" decoding="async" className="aspect-square w-full object-cover rounded-md" />
          ) : (
            <div key={i} className="aspect-square rounded-md" style={{ background: "var(--border)", opacity: 0.45 }} />
          ))}
        </div>
      )}
    </div>
  );
}
