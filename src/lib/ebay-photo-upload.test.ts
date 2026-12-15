import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildImageMultipart,
  directPhotosOn,
  EXPIRY_MARGIN_MS,
  isEbayPictureUrl,
  lookupEbayCopies,
  MAX_UPLOAD_BYTES,
  MEDIA_CREATE_PATH,
  ownPhotoPath,
  parseImageResponse,
  uploadPictureToEbay,
} from "./ebay-photo-upload";
import { ebayPhotoUrls } from "./private-photos-server";

const USER = "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61";
const NOW = Date.UTC(2026, 11, 13, 22, 0, 0);
const EPS = "https://i.ebayimg.com/00/s/MTYwMFgxMjAw/z/abcAAOSw/$_57.JPG";

describe("photos straight to eBay", () => {
  it("multipart body carries the photo under the 'image' key", () => {
    const { body, contentType } = buildImageMultipart(Buffer.from([1, 2, 3]), "bmx-1.jpg", "image/jpeg", "BOUND");
    expect(contentType).toBe("multipart/form-data; boundary=BOUND");
    const text = body.toString("latin1");
    expect(text).toContain('Content-Disposition: form-data; name="image"; filename="bmx-1.jpg"');
    expect(text).toContain("Content-Type: image/jpeg\r\n\r\n\u0001\u0002\u0003\r\n--BOUND--\r\n");
  });

  it("keeps only eBay picture links eBay will take", () => {
    expect(isEbayPictureUrl(EPS)).toBe(true);
    expect(isEbayPictureUrl("http://i.ebayimg.com/x.jpg")).toBe(false);
    expect(isEbayPictureUrl("https://evil.com/i.ebayimg.com/x.jpg")).toBe(false);
    expect(isEbayPictureUrl("https://notebayimg.com/x.jpg")).toBe(false);
    expect(isEbayPictureUrl(`https://i.ebayimg.com/${"x".repeat(600)}`)).toBe(false);
  });

  it("reads eBay's answer; no expiry = assume two weeks", () => {
    expect(parseImageResponse({ imageUrl: EPS, expirationDate: "2027-01-10T00:00:00.000Z" }, NOW)).toEqual({ imageUrl: EPS, expiresAt: "2027-01-10T00:00:00.000Z" });
    expect(parseImageResponse({ imageUrl: EPS }, NOW)?.expiresAt).toBe(new Date(NOW + 14 * 86400_000).toISOString());
    expect(parseImageResponse({ imageUrl: "https://x.com/a.jpg" }, NOW)).toBeNull();
  });

  it("uploads to the Media API and reports eBay's errors", async () => {
    let seen: { path: string; ct: string; token: string } | null = null;
    const ok = await uploadPictureToEbay(Buffer.from("jpeg"), "a.jpg", {
      token: async () => "T",
      post: async (path, _b, ct, token) => ((seen = { path, ct, token }), { status: 201, raw: JSON.stringify({ imageUrl: EPS, expirationDate: "2027-01-10T00:00:00Z" }) }),
    });
    expect(ok).toMatchObject({ ok: true, image: { imageUrl: EPS } });
    expect(seen).toMatchObject({ path: MEDIA_CREATE_PATH, token: "T" });
    expect(seen!.ct).toMatch(/^multipart\/form-data; boundary=/);
    const bad = await uploadPictureToEbay(Buffer.from("jpeg"), "a.jpg", { token: async () => "T", post: async () => ({ status: 429, raw: JSON.stringify({ errors: [{ message: "Too many requests" }] }) }) });
    expect(bad).toEqual({ ok: false, status: 429, error: "Too many requests" });
    const big = await uploadPictureToEbay(Buffer.alloc(MAX_UPLOAD_BYTES + 1), "a.jpg", { token: async () => "T", post: async () => ({ status: 201, raw: "{}" }) });
    expect(big.ok).toBe(false);
  });

  it("only the seller's own photo paths are accepted", () => {
    expect(ownPhotoPath(`${USER}/bmxjkaqmo-76.jpg`, USER)).toBe(true);
    expect(ownPhotoPath(`11111111-2222-3333-4444-555555555555/a.jpg`, USER)).toBe(false);
    expect(ownPhotoPath(`${USER}/../x.jpg`, USER)).toBe(false);
    expect(ownPhotoPath(`${USER}/a.exe`, USER)).toBe(false);
  });

  it("is on unless EBAY_DIRECT_PHOTOS=0", () => {
    expect(directPhotosOn({})).toBe(true);
    expect(directPhotosOn({ EBAY_DIRECT_PHOTOS: "0" })).toBe(false);
  });

  it("uses an eBay copy only while it's fresh", async () => {
    const rows = [
      { path: `${USER}/fresh.jpg`, ebay_url: EPS, expires_at: new Date(NOW + 5 * 86400_000).toISOString() },
      { path: `${USER}/soon.jpg`, ebay_url: EPS, expires_at: new Date(NOW + EXPIRY_MARGIN_MS - 1).toISOString() },
      { path: `${USER}/bad.jpg`, ebay_url: "https://x.com/a.jpg", expires_at: new Date(NOW + 5 * 86400_000).toISOString() },
    ];
    const q = { select: () => q, eq: () => q, in: async () => ({ data: rows, error: null }) };
    const db = { from: () => q } as unknown as SupabaseClient;
    const m = await lookupEbayCopies(db, USER, rows.map((r) => r.path), NOW);
    expect([...m.keys()]).toEqual([`${USER}/fresh.jpg`]);
  });

  it("never mixes eBay's own pictures with our links (eBay error 20004): eBay copies only when every photo has one", async () => {
    const env = { SUPABASE_SERVICE_ROLE_KEY: "k", VERCEL_PROJECT_PRODUCTION_URL: "listflow-two.vercel.app" };
    const refs = [`/api/photos/${USER}/a.jpg`, `/api/photos/${USER}/b.jpg`];
    // One copy missing: both go as our short links.
    const some = await ebayPhotoUrls(refs, USER, { env, nowMs: NOW, copies: async () => new Map([[`${USER}/a.jpg`, EPS]]) });
    expect(some.every((u) => /^https:\/\/listflow-two\.vercel\.app\/api\/ep\//.test(u))).toBe(true);
    // Every photo has a copy: all eBay copies, same order.
    const all = await ebayPhotoUrls(refs, USER, { env, nowMs: NOW, copies: async () => new Map([[`${USER}/a.jpg`, EPS], [`${USER}/b.jpg`, EPS + "?b"]]) });
    expect(all).toEqual([EPS, EPS + "?b"]);
    // No app address: same rule, signed links for all.
    const noBase = await ebayPhotoUrls(refs, USER, { env: {}, nowMs: NOW, copies: async () => new Map([[`${USER}/a.jpg`, EPS]]), signer: async (p) => p.map((x) => `https://sb/${x}?token=t`) });
    expect(noBase).toEqual([`https://sb/${USER}/a.jpg?token=t`, `https://sb/${USER}/b.jpg?token=t`]);
  });
});
