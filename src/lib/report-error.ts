// Browser -> /api/errors (Settings -> App health), plus Sentry when a DSN is
// set (loaded lazily). Fire-and-forget: reporting must never cause a second failure.
import { captureLazy } from "@/lib/sentry-lazy";

let sentThisMinute = 0;
let windowStart = 0;

export function reportClientError(code: string, error: unknown, detail?: Record<string, unknown>, level: "error" | "warning" = "error", opts: { sentry?: boolean } = {}): void {
  if (typeof window === "undefined") return;
  const message = String((error as Error)?.message ?? error ?? "Unknown error").slice(0, 500);
  if (level === "error" && opts.sentry !== false) captureLazy(error instanceof Error ? error : new Error(message), { code }); // no-op without a DSN
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; sentThisMinute = 0; }
  if (++sentThisMinute > 5) return; // a crash loop mustn't flood the log
  try {
    void fetch("/api/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, message, level, detail: { path: window.location.pathname, ...(detail ?? {}) } }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}
