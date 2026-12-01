"use client";

// Shown in place of an empty list when loading failed (Dec 2026 bug hunt):
// closing the error toast used to leave "All caught up" / "Nothing here" on
// screen, which reads as "nothing to ship" when the truth is "couldn't check".
import { RefreshCw } from "lucide-react";

export default function LoadFailed({ what, message, onRetry }: { what: string; message?: string | null; onRetry: () => void }) {
  return (
    <div className="card p-4 text-sm flex flex-col gap-2" role="alert">
      <p>
        <strong>Couldn&apos;t load {what}.</strong> {message ? <span>{message}</span> : null}
      </p>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>This doesn&apos;t mean there are none — Listflow just couldn&apos;t check.</p>
      <button type="button" className="btn text-xs py-1.5 px-2.5 self-start inline-flex items-center gap-1" onClick={onRetry}>
        <RefreshCw className="w-3 h-3" /> Retry
      </button>
    </div>
  );
}
