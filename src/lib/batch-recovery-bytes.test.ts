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
