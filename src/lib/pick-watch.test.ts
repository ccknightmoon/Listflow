// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOST_PICK_MAX_MS, pickClosed, pickOpened, takeLostPick } from "./pick-watch";
import { keepAwake, MAX_AWAKE_MS } from "./keep-awake";

beforeEach(() => localStorage.clear());
describe("a pick that never came back", () => {
  it("is noticed once when the app starts again", () => {
    pickOpened(1000);
    expect(takeLostPick(61_000)).toBe(60_000);
    expect(takeLostPick(62_000)).toBeNull();
  });
  it("not when the photo screen closed normally, or it was yesterday", () => {
    pickOpened(1000);
    expect(pickClosed(5000)).toBe(4000);
    expect(takeLostPick(6000)).toBeNull();
    pickOpened(1000);
    expect(takeLostPick(1000 + LOST_PICK_MAX_MS + 1)).toBeNull();
  });
});

describe("keeping the screen on", () => {
  it("one lock for everyone, let go with the last one or after 20 minutes", async () => {
    vi.useFakeTimers();
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const a = keepAwake(), b = keepAwake();
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(1);
    a(); a();
    await vi.advanceTimersByTimeAsync(1);
    expect(release).not.toHaveBeenCalled();
    b();
    await vi.advanceTimersByTimeAsync(1);
    expect(release).toHaveBeenCalledTimes(1);
    keepAwake();
    await vi.advanceTimersByTimeAsync(MAX_AWAKE_MS + 1);
    expect(release).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
