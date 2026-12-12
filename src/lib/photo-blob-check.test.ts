import { describe, expect, it } from "vitest";
import { blobReadable, fallbackToServerCopy, repairDeadPhotos } from "./photo-blob-check";

const good = new Blob(["abcdefgh"], { type: "image/jpeg" });
const dead = new Blob(["xyz"], { type: "image/jpeg" });
const readable = async (b: Blob) => b !== dead;

describe("blobReadable", () => {
  it("reads a real blob", async () => {
    expect(await blobReadable(good)).toBe(true);
  });
  it("false for empty or missing", async () => {
    expect(await blobReadable(new Blob([]))).toBe(false);
    expect(await blobReadable(undefined)).toBe(false);
  });
  it("false when reading throws or hangs", async () => {
    const throwing = { size: 5, slice: () => ({ arrayBuffer: () => Promise.reject(new Error("WebKitBlobResource error 1")) }) } as unknown as Blob;
    expect(await blobReadable(throwing)).toBe(false);
    const hanging = { size: 5, slice: () => ({ arrayBuffer: () => new Promise(() => {}) }) } as unknown as Blob;
    expect(await blobReadable(hanging, 20)).toBe(false);
  });
});

describe("repairDeadPhotos", () => {
  it("switches dead photos to the server copy and keeps good ones", async () => {
    const ok = { previewUrl: "blob:1", blob: good, url: "/api/photos/a" };
    const bad = { previewUrl: "blob:2", blob: dead, thumbBlob: dead, thumbUrl: "blob:3", url: "/api/photos/b" };
    const { fixes, lost } = await repairDeadPhotos([ok, bad], readable);
    expect(lost).toBe(0);
    expect(fixes.has(ok)).toBe(false);
    expect(fixes.get(bad)).toEqual({ previewUrl: "/api/photos/b", url: "/api/photos/b" });
  });
  it("counts a dead photo with no server copy as lost", async () => {
    const { fixes, lost } = await repairDeadPhotos([{ previewUrl: "blob:1", blob: dead }], readable);
    expect(lost).toBe(1);
    expect(fixes.size).toBe(0);
  });
  it("drops only a dead small copy", async () => {
    const p = { previewUrl: "blob:1", blob: good, thumbBlob: dead, thumbUrl: "blob:t" };
    const { fixes } = await repairDeadPhotos([p], readable);
    expect(fixes.get(p)).toEqual({ previewUrl: "blob:1", blob: good });
  });
  it("leaves server-only photos alone", async () => {
    const { fixes, lost } = await repairDeadPhotos([{ previewUrl: "/api/photos/a", url: "/api/photos/a" }], readable);
    expect(fixes.size + lost).toBe(0);
  });
});

describe("fallbackToServerCopy", () => {
  it("swaps to the server copy once", () => {
    const img = { dataset: {} as Record<string, string>, src: "blob:x" } as unknown as HTMLImageElement;
    const h = fallbackToServerCopy("/api/photos/a");
    h({ currentTarget: img });
    expect(img.src).toBe("/api/photos/a");
    img.src = "broken";
    h({ currentTarget: img });
    expect(img.src).toBe("broken");
  });
});
