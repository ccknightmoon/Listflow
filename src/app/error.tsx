"use client";

// Page-level error screen (Dec 2026 bug hunt). Before, any screen that crashed
// fell through to global-error.tsx, which drops the whole app shell and said
// "reported automatically" even with no error reporting set up. This keeps
// the seller in the app, says what happened plainly, logs it to
// Settings -> App health (and Sentry when set up), and offers Retry plus a
// full reload (the fix when a phone has an old copy of the app after an update).
import { useEffect } from "react";
import Link from "next/link";
import { reportClientError } from "@/lib/report-error";
import { isStaleAppError } from "@/lib/friendly-errors";


export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleAppError(error);
  useEffect(() => {
    reportClientError(stale ? "stale_app" : "crash.screen", error, { digest: error.digest }, stale ? "warning" : "error");
  }, [error, stale]);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">{stale ? "Listflow was updated" : "This screen hit a problem"}</h1>
      <p className="max-w-sm text-sm" style={{ color: "var(--text-secondary)" }}>
        {stale
          ? "Your phone has an older copy of the app. Reload to get the new one — nothing you saved is lost."
          : "Nothing you already saved is lost. Tap Retry. If it keeps happening, it's listed in Settings → App health."}
      </p>
      <div className="flex gap-2">
        {!stale && (
          <button type="button" className="btn" onClick={() => reset()}>
            Retry
          </button>
        )}
        <button type="button" className={stale ? "btn btn-primary" : "btn"} onClick={() => window.location.reload()}>
          Reload app
        </button>
        <Link href="/dashboard" className="btn">
          Home
        </Link>
      </div>
    </div>
  );
}
