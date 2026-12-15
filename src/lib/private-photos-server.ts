// Server side of private draft photos (see src/lib/private-photos.ts).
// Turns /api/photos/... links into short-lived signed Supabase URLs for the
// two outside services that must read the photos: OpenAI (analysis) and eBay
// (publish -- eBay copies the pictures when the listing is created).
import { getServiceClient } from "@/lib/supabase-service";
import { parsePrivatePhotoRef, PRIVATE_BUCKET } from "@/lib/private-photos";
import { ebayPhotoLink, photoLinkBase, photoLinkSecret } from "@/lib/ebay-photo-links";
import { addPhotoTraffic, directPhotosOn, lookupEbayCopies } from "@/lib/ebay-photo-upload";

/** Download warning estimate: OpenAI fetches each photo about twice per read (tag finder + main read). */
export const AI_FETCHES_PER_PHOTO = 2;
export const ESTIMATED_PHOTO_BYTES = 800_000;

export const OPENAI_URL_TTL_S = 60 * 60; // an hour covers retries/backoff
export const EBAY_URL_TTL_S = 24 * 60 * 60; // eBay fetches at publish; a day is plenty

type Signer = (paths: string[], ttlS: number) => Promise<Array<string | null>>;

const defaultSigner: Signer = async (paths, ttlS) => {
  const { data, error } = await getServiceClient().storage.from(PRIVATE_BUCKET).createSignedUrls(paths, ttlS);
  if (error) throw new Error(`Couldn't sign photo links: ${error.message}`);
  return paths.map((p) => data?.find((d) => d.path === p)?.signedUrl ?? null);
};

/**
 * Same list, with every private link replaced by a signed URL (public URLs
 * and anything else pass through). A private link that can't be signed is
 * dropped rather than sent unreadable. Only links in `onlyUserId`'s folder
 * are signed when given.
 */
export async function externalPhotoUrls(urls: string[], ttlS: number, onlyUserId?: string, signer: Signer = defaultSigner): Promise<string[]> {
  const refs = urls.map((u) => parsePrivatePhotoRef(u));
  const paths = refs.filter((r): r is { userId: string; path: string } => !!r && (!onlyUserId || r.userId === onlyUserId.toLowerCase())).map((r) => r.path);
  if (paths.length === 0) return urls.filter((_, i) => !refs[i]);
  const signed = await signer([...new Set(paths)], ttlS);
  const byPath = new Map([...new Set(paths)].map((p, i) => [p, signed[i]]));
  const out: string[] = [];
  urls.forEach((u, i) => {
    const r = refs[i];
    if (!r) out.push(u);
    else if (!onlyUserId || r.userId === onlyUserId.toLowerCase()) {
      const s = byPath.get(r.path);
      if (s) out.push(s);
    }
  });
  return out;
}

/** Analysis images with private links swapped for signed URLs (this seller's own only). */
export async function resolveImagesForOpenAI<T extends { url?: string }>(images: T[], userId: string, signer?: Signer): Promise<T[]> {
  if (!images.some((img) => parsePrivatePhotoRef(img.url))) return images;
  const n = images.filter((img) => parsePrivatePhotoRef(img.url)).length;
  if (!signer && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    void addPhotoTraffic(getServiceClient(), "ai", n * AI_FETCHES_PER_PHOTO * ESTIMATED_PHOTO_BYTES, n);
  }
  const out: T[] = [];
  for (const img of images) {
    if (!parsePrivatePhotoRef(img.url)) { out.push(img); continue; }
    const [signed] = await externalPhotoUrls([img.url as string], OPENAI_URL_TTL_S, userId, signer);
    // Unsignable / someone else's link: keep any inline data, drop the link.
    if (signed) out.push({ ...img, url: signed });
    else if ((img as { data?: string }).data) out.push({ ...img, url: undefined });
  }
  return out;
}

type CopyLookup = (userId: string, paths: string[]) => Promise<Map<string, string>>;

const defaultCopyLookup: CopyLookup = async (userId, paths) => {
  if (!directPhotosOn() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return new Map();
  try {
    return await lookupEbayCopies(getServiceClient(), userId, paths);
  } catch {
    return new Map();
  }
};

/**
 * Photo links for eBay. A private photo already sent to eBay Picture
 * Services (src/lib/ebay-photo-upload.ts, photo storage plan Dec 13, 2026)
 * uses eBay's own copy, so eBay downloads nothing from us. Any other private
 * photo becomes a SHORT signed link on our own site (src/lib/ebay-photo-links.ts),
 * so any photo count up to eBay's 24 stays under eBay's link-length limits
 * (error 20002). Falls back to signed Supabase URLs only when the app's
 * address or secret isn't known.
 */
export async function ebayPhotoUrls(urls: string[], userId: string, opts: { env?: Record<string, string | undefined>; signer?: Signer; nowMs?: number; copies?: CopyLookup } = {}): Promise<string[]> {
  const me = userId.toLowerCase();
  const mine = urls.map((u) => parsePrivatePhotoRef(u)).filter((r): r is { userId: string; path: string } => !!r && r.userId === me);
  const found = mine.length ? await (opts.copies ?? defaultCopyLookup)(userId, mine.map((r) => r.path)) : new Map<string, string>();
  // eBay refuses a listing that mixes its own pictures with pictures on
  // another site (error 20004, Sel Dec 15). Use eBay's copies only when
  // EVERY private photo has one; otherwise every photo goes as our own link.
  const copies = mine.every((r) => found.has(r.path)) ? found : new Map<string, string>();
  const base = photoLinkBase(opts.env);
  const secret = photoLinkSecret(opts.env);
  if (!base || !secret) {
    // Rare (no app address/secret): eBay copies where we have them, signed
    // Supabase links for the rest, in the original order.
    const out: string[] = [];
    for (const u of urls) {
      const r = parsePrivatePhotoRef(u);
      const c = r && r.userId === me ? copies.get(r.path) : undefined;
      if (c) out.push(c);
      else out.push(...(await externalPhotoUrls([u], EBAY_URL_TTL_S, userId, opts.signer)));
    }
    return out;
  }
  const out: string[] = [];
  for (const u of urls) {
    const r = parsePrivatePhotoRef(u);
    if (!r) out.push(u);
    else if (r.userId === me) out.push(copies.get(r.path) ?? ebayPhotoLink(base, r.path, EBAY_URL_TTL_S, secret, opts.nowMs));
  }
  return out;
}

/**
 * Private photos whose stored file is empty or missing (Dec 14, 2026: a weak
 * phone signal left 0-byte files, and OpenAI then refused the whole request
 * with "File downloaded contains no data"). One storage list per batch
 * prefix (`<folder>/<batch>-<n>.jpg`). Fails open: any storage error = none.
 */
export async function emptyPrivatePhotos(urls: string[], userId: string, lister?: (folder: string, prefix: string) => Promise<Map<string, number> | null>): Promise<Set<string>> {
  const list = lister ?? (async (folder: string, prefix: string) => {
    const { data, error } = await getServiceClient().storage.from(PRIVATE_BUCKET).list(folder, { search: prefix, limit: 1000 });
    if (error || !data) return null;
    return new Map(data.map((o) => [o.name, Number((o.metadata as { size?: unknown } | null)?.size ?? -1)]));
  });
  const me = userId.toLowerCase();
  const groups = new Map<string, { folder: string; prefix: string; items: { url: string; name: string }[] }>();
  for (const url of urls) {
    const ref = parsePrivatePhotoRef(url);
    if (!ref || ref.userId !== me) continue;
    const slash = ref.path.lastIndexOf("/");
    const folder = slash >= 0 ? ref.path.slice(0, slash) : "";
    const name = ref.path.slice(slash + 1);
    const dash = name.lastIndexOf("-");
    const prefix = dash > 0 ? name.slice(0, dash + 1) : name;
    const key = `${folder}/${prefix}`;
    if (!groups.has(key)) groups.set(key, { folder, prefix, items: [] });
    groups.get(key)!.items.push({ url, name });
  }
  const out = new Set<string>();
  for (const g of groups.values()) {
    const sizes = await list(g.folder, g.prefix).catch(() => null);
    if (!sizes) continue;
    for (const it of g.items) {
      const size = sizes.get(it.name);
      if (size === undefined || size === 0) out.add(it.url);
    }
  }
  return out;
}
