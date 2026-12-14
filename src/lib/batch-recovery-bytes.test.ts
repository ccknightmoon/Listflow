import { describe, expect, it } from "vitest";
import { photosFromStorable, photosToStorable } from "./batch-recovery";

describe("phone copy keeps photo bytes, not Blobs (Dec 14: iPhone lost unsent photos)", () => {
  it("round-trips every photo Blob as bytes", async () => {
    const photos = [
      { id: 1, url: "", blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), thumbBlob: new Blob([new Uint8Array([9])], { type: "image/jpeg" }) },
      { id: 2, url: "/api/photos/x.jpg" },
    ];
    const stored = await photosToStorable(photos);
    const s0 = stored[0] as Record<string, unknown>;
    expect(s0.blob instanceof Blob).toBe(false);
    expect((s0.blob as { __bytes: ArrayBuffer }).__bytes.byteLength).toBe(3);
    const back = photosFromStorable(stored) as Array<Record<string, unknown>>;
    expect(back[0].blob instanceof Blob).toBe(true);
    expect(new Uint8Array(await (back[0].blob as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect((back[0].thumbBlob as Blob).type).toBe("image/jpeg");
    expect(back[1]).toEqual(photos[1]);
    // The caller's photo objects are untouched.
    expect(photos[0].blob instanceof Blob).toBe(true);
  });

  it("older saves with Blobs load as they were", () => {
    const b = new Blob(["x"]);
    const back = photosFromStorable([{ blob: b }]) as Array<{ blob: Blob }>;
    expect(back[0].blob).toBe(b);
  });
});

import { fromServerSnapshot } from "./batch-session";
describe("reopening a batch: photos not uploaded yet come from the phone's copy", () => {
  it("keeps them (with bytes) instead of dropping them", () => {
    const b = new Blob(["x"], { type: "image/jpeg" });
    const server = { photos: [{ url: "/a.jpg", hash: "h1" }, { hash: "h2" }, { hash: "h3" }], groups: [[0, 1, 2]], results: [] } as never;
    const { snapshot, missingPhotos } = fromServerSnapshot(server, [{ hash: "h2", blob: b }]);
    expect(missingPhotos).toBe(1);
    const ph = snapshot.photos as Array<{ blob?: Blob; url?: string }>;
    expect(ph.length).toBe(2);
    expect(ph[1].blob).toBe(b);
    expect(snapshot.groups).toEqual([[0, 1]]);
  });
});

import { planPhotoStore } from "./batch-recovery";
describe("phone copy stays cheap (Dec 14: 149 photos froze the phone)", () => {
  const jpg = (n: number) => new Blob([new Uint8Array(n)], { type: "image/jpeg" });
  it("writes each unsent photo's bytes once, keyed by hash, and keeps only a reference in the list", () => {
    const a = { hash: "h1", blob: jpg(3), thumbBlob: jpg(1), originalBlob: jpg(5) };
    const b = { hash: "h2", url: "/b.jpg", blob: jpg(4) };
    const first = planPhotoStore([a, b], new Set());
    expect(first.write.map((w) => w.key)).toEqual(["bytes:h1"]);
    const l0 = first.list[0] as Record<string, unknown>;
    expect(l0.blob).toEqual({ __ref: "bytes:h1", type: "image/jpeg" });
    expect("originalBlob" in l0).toBe(false);
    expect(l0.thumbBlob).toBe(a.thumbBlob);
    // Uploaded photo: kept as it was, no bytes.
    expect(first.list[1]).toBe(b);
    // Next save: nothing new to write.
    const again = planPhotoStore([a, b], new Set(["bytes:h1"]));
    expect(again.write).toEqual([]);
    expect(again.drop).toEqual([]);
  });

  it("drops the bytes once the photo has uploaded or left the batch", () => {
    const up = { hash: "h1", url: "/a.jpg", blob: jpg(3) };
    const plan = planPhotoStore([up], new Set(["bytes:h1", "bytes:gone"]));
    expect(plan.write).toEqual([]);
    expect(plan.drop.sort()).toEqual(["bytes:gone", "bytes:h1"]);
  });

  it("loads references back into Blobs; a missing record leaves no picture (counted as lost)", async () => {
    const list = [{ hash: "h1", blob: { __ref: "bytes:h1", type: "image/jpeg" } }, { hash: "h2", blob: { __ref: "bytes:h2", type: "image/jpeg" } }];
    const back = photosFromStorable(list, new Map([["bytes:h1", new Uint8Array([7, 8]).buffer]])) as Array<{ blob?: Blob }>;
    expect(new Uint8Array(await back[0].blob!.arrayBuffer())).toEqual(new Uint8Array([7, 8]));
    expect(back[1].blob).toBeUndefined();
  });
});

import { keepKnownUrls } from "./batch-session";
describe("photos already uploaded are never sent twice (Dec 14: reopen re-uploaded 149)", () => {
  it("fills links the stored copy has, by hash, and reports them", () => {
    const stored = [{ hash: "a", url: "/api/photos/x/a.jpg" }, { hash: "b" }];
    const incoming = [{ hash: "a" }, { hash: "b" }, { hash: "c", url: "/c.jpg" }];
    const { photos, filled } = keepKnownUrls(incoming, stored);
    expect(filled).toEqual({ a: "/api/photos/x/a.jpg" });
    expect((photos[0] as { url?: string }).url).toBe("/api/photos/x/a.jpg");
    expect(photos[1]).toBe(incoming[1]);
    expect(photos[2]).toBe(incoming[2]);
  });
  it("changes nothing when the stored copy has no links", () => {
    const incoming = [{ hash: "a" }];
    expect(keepKnownUrls(incoming, [{ hash: "a" }]).photos).toBe(incoming);
  });
});
