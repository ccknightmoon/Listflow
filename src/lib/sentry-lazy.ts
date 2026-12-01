// Sentry in the browser, loaded only when a DSN is set and only after the
// page is up (Dec 2026 efficiency pass): the SDK is the biggest library in
// the app (~35 KB gzipped) and used to ship on every page even with no DSN.
// No Session Replay, no tracing -- just crashes.
type SentryMod = typeof import("@sentry/nextjs");

const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
let loading: Promise<SentryMod | null> | null = null;

export const sentryEnabled = (): boolean => !!DSN;

export function loadSentry(): Promise<SentryMod | null> {
  if (!DSN || typeof window === "undefined") return Promise.resolve(null);
  if (!loading) {
    loading = import("@sentry/nextjs")
      .then((S) => {
        S.init({ dsn: DSN, tracesSampleRate: 0, sendDefaultPii: false });
        return S;
      })
      .catch(() => null);
  }
  return loading;
}

export function captureLazy(error: unknown, tags?: Record<string, string>): void {
  void loadSentry().then((S) => {
    try {
      S?.captureException(error instanceof Error ? error : new Error(String(error)), tags ? { tags } : undefined);
    } catch {
      // ignore
    }
  });
}
