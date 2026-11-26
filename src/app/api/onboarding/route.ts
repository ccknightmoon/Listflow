import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { onboardingComplete, onboardingSteps } from "@/lib/onboarding";

export const runtime = "nodejs";

// First-run checklist status (database only; no eBay calls).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { supabase, user } = auth;
  const [conn, drafts, listed, settings] = await Promise.all([
    supabase.from("ebay_connections").select("shipping_calculated_policy_id, return_policy_id").eq("user_id", user.id).maybeSingle(),
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", user.id).not("ebay_listing_id", "is", null),
    supabase.from("app_settings").select("store_intro_enabled").eq("user_id", user.id).maybeSingle(),
  ]);
  const steps = onboardingSteps({
    ebayConnected: !!conn.data,
    policiesPicked: !!(conn.data?.shipping_calculated_policy_id && conn.data?.return_policy_id),
    draftCount: drafts.count ?? 0,
    listedCount: listed.count ?? 0,
    storeIntroSet: settings.error ? true : settings.data?.store_intro_enabled === true,
  });
  return NextResponse.json({ steps, complete: onboardingComplete(steps) });
}
