import { describe, it, expect } from "vitest";
import { hashUploadKey, imageKind, keyFromHeader, newUploadKey, nextDayCount, pendingShortcutFiles, shortcutFileName, shortcutFileTime, SHORTCUT_DAILY_LIMIT } from "@/lib/shortcut-upload";

describe("shortcut upload", () => {
  it("keys: random, hashed, shape-checked", () => {
    const k = newUploadKey();
    expect(keyFromHeader(`Bearer ${k}`)).toBe(k);
    expect(keyFromHeader("Bearer nope")).toBeNull();
    expect(keyFromHeader(null)).toBeNull();
    expect(hashUploadKey(k)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashUploadKey(k)).not.toBe(k);
    expect(newUploadKey()).not.toBe(k);
  });
  it("only real JPEG/PNG bytes", () => {
    expect(imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0]))).toBe("png");
    expect(imageKind(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull();
  });
  it("daily cap resets each day", () => {
    expect(nextDayCount({ day: "2026-12-11", day_count: 5 }, "2026-12-11")).toBe(6);
    expect(nextDayCount({ day: "2026-12-10", day_count: SHORTCUT_DAILY_LIMIT }, "2026-12-11")).toBe(1);
    expect(nextDayCount({ day: "2026-12-11", day_count: SHORTCUT_DAILY_LIMIT }, "2026-12-11")).toBeNull();
  });
  it("new photos since the last batch, in shooting order", () => {
    const a = shortcutFileName("u", "jpeg", 1765400000000).split("/")[1];
    const b = shortcutFileName("u", "jpeg", 1765400001000).split("/")[1];
    const old = shortcutFileName("u", "jpeg", 1765300000000).split("/")[1];
    expect(shortcutFileTime(a)).toBe(1765400000000);
    expect(pendingShortcutFiles([b, "other.jpg", a, old], new Date(1765399000000).toISOString())).toEqual([a, b]);
    expect(pendingShortcutFiles([b, a], null)).toEqual([a, b]);
  });
});
