// Server only: reads one of the app's own stored photos (for eBay image search).
import { isOwnPhotoUrl } from "@/lib/analyze-core";
import { isPrivatePhotoRef } from "@/lib/private-photos";
import { externalPhotoUrls } from "@/lib/private-photos-server";

/** The link is used right away; it only has to outlive one download. */
const LINK_TTL_S = 600;

/** Fetches one of OUR stored photos as base64 (for eBay image search). */
export async function fetchOwnPhotoBase64(url: string, userId?: string): Promise<string | undefined> {
  if (isPrivatePhotoRef(url)) {
    if (!userId) return undefined;
    [url] = await externalPhotoUrls([url], LINK_TTL_S, userId);
    if (!url) return undefined;
  }
  if (!isOwnPhotoUrl(url)) return undefined;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return undefined;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > 4_000_000 ? undefined : buf.toString("base64");
}
