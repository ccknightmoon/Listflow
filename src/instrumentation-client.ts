// Browser start-up hook (Next.js 15.3+/16). Browser-side error reporting
// must start here with Turbopack builds (Next 16's default): the old
// sentry.client.config.ts was only injected by the webpack plugin, so
// browser crashes were never sent anywhere (Dec 2026 bug hunt).
//
// * Every uncaught error / rejected promise -> /api/errors -> Settings ->
//   App health (works with no Sentry at all).
// * Sentry too when NEXT_PUBLIC_SENTRY_DSN is set -- loaded lazily
//   (src/lib/sentry-lazy.ts loadSentry) on the FIRST error only. Dec 4 perf
//   pass: it used to preload at idle on every page once the DSN was set
//   (it now is): ~180 KB gzipped / 570 KB of JS (the SDK bundles Replay)
//   downloaded and parsed on every iPhone page load for nothing.
import { reportClientError } from "@/lib/report-error";

if (typeof window !== "undefined") {
  window.addEventListener("error", (e) => {
    // Ignore noise from extensions / cross-origin scripts ("Script error.").
    if (!e.error && /^Script error\.?$/.test(e.message ?? "")) return;
    reportClientError("crash", e.error ?? e.message);
  });
  window.addEventListener("unhandledrejection", (e) => {
    reportClientError("unhandled", e.reason, undefined, "warning");
  });
}
