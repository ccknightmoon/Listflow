import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { createCodedCoupon } from "@/lib/ebay-marketing";
import { buildCouponPromotion, makeCouponCode, parseRepeatCoupon, RECOMMENDED_COUPON, validCoupon, validCouponCode, type RepeatCoupon } from "@/lib/repeat-coupon";

export const runtime = "nodejs";

// Thank-you coupon on packing slips (speed_settings.repeatCoupon).
//   GET -> { coupon, recommended, canMarketing }
//   POST {percent, minSpend}            -> make it on eBay now (seller taps; nothing runs by itself)
//   POST {code, percent, minSpend, endDate, manual: true} -> use a code made in Seller Hub
//   DELETE -> stop printing it (doesn't end it on eBay)
async function readRaw(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }) {
  const { data } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  const raw = (data as { speed_settings?: unknown } | null)?.speed_settings;
  return (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
}
async function save(auth: { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } }, coupon: RepeatCoupon | null) {
  const raw = await readRaw(auth);
  const next = { ...raw };
  if (coupon) next.repeatCoupon = coupon; else delete next.repeatCoupon;
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: next }, { onConflict: "user_id" });
  return !error;
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  const raw = await readRaw(auth as never);
  return NextResponse.json({
    coupon: parseRepeatCoupon(raw.repeatCoupon),
    recommended: RECOMMENDED_COUPON,
    canMarketing: !!connection && hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const percent = typeof b?.percent === "number" ? b.percent : RECOMMENDED_COUPON.percent;
  const minSpend = typeof b?.minSpend === "number" ? b.minSpend : RECOMMENDED_COUPON.minSpend;
  const bad = validCoupon(percent, minSpend);
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });

  if (b?.manual === true) {
    const code = typeof b.code === "string" ? b.code.trim().toUpperCase() : "";
    if (!validCouponCode(code)) return NextResponse.json({ error: "Codes are 8-15 letters or numbers (up to two dashes), as in Seller Hub." }, { status: 400 });
    const end = typeof b.endDate === "string" && !Number.isNaN(Date.parse(b.endDate)) ? new Date(b.endDate) : null;
    if (!end || end.getTime() <= Date.now()) return NextResponse.json({ error: "Pick the coupon's end date." }, { status: 400 });
    const c: RepeatCoupon = { code, percent, minSpend, endDate: end.toISOString(), viaListflow: false };
    return (await save(auth as never, c)) ? NextResponse.json({ ok: true, coupon: c }) : NextResponse.json({ error: "Couldn't save." }, { status: 500 });
  }

  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first.", connect: true }, { status: 400 });
  if (!hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing)) return NextResponse.json({ error: "Needs eBay's marketing permission: tap “Reconnect eBay” in Settings → eBay.", reconnect: true }, { status: 400 });
  const existing = parseRepeatCoupon((await readRaw(auth as never)).repeatCoupon);
  if (existing) return NextResponse.json({ error: `Code ${existing.code} is already running.` }, { status: 409 });
  const code = makeCouponCode();
  const body = buildCouponPromotion({ code, percent, minSpend, start: new Date(Date.now() + 60_000) });
  const r = await ebayContext.run(connection, () => createCodedCoupon(body)).catch((e) => ({ ok: false, error: (e as Error).message }));
  if (!r.ok) return NextResponse.json({ error: `eBay didn't accept it: ${r.error}. Coupons need an eBay Store subscription. You can also make one in Seller Hub → Marketing → Discounts → Coded coupon (private) and type its code here.` }, { status: 502 });
  const c: RepeatCoupon = { code, percent, minSpend, endDate: body.endDate, viaListflow: true };
  await save(auth as never, c);
  return NextResponse.json({ ok: true, coupon: c });
}

export async function DELETE() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  return (await save(auth as never, null)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Couldn't save." }, { status: 500 });
}
