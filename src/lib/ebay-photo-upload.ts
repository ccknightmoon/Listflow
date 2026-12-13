// Photos straight to eBay (photo storage plan, Dec 13, 2026). Server only.
//
// Before: a listing gave eBay short links to the app's own copies
// (/api/ep, src/lib/ebay-photo-links.ts) and eBay downloaded every photo
// from Supabase -- about two-thirds of the app's Supabase downloads
// (5 GB/month on the free plan, roughly 14 items a day).
//
// Now each private photo is sent to eBay Picture Services right after it's
// uploaded (the browser sends the same bytes to /api/photos/ebay-copy, which
// forwards them here), with eBay's Media API createImageFromFile (Trading's
// UploadSiteHostedPictures was shut down Sept 30, 2026). eBay answers with
// the picture's eBay URL and when it expires if no listing uses it. Publish
// then gives eBay its own URL, so nothing is downloaded from us. Anything
// without a fresh eBay copy (not sent yet, failed, expired, iPhone shortcut
// before this ran) still uses the /api/ep link, exactly as before.
//
// Verified against eBay's Media API spec (developer.ebay.com/develop/api/
// spec/media_api.json, Dec 13, 2026): POST https://apim.ebay.com/commerce/
// media/v1_beta/image/create_image_from_file, multipart/form-data with the
// file under the "image" key, scope sell.inventory (every connection has
// it), 201 Created with { imageUrl, maxDimensionImageUrl, expirationDate }.
import https from "node:https";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAccessToken } from "@/lib/ebay-oauth";
import { countEbayCall } from "@/lib/ebay-call-count";
import { EBAY_PICTURE_URL_MAX } from "@/lib/ebay-photo-links";

export const MEDIA_HOST = "apim.ebay.com";
export const MEDIA_CREATE_PATH = "/commerce/media/v1_beta/image/create_image_from_file";
/** Largest photo the app sends (listing photos are ~1 MB; Vercel caps bodies at 4.5 MB). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
/** Don't use an eBay copy that expires sooner than this (publish may be queued). */
export const EXPIRY_MARGIN_MS = 6 * 3600_000;
/** If eBay gives no expiry, assume this (eBay keeps unused pictures for a limited time). */
export const ASSUMED_LIFETIME_MS = 14 * 86400_000;

/** Off switch: EBAY_DIRECT_PHOTOS=0 in Vercel turns the whole thing off (on by default). */
export function directPhotosOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.EBAY_DIRECT_PHOTOS !== "0";
}

/** True for an https eBay picture link eBay will take in a listing. */
export function isEbayPictureUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > EBAY_PICTURE_URL_MAX) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && (x.hostname === "ebayimg.com" || x.hostname.endsWith(".ebayimg.com"));
  } catch {
    return false;
  }
}

/** One-file multipart body, field "image". */
export function buildImageMultipart(bytes: Buffer, fileName: string, contentType = "image/jpeg", boundary = `----listflow${randomBytes(12).toString("hex")}`): { body: Buffer; contentType: string } {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "photo.jpg";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${safeName}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf-8"
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf-8");
  return { body: Buffer.concat([head, bytes, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

export interface EbayImage {
  imageUrl: string;
  expiresAt: string;
}

/** eBay's ImageResponse -> what we keep (null if it isn't usable). */
export function parseImageResponse(data: unknown, nowMs = Date.now()): EbayImage | null {
  const d = (data ?? {}) as { imageUrl?: unknown; expirationDate?: unknown };
  if (!isEbayPictureUrl(d.imageUrl)) return null;
  const exp = typeof d.expirationDate === "string" ? Date.parse(d.expirationDate) : NaN;
  const expiresAt = new Date(Number.isFinite(exp) ? exp : nowMs + ASSUMED_LIFETIME_MS).toISOString();
  return { imageUrl: d.imageUrl, expiresAt };
}

export type UploadResult = { ok: true; image: EbayImage } | { ok: false; status: number; error: string };

type Poster = (path: string, body: Buffer, contentType: string, token: string) => Promise<{ status: number; raw: string }>;

const defaultPoster: Poster = (path, body, contentType, token) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: MEDIA_HOST,
        path,
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType, "Content-Length": body.length, Accept: "application/json" },
        timeout: 25_000,
      },
      (res) => {
        let raw = "";
        res.on("data", (c: Buffer) => { raw += c.toString(); });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, raw }));
      }
    );
    req.on("timeout", () => req.destroy(new Error("eBay picture upload timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });

/** Sends one photo to eBay Picture Services. Call inside ebayContext.run(...). */
export async function uploadPictureToEbay(bytes: Buffer, fileName: string, deps: { post?: Poster; token?: () => Promise<string>; nowMs?: number } = {}): Promise<UploadResult> {
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) return { ok: false, status: 413, error: "photo too large" };
  const token = await (deps.token ?? getAccessToken)();
  const { body, contentType } = buildImageMultipart(bytes, fileName, /\.png$/i.test(fileName) ? "image/png" : "image/jpeg");
  countEbayCall("Media.createImageFromFile");
  const r = await (deps.post ?? defaultPoster)(MEDIA_CREATE_PATH, body, contentType, token);
  let data: unknown = null;
  try { data = r.raw ? JSON.parse(r.raw) : null; } catch { /* not JSON */ }
  if (r.status !== 200 && r.status !== 201) {
    const msg = (data as { errors?: Array<{ message?: string }> } | null)?.errors?.[0]?.message ?? r.raw.slice(0, 200);
    return { ok: false, status: r.status, error: msg || `HTTP ${r.status}` };
  }
  const image = parseImageResponse(data, deps.nowMs);
  return image ? { ok: true, image } : { ok: false, status: 502, error: "eBay sent no usable picture link" };
}

/** Saves the eBay copy for one of the seller's private photo paths. */
export async function saveEbayCopy(db: SupabaseClient, userId: string, path: string, image: EbayImage): Promise<void> {
  await db.from("photo_ebay_copies").upsert(
    { user_id: userId, path, ebay_url: image.imageUrl, expires_at: image.expiresAt, created_at: new Date().toISOString() },
    { onConflict: "user_id,path" }
  );
}

/** Fresh eBay copies for these private paths ("userId/file.jpg"), by path. */
export async function lookupEbayCopies(db: SupabaseClient, userId: string, paths: string[], nowMs = Date.now()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths)];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await db
      .from("photo_ebay_copies")
      .select("path, ebay_url, expires_at")
      .eq("user_id", userId)
      .in("path", unique.slice(i, i + 100));
    if (error) return out; // table missing / hiccup: fall back to our links
    for (const r of (data ?? []) as Array<{ path: string; ebay_url: string; expires_at: string | null }>) {
      const exp = r.expires_at ? Date.parse(r.expires_at) : NaN;
      if (isEbayPictureUrl(r.ebay_url) && Number.isFinite(exp) && exp - nowMs > EXPIRY_MARGIN_MS) out.set(r.path, r.ebay_url);
    }
  }
  return out;
}

/** Valid private path inside this seller's own folder. */
export function ownPhotoPath(path: unknown, userId: string): path is string {
  if (typeof path !== "string") return false;
  const m = /^([0-9a-f-]{36})\/([A-Za-z0-9._-]{1,120}\.(?:jpe?g|png))$/i.exec(path);
  return !!m && m[1].toLowerCase() === userId.toLowerCase();
}

/** Running tally of photo bytes the app serves (download warning). Best effort. */
export async function addPhotoTraffic(db: SupabaseClient, kind: "ebay_proxy" | "ai" | "ebay_upload", bytes: number, files = 1): Promise<void> {
  try {
    await db.rpc("add_photo_traffic", { p_kind: kind, p_bytes: Math.max(0, Math.round(bytes)), p_files: files });
  } catch {
    /* ignore */
  }
}
