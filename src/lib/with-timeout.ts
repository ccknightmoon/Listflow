// Never wait forever (Sel, Dec 12: an item sat on "Redoing…" on weak signal).
// Resolves with the promise's value, or with fallback() once `ms` pass.
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => resolve(fallback()), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** A network failure or a timed-out request (worth trying again by itself). */
export function isNetworkFailure(e: unknown): boolean {
  const x = e as { network?: boolean; name?: string; timedOut?: boolean } | null;
  return !!x && (x.network === true || x.timedOut === true || x.name === "AbortError");
}
