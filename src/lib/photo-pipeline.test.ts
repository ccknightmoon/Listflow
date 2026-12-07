import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { base64Length, batchMemoryEstimate, fitWithin, isAlreadyExists, LISTING_MAX_DIM, photoFileName, photoKey } from "./photo-pipeline";
import { photosNeedingUpload } from "./offline-queue";

describe("speed plan P1-5: listing-size photos", () => {
  it("fits the long side in 1600 px, keeps the shape, never upscales", () => {
    expect(LISTING_MAX_DIM).toBe(1600);
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 100)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(10000, 10)).toEqual({ width: 1600, height: 2 });
  });
  it("stable storage names per batch photo; a retry that already landed counts as done", () => {
    expect(photoKey("lq3x9", 7)).toBe("blq3x9-7");
    expect(photoKey("a/b..c", -1)).toBe("babc-0");
    expect(photoFileName("u1", "blq3x9-7")).toBe("u1/blq3x9-7.jpg");
    expect(photoFileName("u1", "../evil", 5, "r")).toBe("u1/5-r.jpg");
    expect(photoFileName("u1", undefined, 5, "r")).toBe("u1/5-r.jpg");
    expect(isAlreadyExists("The resource already exists")).toBe(true);
    expect(isAlreadyExists("Payload too large")).toBe(false);
    expect(isAlreadyExists(undefined)).toBe(false);
  });
  it("memory: a Blob photo costs its bytes once; legacy base64 cost ~4x", () => {
    const blob = 300_000;
    expect(batchMemoryEstimate([{ blobBytes: blob }])).toBe(300_000);
    expect(batchMemoryEstimate([{ base64Chars: base64Length(blob) }])).toBe(1_600_000);
    // 500 photos at ~300 KB stay well under what Safari tolerates for one tab.
    expect(batchMemoryEstimate(Array(500).fill({ blobBytes: blob }))).toBeLessThan(200 * 1024 * 1024);
  });
  it("offline queue retries Blob photos too", () => {
    const b = new Blob(["x"]);
    expect(photosNeedingUpload([{ previewUrl: "blob:x", blob: b }, { previewUrl: "blob:y" }, { previewUrl: "data:image/jpeg;base64,AA" }, { url: "u", blob: b }], {}, {})).toEqual([0, 2]);
  });
  it("Batch upload: one decode + one JPEG save, Blobs instead of base64, stable keys, previews revoked", () => {
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain("processPhoto(file, { fix: photoFixOn.current })");
    // Camera-roll photos also get their small thumbnail from the same decode.
    expect(page).toContain("processPhoto(file, { fix: photoFixOn.current, thumbDim: THUMB_DIMENSION })");
    expect(page).not.toContain("enhancePhoto(");
    expect(page).not.toContain("readAsDataURL(file)");
    expect(page).toContain("photoKey(batchKey.current, idx)");
    expect(page).toContain("revokePreviews()");
    const client = readFileSync("src/lib/photo-pipeline-client.ts", "utf8");
    expect(client).toContain('imageOrientation: "from-image"');
    expect(client.match(/toBlob\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(client).not.toContain("toDataURL");
  });
});
