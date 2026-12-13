import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { getServiceClient } from "@/lib/supabase-service";
import { addPhotoTraffic, directPhotosOn, MAX_UPLOAD_BYTES, ownPhotoPath, saveEbayCopy, uploadPictureToEbay } from "@/lib/ebay-photo-upload";

export const runtime = "nodejs";
export const maxDuration = 30;

// Photo storage plan (Dec 13, 2026): the browser sends each private photo
// here right after saving it, and this forwards the same bytes to eBay
// Picture Services (src/lib/ebay-photo-upload.ts). Listing then uses eBay's
// copy, so eBay never downloads the photo from the app's storage.
// ?path=<userId>/<file>.jpg names the photo already saved in photos-private.
// Never blocks anything: a failure here just means publish uses /api/ep.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!directPhotosOn()) return NextResponse.json({ skipped: "off" });
  const path = req.nextUrl.searchParams.get("path");
  if (!ownPhotoPath(path, auth.user.id)) return NextResponse.json({ error: "Not your photo." }, { status: 400 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "Photo too large." }, { status: 413 });
  const conn = await requireEbayConnection(auth);
  if (!conn) return NextResponse.json({ skipped: "not connected" });
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "Photo too large or empty." }, { status: 413 });
  try {
    const r = await ebayContext.run(conn, () => uploadPictureToEbay(bytes, path.split("/")[1]));
    if (!r.ok) {
      // 429 = eBay's call limit: the client stops sending for a while.
      return NextResponse.json({ error: r.error }, { status: r.status === 429 ? 429 : 502 });
    }
    const db = getServiceClient();
    await saveEbayCopy(db, auth.user.id, path, r.image);
    await addPhotoTraffic(db, "ebay_upload", bytes.length);
    return NextResponse.json({ ok: true, ebayUrl: r.image.imageUrl, expiresAt: r.image.expiresAt });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
