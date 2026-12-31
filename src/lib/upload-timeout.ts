// Dec 17, 2026 (Sel's 159-photo batch): on a weak phone signal 4 photo
// uploads froze and the browser waited 6.5 minutes before failing them.
// Only 4 upload at once, so nothing else went up and the SKU card search
// sat at "0 checked". Photo uploads now give up after PHOTO_UPLOAD_TIMEOUT_MS
// and are tried again (stable file names make a late duplicate harmless).

/** One photo upload (~1 MB) gives up after this. Healthy uploads take 1-22 s. */
export const PHOTO_UPLOAD_TIMEOUT_MS = 45_000;
/** ...but a photo going up on its own (weak signal) gets longer, or it would start over forever (Dec 30). */
export const LONE_UPLOAD_TIMEOUT_MS = 90_000;

export const UPLOAD_TIMEOUT_MESSAGE = "The photo upload took too long (weak signal). It will be tried again.";

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * A fetch for Supabase Storage that adds the signed-in user's token and
 * aborts any request that takes longer than `ms`.
 */
export function timedAuthFetch(
  baseFetch: FetchFn,
  getToken: () => Promise<string | null | undefined>,
  apikey: string,
  ms: number | (() => number) = PHOTO_UPLOAD_TIMEOUT_MS,
): FetchFn {
  return async (input, init = {}) => {
    const token = await getToken();
    const headers = new Headers(init.headers);
    if (!headers.has("apikey")) headers.set("apikey", apikey);
    headers.set("Authorization", `Bearer ${token || apikey}`);
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, typeof ms === "function" ? ms() : ms);
    const outer = init.signal;
    const onOuter = () => ctl.abort();
    if (outer) {
      if (outer.aborted) ctl.abort();
      else outer.addEventListener("abort", onOuter, { once: true });
    }
    try {
      return await baseFetch(input, { ...init, headers, signal: ctl.signal });
    } catch (e) {
      if (timedOut) throw new Error(UPLOAD_TIMEOUT_MESSAGE);
      throw e;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onOuter);
    }
  };
}
