import { NextResponse } from "next/server";
import { parsePrivatePhotoRef, PRIVATE_BUCKET } from "@/lib/private-photos";
import { photoLinkSecret, verifyPhotoLink } from "@/lib/ebay-photo-links";
import { getServiceClient } from "@/lib/supabase-service";
import { addPhotoTraffic } from "@/lib/ebay-photo-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Short signed photo link for eBay (src/lib/ebay-photo-links.ts). Public on
// purpose (eBay has no session): the signature + expiry are the only way in,
// and only the one photo in the link is ever sent.
export async function GET(req: Request, { params }: { params: Promise<{ userId: string; file: string }> }) {
  const { userId, file } = await params;
  const ref = parsePrivatePhotoRef(`/api/photos/${userId}/${file}`);
  const secret = photoLinkSecret();
  const q = new URL(req.url).searchParams;
  if (!ref || !secret || !verifyPhotoLink(ref.path, q.get("x"), q.get("s"), secret)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const db = getServiceClient();
  const { data, error } = await db.storage.from(PRIVATE_BUCKET).download(ref.path);
  if (error || !data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const bytes = await data.arrayBuffer();
  // Download warning: every byte served here came out of Supabase storage.
  await addPhotoTraffic(db, "ebay_proxy", bytes.byteLength);
  const type = data.type && data.type.startsWith("image/") ? data.type : /\.png$/i.test(ref.path) ? "image/png" : "image/jpeg";
  return new NextResponse(bytes, {
    status: 200,
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
