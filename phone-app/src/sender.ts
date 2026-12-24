// Sends one pick of photos to Listflow. No phone code in here (that's
// device.ts), so the rules are tested on a computer (sender.test.ts).
//
//  - The pick is saved before anything else: if the app closes, it carries on
//    with the same batch and asks Listflow which photos it already has.
//  - Each photo is shrunk to a file and handed to iOS, which keeps sending
//    while the app sleeps. "Safe to leave" = every photo is handed over.
//  - Listflow counts what really arrived; anything missing is sent again.
export interface Pick { id: string; assets: string[]; times: Array<number | null>; test: boolean; startedAt: number; unreadable: number[] }

export interface Progress { total: number; ready: number; sent: number; unreadable: number; safe: boolean; note: string | null }
export interface Result { arrived: number; missing: number; unreadable: number; seconds: number; bytes: number }

export interface Phone {
  /** Shrinks one photo from the library to a JPEG file; its path. Throws when it can't be read. */
  prepare(asset: string, index: number): Promise<string>;
  /** Hands a file to iOS to send; resolves with the HTTP status once it's through. */
  upload(file: string, link: string): Promise<number>;
  discard(file: string): Promise<void>;
  save(pick: Pick | null): Promise<void>;
  api<T>(path: "batch" | "finish", body: Record<string, unknown>): Promise<T>;
  wait(ms: number): Promise<void>;
  now(): number;
}

export const LINKS = 50; // links are good for 2 hours: asked for just before they're used
export const PREPARE_LANES = 3;
export const ROUNDS = 6;

/** Something the seller has to know about; trying again by itself won't help. */
export class Stop extends Error {}

async function lanes<T>(items: T[], n: number, run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

/** Server calls that fail for a passing reason are tried again. */
async function steady<T>(phone: Phone, call: () => Promise<T>, onWait: (waiting: boolean) => void): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      const r = await call();
      onWait(false);
      return r;
    } catch (e) {
      if (e instanceof Stop || i >= 7) throw e;
      onWait(true);
      await phone.wait(Math.min(30_000, 1000 * 2 ** i));
    }
  }
}

export async function send(pick: Pick, phone: Phone, onProgress: (p: Progress) => void): Promise<Result> {
  const total = pick.assets.length;
  const sent = new Set<number>();
  const handed = new Set<number>();
  const bad = new Set(pick.unreadable);
  let note: string | null = null;
  const tell = () => {
    const ready = new Set([...handed, ...sent, ...bad]).size;
    onProgress({ total, ready, sent: sent.size, unreadable: bad.size, safe: ready === total, note });
  };
  const waiting = (w: boolean) => { note = w ? "Weak signal. Trying again…" : null; tell(); };
  const base = { batchId: pick.id, count: total, times: pick.times, test: pick.test };
  await phone.save(pick);
  tell();

  for (let round = 0; round < ROUNDS; round++) {
    const todo = pick.assets.map((_, i) => i).filter((i) => !sent.has(i) && !bad.has(i));
    const uploads: Promise<void>[] = [];
    for (let at = 0; at < todo.length || at === 0; at += LINKS) {
      const need = todo.slice(at, at + LINKS);
      const r = await steady(phone, () => phone.api<{ have: number[]; links: Record<string, string>; closed?: boolean }>("batch", { ...base, need }), waiting);
      if (r.closed) {
        await phone.save(null);
        throw new Stop("Listflow already made drafts from this batch. Pick any photos that are missing again.");
      }
      for (const i of r.have) sent.add(i);
      tell();
      await lanes(need.filter((i) => !sent.has(i) && r.links[i]), PREPARE_LANES, async (i) => {
        let file: string;
        try {
          file = await phone.prepare(pick.assets[i], i);
        } catch {
          try { file = await phone.prepare(pick.assets[i], i); } catch {
            bad.add(i);
            pick.unreadable = [...bad];
            await phone.save(pick);
            tell();
            return;
          }
        }
        handed.add(i);
        tell();
        uploads.push(phone.upload(file, r.links[i]).then((status) => { if (status >= 200 && status < 300) sent.add(i); else handed.delete(i); }, () => { handed.delete(i); }).then(async () => {
          tell();
          await phone.discard(file).catch(() => {});
        }));
      });
      if (!need.length) break;
    }
    await Promise.all(uploads);
    if (bad.size === total) {
      await phone.save(null);
      throw new Stop("None of these photos could be read. If they're only in iCloud, connect to Wi-Fi and try again.");
    }
    if (sent.size + bad.size >= total) {
      const seconds = Math.round((phone.now() - pick.startedAt) / 1000);
      let r = await steady(phone, () => phone.api<{ arrived: number; missing: number; bytes: number; again?: boolean }>("finish", { ...base, without: [...bad], ms: { seconds, unreadable: bad.size, rounds: round + 1 } }), waiting);
      for (let n = 0; r.again && n < 5; n++) {
        await phone.wait(3000);
        r = await steady(phone, () => phone.api("finish", { ...base, without: [...bad] }), waiting);
      }
      const missing = pick.test ? r.missing - bad.size : r.missing;
      if (missing <= 0 || pick.test) {
        await phone.save(null);
        return { arrived: r.arrived, missing: Math.max(0, missing), unreadable: bad.size, seconds, bytes: r.bytes };
      }
      // Sent, but Listflow doesn't have them all: ask again which ones.
      sent.clear();
      handed.clear();
    }
    note = "Sending the ones that didn't get through…";
    tell();
    await phone.wait(2000 * (round + 1));
  }
  throw new Error("Some photos didn't get through. Check your connection and tap Try again. The ones already sent are safe.");
}
