import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/supabase-service", () => ({ getServiceClient: () => { throw new Error("no network in tests"); } }));
import { ebayPhotoLink, verifyPhotoLink, photoLinkBase, photoLinkSecret, pictureUrlProblem, EBAY_MAX_PICTURES, EBAY_PICTURE_URL_MAX, EBAY_PICTURE_URLS_TOTAL_MAX } from "./ebay-photo-links";
import { ebayPhotoUrls } from "./private-photos-server";

const USER = "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61";
const env = { SUPABASE_SERVICE_ROLE_KEY: "test-service-key", VERCEL_PROJECT_PRODUCTION_URL: "listflow-two.vercel.app" };
const now = Date.UTC(2026, 11, 12, 22, 0, 0);

describe("short photo links for eBay (Dec 12: error 20002 blocked 5 items)", () => {
  it("24 photos, eBay's maximum, fit eBay's link limits with room to spare", async () => {
    const refs = Array.from({ length: 30 }, (_, i) => `/api/photos/${USER}/bmxjkaqmo-${100 + i}.jpg`);
    const urls = await ebayPhotoUrls(refs, USER, { env, nowMs: now });
    expect(urls).toHaveLength(30);
    const sent = urls.slice(0, EBAY_MAX_PICTURES);
    expect(Math.max(...sent.map((u) => u.length))).toBeLessThan(EBAY_PICTURE_URL_MAX);
    expect(sent.reduce((n, u) => n + u.length, 0)).toBeLessThan(EBAY_PICTURE_URLS_TOTAL_MAX);
    expect(pictureUrlProblem(urls)).toBeNull();
    expect(urls[0]).toMatch(/^https:\/\/listflow-two\.vercel\.app\/api\/ep\/6c0e7bd3-[^?]+\.jpg\?x=[0-9a-z]+&s=[\w-]{22}$/);
  });
  it("a link only works for its own photo, until it expires", () => {
    const secret = photoLinkSecret(env)!;
    const path = `${USER}/a.jpg`;
    const u = new URL(ebayPhotoLink("https://x.app", path, 3600, secret, now));
    const x = u.searchParams.get("x"), s = u.searchParams.get("s");
    expect(verifyPhotoLink(path, x, s, secret, now)).toBe(true);
    expect(verifyPhotoLink(`${USER}/b.jpg`, x, s, secret, now)).toBe(false);
    expect(verifyPhotoLink(path, x, s, secret, now + 3601_000)).toBe(false);
    expect(verifyPhotoLink(path, x, "A".repeat(22), secret, now)).toBe(false);
    expect(verifyPhotoLink(path, x, s, photoLinkSecret({ SUPABASE_SERVICE_ROLE_KEY: "other" })!, now)).toBe(false);
  });
  it("another seller's photos are never linked; public URLs pass through", async () => {
    const urls = await ebayPhotoUrls([`/api/photos/11111111-2222-3333-4444-555555555555/x.jpg`, "https://cdn.example/p.jpg"], USER, { env, nowMs: now });
    expect(urls).toEqual(["https://cdn.example/p.jpg"]);
  });
  it("app address: NEXT_PUBLIC_APP_URL first, then the production domain; never http", () => {
    expect(photoLinkBase({ NEXT_PUBLIC_APP_URL: "https://app.example.com/", VERCEL_PROJECT_PRODUCTION_URL: "p.vercel.app" })).toBe("https://app.example.com");
    expect(photoLinkBase({ VERCEL_PROJECT_PRODUCTION_URL: "p.vercel.app" })).toBe("https://p.vercel.app");
    expect(photoLinkBase({ NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toBeNull();
    expect(photoLinkBase({})).toBeNull();
  });
  it("names the problem when links are too long", () => {
    expect(pictureUrlProblem(["x".repeat(501)])).toMatch(/Photo 1/);
    expect(pictureUrlProblem(Array(10).fill("x".repeat(420)))).toMatch(/together/);
  });
});
