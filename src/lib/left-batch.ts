// The seller left the batch page inside the app (Home, Drafts...) while photos
// were still getting ready, uploading or being sorted (Dec 23, 2026). The page
// is gone, but its uploads keep running in this tab. Before this, their links
// were thrown away: Sel's 73-photo batch uploaded 72 photos and the saved copy
// still knew one, so the server never took over and everything would have been
// uploaded again. This small object carries the batch on without React: it
// writes every link into the phone's and the server's copy and, once all
// photos are up, hands the sorting to the server. One batch at a time.
import type { SessionSnapshot } from "@/lib/batch-session";

interface CarriedPhoto { url?: string; pid?: string }

export interface LeftBatchDeps {
  /** The batch as it was when the page closed (photos ready so far included). */
  snapshot: SessionSnapshot;
  /** Photos of the last pick are still getting ready. */
  picking: boolean;
  /** Set when nothing waits for the seller: the server may sort the batch once it's all uploaded. */
  finish: { cards: boolean } | null;
  savePhone: (s: SessionSnapshot) => Promise<unknown>;
  saveServer: (s: SessionSnapshot) => Promise<boolean>;
  /** Queue the server's sorting job. */
  arm: (sessionId: string) => Promise<boolean>;
  /** Start (again) every upload that has no link yet. */
  upload: (missing: number[]) => void;
  /** No new uploads from the old page. */
  stopUploads: () => void;
  saveEveryMs?: number;
  retryEveryMs?: number;
}

export interface LeftBatch {
  sessionId: string;
  addPhoto(photo: unknown): void;
  /** `total` still missing (the pick was cut short)? Then nothing starts by itself. */
  pickDone(): void;
  setUrl(index: number, url: string): void;
  /** The batch page is open again: finish the pick, save, let go. */
  takeBack(): Promise<void>;
  /** A new batch took the phone's one slot: this one only uses the server copy from now on. */
  leavePhoneCopy(): void;
  forget(): void;
  /** Photos are still getting ready or uploading. */
  busy(): boolean;
}

export function createLeftBatch(d: LeftBatchDeps): LeftBatch {
  const photos = d.snapshot.photos as CarriedPhoto[];
  const urls = new Map<number, string>();
  let picking = d.picking;
  let over = false;
  let phone = true;
  let arming = false;
  let armed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let doneWaiters: Array<() => void> = [];

  const missing = () => photos.map((p, i) => (p.url ? -1 : i)).filter((i) => i >= 0);
  const complete = () => !picking && photos.length > 0 && photos.every((p) => !!p.url);
  const build = (): SessionSnapshot => ({
    ...d.snapshot,
    photos: photos.slice(),
    partialPick: picking ? { ready: photos.length, total: Math.max(photos.length, d.snapshot.partialPick?.total ?? 0) } : d.picking ? null : d.snapshot.partialPick,
    serverFinish: d.finish && complete() && photos.every((p) => !!p.pid) ? d.finish : null,
    savedAt: Date.now(),
  });
  async function save(): Promise<boolean> {
    if (timer) { clearTimeout(timer); timer = null; }
    const s = build();
    if (phone) void d.savePhone(s).catch(() => {});
    return d.saveServer(s).catch(() => false);
  }
  function changed() {
    if (over) return;
    if (complete()) { void finish(); return; }
    if (!timer) timer = setTimeout(() => { timer = null; void save(); }, d.saveEveryMs ?? 2000);
  }
  async function finish() {
    if (arming || armed || over) return;
    arming = true;
    clearInterval(retry);
    for (let k = 0; k < 20 && !over && !armed; k++) {
      if (k) await new Promise((r) => setTimeout(r, Math.min(5000 * k, 30_000)));
      // The server copy must hold every link before its sorting job is queued.
      if (over || !(await save()) || over) continue;
      armed = d.finish ? await d.arm(d.snapshot.sessionId!).catch(() => false) : true;
    }
    arming = false;
  }
  const retry = setInterval(() => {
    if (over || complete()) return;
    const idx = missing();
    if (idx.length) d.upload(idx);
  }, d.retryEveryMs ?? 20_000);
  const onHide = () => { if (!over && typeof document !== "undefined" && document.visibilityState === "hidden") void save(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onHide);

  function close() {
    over = true;
    if (timer) { clearTimeout(timer); timer = null; }
    clearInterval(retry);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onHide);
    d.stopUploads();
    doneWaiters.forEach((f) => f());
    doneWaiters = [];
  }

  changed();
  return {
    sessionId: d.snapshot.sessionId ?? "",
    addPhoto(photo) {
      if (over) return;
      const p = photo as CarriedPhoto;
      const url = p.url ?? urls.get(photos.length);
      photos.push(url ? { ...p, url } : p);
      changed();
    },
    pickDone() {
      if (!picking) return;
      picking = false;
      doneWaiters.forEach((f) => f());
      doneWaiters = [];
      changed();
    },
    setUrl(index, url) {
      if (over) return;
      urls.set(index, url);
      if (!photos[index] || photos[index].url) return;
      photos[index] = { ...photos[index], url };
      changed();
    },
    async takeBack() {
      if (over) return;
      if (picking) await new Promise<void>((r) => doneWaiters.push(r));
      if (over) return;
      close();
      if (phone) await Promise.race([d.savePhone(build()).catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    },
    leavePhoneCopy() { phone = false; },
    forget: close,
    busy: () => !over && !complete(),
  };
}

let current: LeftBatch | null = null;
export const leftBatch = {
  get: () => current,
  set(b: LeftBatch | null) {
    if (current && current !== b) current.forget();
    current = b;
  },
  /** The seller took this batch off: nothing of it goes on, and new photos don't say it does (Dec 23). */
  drop(sessionId: string) {
    if (current?.sessionId === sessionId) leftBatch.set(null);
  },
};
