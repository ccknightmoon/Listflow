import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isAdmin } from "@/lib/ebay-modern/parity";
import { getServiceClient } from "@/lib/supabase-service";
import { readUsage, warningLines } from "@/lib/storage-usage";

export const runtime = "nodejs";

// Photo storage + download use against the free-plan limits (storage-usage.ts).
// App-wide numbers, so admins (ADMIN_USER_IDS) only; everyone else gets
// { hidden: true } and sees nothing.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  if (!isAdmin(auth.user.id) || !process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.json({ hidden: true });
  const r = await readUsage(getServiceClient()).catch(() => null);
  if (!r) return NextResponse.json({ hidden: true });
  return NextResponse.json({ ...r, warnings: warningLines(r) });
}
