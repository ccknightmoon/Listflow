// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { _resetDurable, PHONE_ONLY_NOTE, publishInBackground, sentToServer } from "./publish-durable";
import { getPublishQueue } from "./publish-queue";

beforeEach(() => _resetDurable());
const item = (id: string) => ({ draftId: id, title: id, thumbnail: null });

describe("List taps go to the server queue (finish with the app closed)", () => {
  it("one server batch per burst; never the same draft twice", async () => {
    const publish = vi.fn(async () => ({ available: true }));
    expect(await publishInBackground(item("a"), { publish, now: () => 0 })).toBe("server");
    expect(await publishInBackground(item("b"), { publish, now: () => 1000 })).toBe("server");
    expect(await publishInBackground(item("a"), { publish, now: () => 2000 })).toBe("server");
    expect(publish).toHaveBeenCalledTimes(2);
    const calls = publish.mock.calls as unknown as Array<[string, string[]]>;
    expect(calls[0][0]).toBe(calls[1][0]);
    expect(sentToServer("a", 2000)).toBe(true);
    expect(sentToServer("a", 6 * 60_000)).toBe(false);
    await publishInBackground(item("c"), { publish, now: () => 2000 + 11 * 60_000 });
    expect((publish.mock.calls as unknown as Array<[string]>)[2][0]).not.toBe(calls[0][0]);
  });
  it("List again after a failed listing sends it again, in a fresh batch", async () => {
    const publish = vi.fn(async () => ({ available: true }));
    await publishInBackground(item("a"), { publish, now: () => 0 });
    await publishInBackground(item("a"), { publish, now: () => 10_000 });
    expect(publish).toHaveBeenCalledTimes(2);
    const calls = publish.mock.calls as unknown as Array<[string, string[]]>;
    expect(calls[1][0]).not.toBe(calls[0][0]);
    expect(calls[1][1]).toEqual(["a"]);
  });
  it("server queue off: the in-app queue publishes instead", async () => {
    const enqueue = vi.spyOn(getPublishQueue(), "enqueue").mockImplementation(() => {});
    const publish = vi.fn(async () => ({ available: false }));
    expect(await publishInBackground(item("x"), { publish })).toBe("app");
    expect(enqueue).toHaveBeenCalledWith(item("x"));
    enqueue.mockRestore();
  });
});

describe("a passing server error doesn't switch the whole session to the phone", () => {
  it("retries once, then falls back for that item only and says so", async () => {
    const enqueue = vi.spyOn(getPublishQueue(), "enqueue").mockImplementation(() => {});
    const failing = vi.fn(async () => { throw new Error("500"); });
    expect(await publishInBackground(item("x"), { publish: failing, now: () => 0 })).toBe("app");
    expect(failing).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenCalledWith({ ...item("x"), note: PHONE_ONLY_NOTE });
    const ok = vi.fn(async () => ({ available: true }));
    expect(await publishInBackground(item("y"), { publish: ok, now: () => 100 })).toBe("server");
    enqueue.mockRestore();
  });
  it("a retry that works goes to the server", async () => {
    let n = 0;
    const flaky = vi.fn(async () => { if (n++ === 0) throw new Error("network"); return { available: true }; });
    expect(await publishInBackground(item("z"), { publish: flaky, now: () => 0 })).toBe("server");
    expect(flaky).toHaveBeenCalledTimes(2);
  });
});
