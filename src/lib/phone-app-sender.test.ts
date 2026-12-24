import { describe, expect, it } from "vitest";
import { send, Stop, type Phone, type Pick, type Progress } from "../../phone-app/src/sender";
import { pickRange, shotOrder, takenToday, toggle, type Shot } from "../../phone-app/src/pick";

const newPick = (n: number, test = false): Pick => ({ id: "b", assets: Array.from({ length: n }, (_, i) => `a${i}`), times: Array(n).fill(null), test, startedAt: 0, unreadable: [] });

function fake(opts: { status?: (i: number, tries: number) => number; unreadable?: Set<string>; apiFails?: number; closed?: boolean; have?: number[]; loses?: number[] } = {}) {
  const have = new Set(opts.have ?? []), tries = new Map<number, number>(), log = { saved: undefined as Pick | null | undefined, prepared: 0, discarded: 0, maxNeed: 0, finish: [] as Record<string, unknown>[], uploads: 0 };
  let fails = opts.apiFails ?? 0;
  const loses = new Set(opts.loses ?? []);
  const phone: Phone = {
    async prepare(asset) { if (opts.unreadable?.has(asset)) throw new Error("x"); log.prepared++; return `file:${asset}`; },
    async upload(_f, link) {
      const i = Number(link);
      log.uploads++;
      tries.set(i, (tries.get(i) ?? 0) + 1);
      const s = opts.status?.(i, tries.get(i)!) ?? 200;
      if (s === 0) throw new Error("offline");
      if (s === 200 && !loses.delete(i)) have.add(i);
      return s;
    },
    async discard() { log.discarded++; },
    async save(p) { log.saved = p && structuredClone(p); },
    async api<T>(path: string, body: Record<string, unknown>) {
      if (fails-- > 0) throw new Error("no signal");
      if (path === "batch") {
        const need = body.need as number[];
        log.maxNeed = Math.max(log.maxNeed, need.length);
        return { have: [...have], links: Object.fromEntries(need.filter((i) => !have.has(i)).map((i) => [i, String(i)])), closed: opts.closed } as T;
      }
      log.finish.push(body);
      const without = new Set(body.without as number[]);
      return { arrived: have.size, missing: Array.from({ length: body.count as number }, (_, i) => i).filter((i) => !have.has(i) && (body.test || !without.has(i))).length, bytes: 1 } as T;
    },
    async wait() {},
    now: () => 5000,
  };
  return { phone, log, have };
}
const quiet = () => {};

describe("send", () => {
  it("sends 500 photos, 50 links at a time, and forgets the pick", async () => {
    const { phone, log } = fake();
    const seen: Progress[] = [];
    expect(await send(newPick(500), phone, (p) => seen.push(p))).toMatchObject({ arrived: 500, missing: 0, unreadable: 0, seconds: 5 });
    expect(log).toMatchObject({ maxNeed: 50, saved: null, prepared: 500, discarded: 500 });
    expect(seen.at(-1)).toMatchObject({ sent: 500, safe: true });
    expect(seen[0].safe).toBe(false);
  });
  it("carries on after the app closed: only missing photos are sent", async () => {
    const { phone, log } = fake({ have: [0, 1, 2] });
    await send(newPick(5), phone, quiet);
    expect(log.uploads).toBe(2);
  });
  it("sends failed uploads again", async () => {
    const { phone } = fake({ status: (i, t) => (i % 3 === 0 && t === 1 ? 0 : i % 5 === 0 && t < 3 ? 500 : 200) });
    expect(await send(newPick(60), phone, quiet)).toMatchObject({ arrived: 60, missing: 0 });
  });
  it("sends again what Listflow says never arrived", async () => {
    const { phone, log } = fake({ loses: [4] });
    expect(await send(newPick(6), phone, quiet)).toMatchObject({ arrived: 6, missing: 0 });
    expect(log.uploads).toBe(7);
  });
  it("goes on without photos the phone can't read, and says how many", async () => {
    const { phone, log } = fake({ unreadable: new Set(["a1"]) });
    expect(await send(newPick(4), phone, quiet)).toMatchObject({ arrived: 3, missing: 0, unreadable: 1 });
    expect(log.finish[0].without).toEqual([1]);
  });
  it("a test run with an unreadable photo finishes too", async () => {
    const { phone } = fake({ unreadable: new Set(["a1"]) });
    expect(await send(newPick(4, true), phone, quiet)).toMatchObject({ arrived: 3, missing: 0, unreadable: 1 });
  });
  it("waits out weak signal", async () => {
    const { phone } = fake({ apiFails: 4 });
    const notes: Array<string | null> = [];
    await send(newPick(2), phone, (p) => notes.push(p.note));
    expect(notes).toContain("Weak signal. Trying again…");
  });
  it("keeps the pick when it gives up, so Try again carries on", async () => {
    const { phone, log } = fake({ status: () => 500 });
    await expect(send(newPick(2), phone, quiet)).rejects.toThrow("Try again");
    expect(log.saved).toMatchObject({ id: "b" });
  });
  it("stops plainly when the batch was already sorted", async () => {
    const { phone, log } = fake({ closed: true });
    await expect(send(newPick(2), phone, quiet)).rejects.toBeInstanceOf(Stop);
    expect(log.saved).toBeNull();
  });
});

describe("picking", () => {
  const list: Shot[] = [50, 40, 30, 30, 10].map((t, i) => ({ id: `s${i}`, takenAt: t, uri: "", width: 1, height: 1 }));
  it("press and hold picks everything between, either way, up to the limit", () => {
    expect([...pickRange(list, new Set(["s1"]), "s1", "s3", 500)]).toEqual(["s1", "s2", "s3"]);
    expect(pickRange(list, new Set(["s3"]), "s3", "s0", 500).size).toBe(4);
    expect([...pickRange(list, new Set(), null, "s2", 500)]).toEqual(["s2"]);
    expect(pickRange(list, new Set(), "s0", "s4", 3).size).toBe(3);
  });
  it("taps on and off, never past the limit", () => {
    expect(toggle(new Set(["s1"]), "s1", 1).size).toBe(0);
    expect([...toggle(new Set(["s1"]), "s2", 1)]).toEqual(["s1"]);
  });
  it("sends oldest first; same instant keeps the phone's order", () => {
    expect(shotOrder(list, new Set(list.map((s) => s.id))).map((s) => s.id)).toEqual(["s4", "s3", "s2", "s1", "s0"]);
  });
  it("knows today", () => {
    const now = new Date(2026, 11, 23, 15);
    expect(takenToday([{ ...list[0], takenAt: now.getTime() - 3600e3 }, { ...list[1], takenAt: now.getTime() - 20 * 3600e3 }], now)).toEqual(["s0"]);
  });
});
