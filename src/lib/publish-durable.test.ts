// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { _resetDurable, publishInBackground, sentToServer } from "./publish-durable";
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
    await publishInBackground(item("a"), { publish, now: () => 2 * 60_000 });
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
