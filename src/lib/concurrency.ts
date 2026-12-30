// Small concurrency helpers shared by the batch page (photo compression,
// background uploads, analysis). Pure and dependency-free so they can be
// unit-tested without a browser.

/** Runs `fn` over `items` with at most `limit` in flight; keeps input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/**
 * A shared limiter: every `run(fn)` call queues behind the others so no
 * more than `limit` are in flight at once, across callers.
 */
export function createLimiter(initial: number) {
  let limit = initial;
  let active = 0;
  const waiting: (() => void)[] = [];
  function next() {
    if (active >= limit) return;
    const start = waiting.shift();
    if (start) {
      active++;
      start();
    }
  }
  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        waiting.push(() => {
          fn()
            .then(resolve, reject)
            .finally(() => {
              active--;
              next();
            });
        });
        next();
      });
    },
    /** More lanes start waiting work now; fewer lanes let running work finish. */
    setLimit(n: number) {
      limit = Math.max(1, n);
      while (active < limit && waiting.length) next();
    },
    get active() {
      return active;
    },
    get queued() {
      return waiting.length;
    },
  };
}

/**
 * How many uploads at once: `fast` once the last 6 all worked and were quick,
 * back to `slow` on the first slow one, and ONE at a time on a failure or a
 * crawling one (Dec 30: four at once on a weak signal all ran out of time and
 * started over, so nothing ever finished). Two decent ones in a row end that.
 * Call it after each upload.
 */
export function createLanePacer(slow: number, fast: number, quickMs = 2500, slowMs = 6000, crawlMs = 20_000) {
  let quickInARow = 0;
  let decentInARow = 0;
  let lanes = slow;
  return (ms: number, ok: boolean): number => {
    if (!ok || ms > crawlMs) { quickInARow = 0; decentInARow = 0; lanes = 1; }
    else if (lanes === 1 && slow > 1) { if (ms > slowMs) decentInARow = 0; else if (++decentInARow >= 2) lanes = slow; }
    else if (ms > slowMs) { quickInARow = 0; lanes = slow; }
    else if (ms <= quickMs) { if (++quickInARow >= 6) lanes = fast; }
    else quickInARow = 0;
    return lanes;
  };
}

/** Retries `fn` up to `attempts` times with a growing pause between tries. */
export async function retry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseDelayMs = 800,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<T> {
  let last: unknown;
  for (let a = 1; a <= attempts; a++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (a < attempts) await sleep(baseDelayMs * a);
    }
  }
  throw last;
}
