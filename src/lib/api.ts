import { friendlyHttpError, networkErrorMessage } from "@/lib/friendly-errors";
import { reportClientError } from "@/lib/report-error";

export type ApiFetchOptions = RequestInit & {
  headers?: Record<string, string>;
  redirectOnUnauthorized?: boolean;
  /** Give up after this many ms (no answer on a weak signal must never wait forever). */
  timeoutMs?: number;
};

export async function apiFetch<T = unknown>(
  input: RequestInfo | URL,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { redirectOnUnauthorized = true, timeoutMs, ...init } = options;
  // A request that never answers (weak signal, iPhone) is stopped after timeoutMs.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const outerSignal = init.signal;
  if (timeoutMs && timeoutMs > 0 && typeof AbortController !== "undefined") {
    const ctl = new AbortController();
    const outer = outerSignal;
    if (outer) {
      if (outer.aborted) ctl.abort();
      else outer.addEventListener("abort", () => ctl.abort(), { once: true });
    }
    timer = setTimeout(() => ctl.abort(), timeoutMs);
    init.signal = ctl.signal;
  }
  try {
    return await apiFetchInner<T>(input, init, options, redirectOnUnauthorized);
  } catch (err) {
    const aborted = (e: unknown) => (e as Error)?.name === "AbortError";
    if (timer !== null && (aborted(err) || aborted((err as { cause?: unknown })?.cause)) && !outerSignal?.aborted) {
      throw Object.assign(new Error("That took too long and was stopped. Tap Retry."), { network: true, timeout: true, cause: err });
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function apiFetchInner<T>(
  input: RequestInfo | URL,
  init: RequestInit,
  options: ApiFetchOptions,
  redirectOnUnauthorized: boolean,
): Promise<T> {
  const normalizedHeaders = new Headers(init.headers ?? {});

  if (options.headers) {
    Object.entries(options.headers).forEach(([key, value]) => {
      normalizedHeaders.set(key, value);
    });
  }

  normalizedHeaders.set("Accept", "application/json");

  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      headers: normalizedHeaders,
    });
  } catch (err) {
    // No connection / aborted: a sentence the seller can act on.
    throw Object.assign(new Error(networkErrorMessage(err)), { network: true, cause: err });
  }

  const contentType = response.headers.get("content-type") ?? "";
  const hasJsonBody = contentType.includes("application/json");
  const data = hasJsonBody ? await response.json().catch(() => null) : await response.text().catch(() => "");

  if (response.status === 401 && redirectOnUnauthorized && typeof window !== "undefined") {
    const nextUrl = new URL("/login", window.location.origin);
    window.location.assign(nextUrl.toString());
  }

  if (!response.ok) {
    const serverMessage =
      typeof data === "object" && data && "error" in data && typeof data.error === "string" ? data.error : null;
    const message = friendlyHttpError(response.status, serverMessage);
    // Server-side failures go to Settings -> App health (never silent).
    const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
    if (response.status >= 500 && !String(url).includes("/api/errors")) {
      reportClientError("api.failed", new Error(`${init.method ?? "GET"} ${String(url).split("?")[0]} → ${response.status}: ${serverMessage ?? "no details"}`), { status: response.status }, "warning");
    }
    throw Object.assign(new Error(message), { status: response.status, data });
  }

  return data as T;
}
