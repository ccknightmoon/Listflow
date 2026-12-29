// Server side of the iPhone photo app. Its requests carry the seller's own
// sign-in as "Authorization: Bearer <token>" (no cookie), checked here.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getServiceClient } from "@/lib/supabase-service";
import { PRIVATE_BUCKET } from "@/lib/private-photos";
import { arrivedPhotos, photoGroupPrefix } from "@/lib/phone-app";

export function authClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function phoneUser(req: NextRequest): Promise<{ id: string } | NextResponse> {
  const token = /^Bearer\s+([\w.-]{20,4096})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const user = token ? (await authClient().auth.getUser(token)).data.user : null;
  if (!user) return NextResponse.json({ error: "Please sign in again.", signIn: true }, { status: 401 });
  const { data } = await getServiceClient().from("app_settings").select("deletion_requested_at").eq("user_id", user.id).maybeSingle();
  if (data?.deletion_requested_at) return NextResponse.json({ error: "This account is set to be deleted. Open Listflow to reactivate it." }, { status: 403 });
  return { id: user.id };
}

/** Which photos of a phone batch are in storage. Throws when storage can't be read. */
export async function phoneArrived(db: SupabaseClient, userId: string, batchId: string, count: number, test: boolean) {
  const { data, error } = await db.storage.from(PRIVATE_BUCKET).list(userId, { search: photoGroupPrefix(batchId, test), limit: 1000 });
  if (error) throw new Error(error.message);
  return arrivedPhotos((data ?? []).map((o) => ({ name: o.name, size: Number((o.metadata as { size?: unknown } | null)?.size ?? 0), at: Date.parse(o.created_at ?? "") || 0 })), batchId, count, test);
}
