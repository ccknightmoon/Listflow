// Keeps the phone's screen on (Wake Lock) while something would be lost if it
// locked: the iPhone's photo screen copying a big pick, photos uploading
// (Sel, Dec 23, 2026: the phone closed both times before a 100-photo pick was
// done). Ignored where the browser can't; the browser drops the lock when the
// app is hidden, so it's asked for again when it's back.
type Lock = { release(): Promise<void>; released?: boolean };
/** Never keep a forgotten phone on forever. */
export const MAX_AWAKE_MS = 20 * 60_000;

let holds = 0;
let lock: Lock | null = null;
let asking = false;

async function sync(): Promise<void> {
  if (typeof document === "undefined") return;
  if (holds === 0) {
    const l = lock;
    lock = null;
    if (l) await l.release().catch(() => {});
    return;
  }
  if (asking || (lock && !lock.released) || document.visibilityState === "hidden") return;
  const nav = navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<Lock> } };
  if (!nav.wakeLock) return;
  asking = true;
  try {
    lock = await nav.wakeLock.request("screen");
  } catch {
    lock = null; // low battery mode or not allowed: nothing to do
  }
  asking = false;
  if (holds === 0) void sync(); // let go while it was being asked for
}
const onVisible = () => { void sync(); };

/** Screen stays on until the returned function is called (or 20 minutes pass). */
export function keepAwake(): () => void {
  let held = true;
  if (++holds === 1 && typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  void sync();
  const letGo = () => {
    if (!held) return;
    held = false;
    clearTimeout(timer);
    if (--holds === 0) document.removeEventListener("visibilitychange", onVisible);
    void sync();
  };
  const timer = setTimeout(letGo, MAX_AWAKE_MS);
  return letGo;
}
