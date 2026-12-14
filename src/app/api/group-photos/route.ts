import { imageListError } from "@/lib/input-validation";
import { withStepTiming } from "@/lib/step-timing";
import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { checkAndConsumeAiUsage, AI_USAGE_LIMIT_MESSAGE } from "@/lib/ai-usage";
import { groupPhotosCore, lookSplitCore, type GroupImagePart } from "@/lib/group-photos-core";

export const runtime = "nodejs";


export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const gated = await planGate(auth.user.id, "ai");
  if (gated) return gated;

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  let body: { images?: { data: string; mediaType: string }[]; mode?: string; context?: number };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const images = body.images ?? [];
  const badImages = imageListError(images, 60);
  if (badImages && images.length > 0) return NextResponse.json({ error: badImages }, { status: 400 });

  if (images.length === 0) {
    return NextResponse.json(
      { error: "At least one image is required." },
      { status: 400 }
    );
  }

  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.message || AI_USAGE_LIMIT_MESSAGE }, { status: 429 });
  }

  // Standard (not "low") detail — grouping decisions and the downstream
  // analysis both depend on being able to actually read tags/measurements
  // in these photos, and low-detail tiles make that materially worse. This
  // is the bulk path, so getting it right here matters more, not less.
  const parts: GroupImagePart[] = images.map((img) => ({
    type: "image_url",
    image_url: { url: `data:${img.mediaType};base64,${img.data}` },
  }));

  if (body.mode === "look") {
    // Split by look (no SKU photos in this stretch): per-photo answers.
    const context = Number.isInteger(body.context) ? Math.max(0, Math.min(Number(body.context), 5)) : 0;
    try {
      const look = await withStepTiming(auth.supabase, auth.user.id, "grouping", () => lookSplitCore(apiKey, parts, context), () => ({ photos: parts.length, look: true }));
      return NextResponse.json(look);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  }

  try {
    // Step timing (App health): AI grouping, per batch.
    const grouped = await withStepTiming(auth.supabase, auth.user.id, "grouping", () => groupPhotosCore(apiKey, parts), () => ({ photos: parts.length }));
    return NextResponse.json(grouped);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
