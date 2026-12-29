import { describe, expect, it } from "vitest";
import { findHeicExif, readCaptureTimeMs } from "./exif-time";

// A real (tiny) HEIC file made with libheif, taken 2026-12-22 14:03:22.250.
const HEIC = "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAb5tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAAB4gABAAAAAAAAAB0AAgAAAAAB/wABAAAAAAAAAFYAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAAEAAAAABAAAAMAAAAAEAAAAAAAAAAv////AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAAe21kYXQAAAAZKAGvE4D4EOGn//xYqP/2dM8PTxC/OikM+AAAAAZFeGlmAABNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAACkAMAAgAAABQAAAA4kpEAAgAAAAQyNTAAAAAAADIwMjY6MTI6MjIgMTQ6MDM6MjIA";

describe("capture time of iPhone originals (HEIC)", () => {
  const bytes = Buffer.from(HEIC, "base64");
  it("is read, so AirDropped photos keep their shot order", async () => {
    expect(await readCaptureTimeMs(new Blob([bytes]))).toBe(Date.UTC(2026, 11, 22, 14, 3, 22) + 250);
  });
  it("a cut-off or odd file is just 'no time', never an error", async () => {
    for (const n of [0, 5, 12, 40, 100, 200, 300]) expect(await readCaptureTimeMs(new Blob([bytes.subarray(0, n)]))).toBeNull();
    expect(findHeicExif(new DataView(new Uint8Array(64).buffer))).toBeNull();
  });
});
