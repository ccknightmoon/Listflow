import { createBrowserClient } from "@supabase/ssr";
import { isAlreadyExists, photoFileName } from "@/lib/photo-pipeline";
import { privatePhotosEnabled, privatePhotoRef, PRIVATE_BUCKET } from "@/lib/private-photos";
import { StorageClient } from "@supabase/storage-js";
import { LONE_UPLOAD_TIMEOUT_MS, PHOTO_UPLOAD_TIMEOUT_MS, timedAuthFetch } from "@/lib/upload-timeout";

// Uses the same cookie-based browser client as login/BottomNav (not the bare
// anon singleton from "./supabase") so the upload actually carries the
// signed-in user's session — required now that the "photos" bucket's INSERT
// policy requires the `authenticated` role instead of `anon`.
const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
);

// Photo uploads go through their own Storage client whose requests give up
// after PHOTO_UPLOAD_TIMEOUT_MS (src/lib/upload-timeout.ts). The shared
// browser client is a singleton, so it can't be given its own fetch, and
// supabase-js uploads take no abort signal.
const uploadStorage = new StorageClient(
  `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1`,
  { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
  timedAuthFetch(
    (input, init) => fetch(input, init),
    async () => (await supabase.auth.getSession()).data.session?.access_token,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    () => (photoUploadsActive <= 1 ? LONE_UPLOAD_TIMEOUT_MS : PHOTO_UPLOAD_TIMEOUT_MS),
  ),
);

// A batch-upload session can call uploadThumbnail() 100+ times (several
// photos per item, times 40+ items), and it used to call
// supabase.auth.getUser() fresh every single time -- a real network round
// trip to Supabase's Auth server to revalidate the JWT, not a local read.
// The signed-in user can't change mid-session without a hard navigation
// (every sign-out in this app does `window.location.href = "/login"`,
// which resets all in-memory JS state including this cache), so it's safe
// to resolve it once and reuse it for the rest of the page's life. The
// in-flight promise is cached too (not just the resolved id) so the first
// wave of concurrent uploads in a batch don't all fire their own redundant
// getUser() call before the first one resolves.
let cachedUserIdPromise: Promise<string> | null = null;

function getCachedUserId(): Promise<string> {
  if (!cachedUserIdPromise) {
    cachedUserIdPromise = supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) {
        cachedUserIdPromise = null; // don't cache a failure -- a later call may succeed
        throw new Error("Not signed in.");
      }
      return user.id;
    });
  }
  return cachedUserIdPromise;
}

/** Data URL -> Blob (no fetch(): more reliable on Safari). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(",");
  const mimeMatch = header.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Uploads one photo. Accepts a data URL (older callers) or a Blob (Batch
 * upload since the speed plan: photos stay binary, never a base64 copy).
 * `opts.key` = a stable name for retries of the same photo.
 */
// Hold (Dec 14, 2026): while "Split by look" sends its photos, new photo
// uploads and eBay copies wait, so a weak phone signal goes to the split
// first. Released by the caller, or by itself after HOLD_MAX_MS.
const HOLD_MAX_MS = 3 * 60 * 1000;
let uploadHolds = 0;
let holdWaiters: Array<() => void> = [];
function releaseHoldWaiters(): void {
  if (uploadHolds > 0) return;
  const w = holdWaiters;
  holdWaiters = [];
  w.forEach((f) => f());
  scheduleEbayCopies();
}
/** Pauses new photo uploads until the returned function is called (or `maxMs` passes). */
export function holdPhotoUploads(maxMs = HOLD_MAX_MS): () => void {
  uploadHolds++;
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    uploadHolds--;
    releaseHoldWaiters();
  };
  if (typeof setTimeout === "function") setTimeout(release, maxMs);
  return release;
}
/** Resolves once no hold is on. */
export function whenUploadsAllowed(): Promise<void> {
  if (uploadHolds <= 0) return Promise.resolve();
  return new Promise((resolve) => holdWaiters.push(resolve));
}

export async function uploadThumbnail(src: string | Blob, opts: { key?: string } = {}): Promise<string> {
  await whenUploadsAllowed();
  const blob = typeof src === "string" ? dataUrlToBlob(src) : src;
  // Dec 14, 2026: a phone photo whose data was lost (weak signal, iPhone
  // dropping it) uploaded as an EMPTY file and broke the AI later. Never
  // store one: the caller keeps the photo as "not uploaded" and retries.
  if (!blob || blob.size === 0) throw new Error("This photo's data is empty. It will be tried again.");
  const stable = !!opts.key && /^[A-Za-z0-9_-]{6,80}$/.test(opts.key);

  // Photos live under a per-user folder (storage RLS requires the first
  // path segment to equal the caller's auth.uid()) so each user's uploads
  // are isolated the same way their drafts are -- see the multi-tenant
  // isolation migration.
  const userId = await getCachedUserId();
  const filename = photoFileName(userId, opts.key);

  // Private draft photos (off unless NEXT_PUBLIC_PRIVATE_DRAFT_PHOTOS=1 and
  // migration 033 is applied): see src/lib/private-photos.ts.
  if (privatePhotosEnabled()) {
    photoUploadsActive++;
    let pErr: { message: string } | null = null;
    try {
      ({ error: pErr } = await uploadStorage
        .from(PRIVATE_BUCKET)
        .upload(filename, blob, { contentType: "image/jpeg", upsert: false }));
    } finally {
      photoUploadsActive--;
      lastPhotoUploadAt = Date.now();
      scheduleEbayCopies();
    }
    if (pErr && !(stable && isAlreadyExists(pErr.message))) throw new Error(pErr.message);
    // Photo storage plan: also hand the same bytes to eBay now, so a listing
    // uses eBay's copy instead of eBay downloading ours. Never awaited.
    sendCopyToEbay(filename, blob);
    return privatePhotoRef(filename);
  }

  const { error } = await uploadStorage
    .from("photos")
    .upload(filename, blob, { contentType: "image/jpeg", upsert: false });

  if (error && !(stable && isAlreadyExists(error.message))) throw new Error(error.message);

  const { data } = supabase.storage.from("photos").getPublicUrl(filename);
  return data.publicUrl;
}

// ---------------------------------------------------------------------------
// Photos straight to eBay (Dec 13, 2026; src/lib/ebay-photo-upload.ts).
// A small background queue: 3 at a time, so a 500-photo batch doesn't open
// hundreds of requests at once. Stops for this page if eBay isn't connected,
// the feature is off, or eBay says "too many calls" (then publish just uses
// the app's own short links, as before). Failures never reach the seller.
// Dec 13 (Sel's first batch): the copies shared the phone's upload with the
// batch's own photos and slowed them to ~77 s a photo. Now they wait until
// no photo has been uploading for a few seconds, and go one at a time.
const EBAY_COPY_CONCURRENCY = 1;
const EBAY_COPY_QUIET_MS = 4000;
let photoUploadsActive = 0;
let lastPhotoUploadAt = 0;
let ebayCopyTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleEbayCopies(): void {
  if (ebayCopyTimer || typeof setTimeout !== "function") return;
  ebayCopyTimer = setTimeout(() => {
    ebayCopyTimer = null;
    pumpEbayCopies();
  }, EBAY_COPY_QUIET_MS);
}

/** True while the batch's own photos are still going up (copies wait). */
function photoUploadsBusy(): boolean {
  return uploadHolds > 0 || photoUploadsActive > 0 || Date.now() - lastPhotoUploadAt < EBAY_COPY_QUIET_MS;
}
const ebayCopyQueue: Array<{ path: string; blob: Blob }> = [];
let ebayCopyActive = 0;
let ebayCopyStopped = false;
const ebayCopySent = new Set<string>();

export function sendCopyToEbay(path: string, blob: Blob): void {
  if (ebayCopyStopped || ebayCopySent.has(path) || typeof fetch !== "function") return;
  ebayCopySent.add(path);
  ebayCopyQueue.push({ path, blob });
  pumpEbayCopies();
}

function pumpEbayCopies(): void {
  if (photoUploadsBusy()) {
    if (ebayCopyQueue.length && !ebayCopyStopped) scheduleEbayCopies();
    return;
  }
  while (!ebayCopyStopped && ebayCopyActive < EBAY_COPY_CONCURRENCY && ebayCopyQueue.length) {
    const job = ebayCopyQueue.shift()!;
    ebayCopyActive++;
    void fetch(`/api/ebay/photo-copy?path=${encodeURIComponent(job.path)}`, {
      method: "POST",
      headers: { "Content-Type": job.blob.type || "image/jpeg" },
      body: job.blob,
    })
      .then(async (res) => {
        if (res.status === 429) { ebayCopyStopped = true; return; }
        const data = (await res.json().catch(() => null)) as { skipped?: string } | null;
        if (data?.skipped) ebayCopyStopped = true; // "off" / "not connected"
      })
      .catch(() => { ebayCopySent.delete(job.path); })
      .finally(() => {
        ebayCopyActive--;
        if (ebayCopyStopped) ebayCopyQueue.length = 0;
        pumpEbayCopies();
      });
  }
}
