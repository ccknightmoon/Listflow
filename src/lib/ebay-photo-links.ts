// Short photo links for eBay (Dec 12, 2026).
//
// eBay refuses a listing (error 20002) when any picture URL is over 500
// characters or all of them together are over 3,975. Signed Supabase links
// carry a long token (~400 characters each), so 9-10 private photos broke
// the limit and 5 of Sel's items couldn't list. Instead eBay now gets a
// short link on our own site:
//     https://<app>/api/ep/<userId>/<file>.jpg?x=<expiry>&s=<signature>
// (~130 characters, so all 24 photos eBay allows fit with room to spare).
// The route checks the signature and expiry, then sends the photo itself.
// eBay copies the pictures when the listing is made, so a day is plenty.
import { createHmac, timingSafeEqual } from "node:crypto";

/** eBay's limits (Trading API error 20002). */
export const EBAY_PICTURE_URL_MAX = 500;
export const EBAY_PICTURE_URLS_TOTAL_MAX = 3975;
export const EBAY_MAX_PICTURES = 24;

const SIG_LEN = 22; // 132 bits of HMAC-SHA256

export function photoLinkSecret(env: Record<string, string | undefined> = process.env): string | null {
  const base = env.EBAY_PHOTO_LINK_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) return null;
  // Derived, so the service key itself is never what signs links.
  return createHmac("sha256", base).update("listflow-ebay-photo-links-v1").digest("base64url");
}

/** The app's public address eBay can reach (production domain, not a preview). */
export function photoLinkBase(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.NEXT_PUBLIC_APP_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  if (!raw) return null;
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    if (u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

function sign(path: string, exp: number, secret: string): string {
  return createHmac("sha256", secret).update(`${path}|${exp}`).digest("base64url").slice(0, SIG_LEN);
}

/** Short signed link for a private photo path ("userId/file.jpg"). */
export function ebayPhotoLink(base: string, path: string, ttlS: number, secret: string, nowMs = Date.now()): string {
  const exp = Math.floor(nowMs / 1000) + ttlS;
  return `${base}/api/ep/${path}?x=${exp.toString(36)}&s=${sign(path, exp, secret)}`;
}

/** True when the link's signature matches and it hasn't expired. */
export function verifyPhotoLink(path: string, x: string | null, s: string | null, secret: string, nowMs = Date.now()): boolean {
  if (!x || !s || !/^[0-9a-z]{1,10}$/.test(x) || s.length !== SIG_LEN) return false;
  const exp = parseInt(x, 36);
  if (!Number.isFinite(exp) || exp * 1000 < nowMs) return false;
  const want = Buffer.from(sign(path, exp, secret));
  const got = Buffer.from(s);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Does this set of picture URLs fit eBay's limits? (first 24 only: the rest are never sent) */
export function pictureUrlProblem(urls: string[]): string | null {
  const sent = urls.slice(0, EBAY_MAX_PICTURES);
  const long = sent.findIndex((u) => u.length > EBAY_PICTURE_URL_MAX);
  if (long >= 0) return `Photo ${long + 1}'s link is too long for eBay.`;
  const total = sent.reduce((n, u) => n + u.length, 0);
  if (total > EBAY_PICTURE_URLS_TOTAL_MAX) return "The photo links are too long for eBay together.";
  return null;
}
