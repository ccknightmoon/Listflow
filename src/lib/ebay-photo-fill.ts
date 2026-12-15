// Every photo eBay-hosted at publish (Dec 15, 2026).
//
// Sel listed a jacket from Listflow with all its photos as our own links
// (no eBay copies had been made on the weak signal), then edited it in the
// eBay app: the app saves the photos it touches on eBay's own picture
// service, and the listing then mixed both kinds -> error 20004, so the edit
// couldn't be saved. If every photo is on eBay's service from the start, the
// eBay app can edit the listing freely.
//
// Before publishing, the photos with no fresh eBay copy are sent to eBay
// (Media API) from the server. Best effort: any failure leaves the old
// behaviour (all our own links), never blocks the listing.
// Call inside ebayContext.run(...).
import { parsePrivatePhotoRef, PRIVATE_BUCKET } from "@/lib/private-photos";
import { getServiceClient } from "@/lib/supabase-service";
import { addPhotoTraffic, directPhotosOn, lookupEbayCopies, MAX_UPLOAD_BYTES, saveEbayCopy, uploadPictureToEbay, type EbayImage, type UploadResult } from "@/lib/ebay-photo-upload";

export const FILL_CONCURRENCY = 4;
/** Stop starting new uploads after this long; publish must not wait forever. */
export const FILL_BUDGET_MS = 30_000;

export interface FillDeps {
  missing: (paths: string[]) => Promise<string[]>;
  download: (path: string) => Promise<Buffer | null>;
  upload: (bytes: Buffer, fileName: string) => Promise<UploadResult>;
  save: (path: string, image: EbayImage, bytes: number) => Promise<void>;
  now?: () => number;
}

export interface FillResult { tried: number; sent: number; failed: number }

/** Sends the seller's private photos that have no eBay copy yet. */
export async function fillEbayCopies(urls: string[], userId: string, deps: FillDeps): Promise<FillResult> {
  const me = userId.toLowerCase();
  const paths = [...new Set(urls.map((u) => parsePrivatePhotoRef(u)).filter((r): r is { userId: string; path: string } => !!r && r.userId === me).map((r) => r.path))];
  if (!paths.length) return { tried: 0, sent: 0, failed: 0 };
  const todo = await deps.missing(paths);
  const now = deps.now ?? Date.now;
  const start = now();
  let next = 0;
  let sent = 0;
  let failed = 0;
  let stop = false;
  const worker = async () => {
    while (!stop && next < todo.length) {
      if (now() - start > FILL_BUDGET_MS) { stop = true; break; }
      const path = todo[next++];
      try {
        const bytes = await deps.download(path);
        if (!bytes || bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) { failed++; stop = true; continue; }
        const r = await deps.upload(bytes, path.split("/").pop() ?? "photo.jpg");
        if (!r.ok) { failed++; stop = true; continue; } // one failure = the set can't be all-eBay; don't spend more calls
        await deps.save(path, r.image, bytes.length);
        sent++;
      } catch {
        failed++;
        stop = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(FILL_CONCURRENCY, todo.length) }, worker));
  return { tried: todo.length, sent, failed };
}

/** Real deps: Supabase storage + photo_ebay_copies + eBay Media API. */
export function defaultFillDeps(userId: string): FillDeps | null {
  if (!directPhotosOn() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const db = getServiceClient();
  return {
    missing: async (paths) => {
      const have = await lookupEbayCopies(db, userId, paths);
      return paths.filter((p) => !have.has(p));
    },
    download: async (path) => {
      const { data, error } = await db.storage.from(PRIVATE_BUCKET).download(path);
      if (error || !data) return null;
      return Buffer.from(await data.arrayBuffer());
    },
    upload: (bytes, name) => uploadPictureToEbay(bytes, name),
    save: async (path, image, bytes) => {
      await saveEbayCopy(db, userId, path, image);
      await addPhotoTraffic(db, "ebay_upload", bytes).catch(() => {});
    },
  };
}
