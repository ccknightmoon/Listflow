import { describe, expect, it, vi } from "vitest";
import { fillEbayCopies, type FillDeps } from "./ebay-photo-fill";

const U = "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61";
const url = (n: number) => `/api/photos/${U}/b-${n}.jpg`;
const img = { imageUrl: "https://i.ebayimg.com/images/g/x/s-l1600.jpg", expiresAt: "2027-01-01T00:00:00Z" };

function deps(over: Partial<FillDeps> = {}): FillDeps {
  return {
    missing: vi.fn(async (p: string[]) => p),
    download: vi.fn(async () => Buffer.from("jpeg")),
    upload: vi.fn(async () => ({ ok: true as const, image: img })),
    save: vi.fn(async () => {}),
    ...over,
  };
}

describe("every photo on eBay before publishing (Sel's jacket, error 20004 in the eBay app)", () => {
  it("sends only the photos with no eBay copy and saves each copy", async () => {
    const d = deps({ missing: vi.fn(async () => [`${U}/b-2.jpg`]) });
    const r = await fillEbayCopies([url(1), url(2)], U, d);
    expect(r).toEqual({ tried: 1, sent: 1, failed: 0 });
    expect(d.save).toHaveBeenCalledWith(`${U}/b-2.jpg`, img, 4);
  });
  it("ignores public and other sellers' photos", async () => {
    const d = deps();
    const r = await fillEbayCopies(["https://x.supabase.co/storage/v1/object/public/photos/a.jpg", "/api/photos/someone-else/a.jpg", ""], U, d);
    expect(r.tried).toBe(0);
    expect(d.missing).not.toHaveBeenCalled();
  });
  it("stops after a failure instead of spending more eBay calls", async () => {
    const upload = vi.fn(async () => ({ ok: false as const, status: 500, error: "x" }));
    const d = deps({ upload });
    const r = await fillEbayCopies([1, 2, 3, 4, 5, 6, 7, 8].map(url), U, d);
    expect(r.failed).toBeGreaterThan(0);
    expect(upload.mock.calls.length).toBeLessThanOrEqual(4);
  });
  it("an empty file is a failure, not an upload", async () => {
    const d = deps({ download: vi.fn(async () => Buffer.alloc(0)) });
    const r = await fillEbayCopies([url(1)], U, d);
    expect(r).toEqual({ tried: 1, sent: 0, failed: 1 });
    expect(d.upload).not.toHaveBeenCalled();
  });
  it("stops starting uploads after the time budget", async () => {
    let t = 0;
    const d = deps({ now: () => t, upload: vi.fn(async () => { t += 40_000; return { ok: true as const, image: img }; }) });
    const r = await fillEbayCopies([1, 2, 3, 4, 5, 6, 7, 8].map(url), U, d);
    expect(r.sent).toBeLessThan(8);
  });
});
