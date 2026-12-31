// Turning failures into messages a seller can act on (Dec 2026 bug hunt).
// Before: "Request failed with status 504", "Load failed", "Failed to fetch".
// Pure, browser-safe.

/** Vercel / proxy pages that aren't our JSON errors. */
export function friendlyHttpError(status: number, serverMessage: string | null | undefined): string {
  const msg = (serverMessage ?? "").trim();
  // Our own routes send a real sentence; keep it.
  if (msg && !/^Request failed with status \d+$/.test(msg) && !/^<!doctype|^<html/i.test(msg) && msg.length < 400) return msg;
  if (status === 401) return "You've been signed out. Sign in again to continue.";
  if (status === 403) return "You don't have access to that.";
  if (status === 404) return "That item no longer exists (it may have been deleted on another device).";
  if (status === 409) return "This was changed somewhere else. Reload to see the latest version.";
  if (status === 413) return "Some photos were too big to send in one go. Check your signal, then tap Retry.";
  if (status === 429) return "Too many requests at once. Wait a few seconds and tap Retry.";
  if (status === 504 || status === 408) return "The server took too long to answer. It may still have finished — check before trying again, then tap Retry.";
  if (status >= 500) return "Something went wrong on our side. Tap Retry; if it keeps happening, check Settings → App health.";
  return `Something went wrong (error ${status}). Tap Retry.`;
}

/** fetch() rejected: no connection, DNS, CORS, aborted. */
export function networkErrorMessage(err: unknown): string {
  const m = String((err as Error)?.message ?? err ?? "");
  if ((err as Error)?.name === "AbortError") return "That took too long and was stopped. Tap Retry.";
  if (/failed to fetch|load failed|networkerror|network request failed|internet connection/i.test(m)) {
    return "No connection. Check your signal or Wi-Fi, then tap Retry.";
  }
  return m || "Something went wrong. Tap Retry.";
}

/** App health list: one readable line per logged event. */
export function plainEventMessage(code: string, message: string): string {
  if (code.startsWith("client.crash")) return `The app hit an error on a screen: ${message}`;
  return message;
}

/** A phone running an old copy of the app after a deploy (its code files are gone). */
export function isStaleAppError(error: { name?: string; message?: string } | null | undefined): boolean {
  const s = `${error?.name ?? ""} ${error?.message ?? ""}`;
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(s);
}
