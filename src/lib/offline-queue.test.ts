import { describe, expect, it } from "vitest";
import { isOnline, offlineMessage, photosNeedingUpload } from "./offline-queue";

describe("offline capture", () => {
  it("finds photos still waiting to upload", () => {
    const photos = [
      { previewUrl: "data:image/jpeg;base64,AAA" }, // waiting
      { previewUrl: "data:image/jpeg;base64,BBB", url: "https://x/1.jpg" }, // done
      { previewUrl: "data:image/jpeg;base64,CCC" }, // in flight
      { previewUrl: "data:image/jpeg;base64,DDD" }, // uploaded (ref only)
      null,
      { previewUrl: "blob:abc" }, // not uploadable
    ];
    expect(photosNeedingUpload(photos, { 3: "https://x/3.jpg" }, { 2: Promise.resolve() })).toEqual([0]);
  });
  it("online detection + message", () => {
    expect(isOnline(undefined)).toBe(true);
    expect(isOnline({ onLine: false })).toBe(false);
    expect(offlineMessage(3)).toContain("3 photos are saved");
    expect(offlineMessage(1)).toContain("1 photo is saved");
  });
});
