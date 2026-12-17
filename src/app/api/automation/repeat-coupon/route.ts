import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { createCodedCoupon, endCodedCoupon, findCouponPromotionId } from "@/lib/ebay-marketing";
import { photoLinkBase } from "@/lib/ebay-photo-links";
import {
  buildCouponPromotion, cleanCouponCode, COUPON_IMAGE_PATH, COUPON_MAX_OFF, COUPON_MINS, COUPON_MONTHS, COUPON_PERCENTS, couponStatus,
  makeCouponCode, monthsToDays, RECOMMENDED_COUPON, validCoupon, validMonths, type RepeatCoupon,
} from "@/lib/repeat-coupon";

export const runtime = "nodejs";

// Thank-you coupon (speed_settings.repeatCoupon), printed on thank-you cards
// and packing slips. Managed on Settings → Shipping & storage → Thank-you card.
//   GET -> { coupon (only when it should print), saved, state, daysLeft, recommended, options, connected, canMarketing }
//   POST {percent, minSpend, months, code?, replace?} -> make it on eBay now (seller taps; nothing runs by itself)
//   POST {code, percent, minSpend, endDate, manual: true} -> use a code made in Seller Hub
//   DELETE ?end=1 -> end it on eBay too (made by Listflow), then stop printing; no param = stop printing only
type Auth = { supabase: import("@supabase/supabase-js").SupabaseClient; user: { id: string } };

async function readRaw(auth: Auth) {
  const { data } = await auth.supabase.from("app_settings").select("speed_settings").eq("user_id", auth.user.id).maybeSingle();
  const raw = (data as { speed_settings?: unknown } | null)?.speed_settings;
  return (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
}
async function save(auth: Auth, coupon: RepeatCoupon | null) {
  const raw = await readRaw(auth);
  const next = { ...raw };
  if (coupon) next.repeatCoupon = coupon; else delete next.repeatCoupon;
  const { error } = await auth.supabase.from("app_settings").upsert({ user_id: auth.user.id, speed_settings: next }, { onConflict: "user_id" });
  return !error;
}

function friendlyEbayError(error: string | undefined, ids: number[] = []): string {
  const e = (error ?? "").toLowerCase();
  if (ids.includes(345145) || /already exist/.test(e)) return "That code is already used on eBay. Pick another one.";
  if (/store|subscri/.test(e)) return "eBay only lets sellers with an eBay Store make coupon codes.";
  if (/token|auth|scope|permission/.test(e)) return "eBay needs you to reconnect: Settings → eBay → Reconnect eBay.";
  return "eBay didn't accept the coupon. Try again in a minute.";
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  const raw = await readRaw(auth as never);
  const st = couponStatus(raw.repeatCoupon);
  return NextResponse.json({
    coupon: st.printable ? st.coupon : null,
    saved: st.coupon,
    state: st.state,
    daysLeft: st.daysLeft,
    recommended: RECOMMENDED_COUPON,
    options: { percents: COUPON_PERCENTS, mins: COUPON_MINS, months: COUPON_MONTHS, maxOff: COUPON_MAX_OFF },
    connected: !!connection,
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
    const code = cleanCouponCode(b.code);
    if (!code) return NextResponse.json({ error: "Codes are 8-15 letters or numbers (up to two dashes), as in Seller Hub." }, { status: 400 });
    const end = typeof b.endDate === "string" && !Number.isNaN(Date.parse(b.endDate)) ? new Date(b.endDate) : null;
    if (!end || end.getTime() <= Date.now()) return NextResponse.json({ error: "Pick the coupon's end date." }, { status: 400 });
    const c: RepeatCoupon = { code, percent, minSpend, endDate: end.toISOString(), viaListflow: false };
    return (await save(auth as never, c)) ? NextResponse.json({ ok: true, coupon: c }) : NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  }

  const months = b?.months === undefined ? RECOMMENDED_COUPON.days / 30 : b.months;
  if (!validMonths(months)) return NextResponse.json({ error: "Pick how long it lasts (1-12 months)." }, { status: 400 });
  let own: string | null = null;
  if (typeof b?.code === "string" && b.code.trim()) {
    own = cleanCouponCode(b.code);
    if (!own) return NextResponse.json({ error: "Codes are 8-15 letters or numbers, with up to two dashes (like FUNKY-THANKS)." }, { status: 400 });
  }

  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "Connect eBay first: Settings → eBay.", connect: true }, { status: 400 });
  if (!hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.marketing)) return NextResponse.json({ error: "eBay needs one more permission: Settings → eBay → Reconnect eBay.", reconnect: true }, { status: 400 });
  const existing = couponStatus((await readRaw(auth as never)).repeatCoupon);
  if (existing.state === "active" && b?.replace !== true) return NextResponse.json({ error: `Code ${existing.coupon!.code} is already running.` }, { status: 409 });
  const base = photoLinkBase();
  if (!base) return NextResponse.json({ error: "Listflow's web address isn't set, so eBay can't get the coupon picture." }, { status: 500 });

  const imageUrl = `${base}${COUPON_IMAGE_PATH}`;
  const days = monthsToDays(months);
  let code = own ?? makeCouponCode();
  let body = buildCouponPromotion({ code, percent, minSpend, start: new Date(Date.now() + 60_000), days, imageUrl });
  let r = await ebayContext.run(connection, () => createCodedCoupon(body)).catch((e) => ({ ok: false as const, error: (e as Error).message, errorIds: [] as number[], promotionId: null }));
  // An auto code that happens to exist on eBay already: one more try with a new one.
  if (!r.ok && !own && (r.errorIds?.includes(345145) || /already exist/i.test(r.error ?? ""))) {
    code = makeCouponCode();
    body = buildCouponPromotion({ code, percent, minSpend, start: new Date(Date.now() + 60_000), days, imageUrl });
    r = await ebayContext.run(connection, () => createCodedCoupon(body)).catch((e) => ({ ok: false as const, error: (e as Error).message, errorIds: [] as number[], promotionId: null }));
  }
  if (!r.ok) {
    console.error("[repeat-coupon] eBay refused the coupon:", r.error);
    return NextResponse.json({ error: friendlyEbayError(r.error, r.errorIds), detail: r.error }, { status: 502 });
  }
  const promotionId = r.promotionId ?? (await ebayContext.run(connection, () => findCouponPromotionId(code)).catch(() => null));
  const c: RepeatCoupon = { code, percent, minSpend, endDate: body.endDate, viaListflow: true, maxOff: COUPON_MAX_OFF, ...(promotionId ? { promotionId } : {}) };
  if (!(await save(auth as never, c))) {
    // Live on eBay but not remembered: say so plainly so the code isn't lost.
    return NextResponse.json({ error: `The code ${code} was made on eBay, but Listflow couldn't save it. Tap "I made one in Seller Hub" and type ${code} to use it.`, coupon: c }, { status: 500 });
  }
  return NextResponse.json({ ok: true, coupon: c });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const endOnEbay = req.nextUrl.searchParams.get("end") === "1";
  const st = couponStatus((await readRaw(auth as never)).repeatCoupon);
  let how: "deleted" | "paused" | null = null;
  if (endOnEbay && st.coupon?.viaListflow && st.state !== "expired") {
    const connection = await requireEbayConnection(auth);
    if (!connection) return NextResponse.json({ error: "Connect eBay first: Settings → eBay." }, { status: 400 });
    const id = st.coupon.promotionId ?? (await ebayContext.run(connection, () => findCouponPromotionId(st.coupon!.code)).catch(() => null));
    if (!id) return NextResponse.json({ error: `Couldn't find ${st.coupon.code} on eBay. End it in Seller Hub → Marketing → Discounts.` }, { status: 502 });
    const r = await ebayContext.run(connection, () => endCodedCoupon(id)).catch((e) => ({ ok: false as const, error: (e as Error).message, how: undefined }));
    if (!r.ok) {
      console.error("[repeat-coupon] end failed:", r.error);
      return NextResponse.json({ error: `eBay didn't end ${st.coupon.code}. Try again, or end it in Seller Hub → Marketing → Discounts.` }, { status: 502 });
    }
    how = r.how ?? null;
  }
  return (await save(auth as never, null)) ? NextResponse.json({ ok: true, how }) : NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
}
