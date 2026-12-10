import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { autoOffersLive, settingsFromRow } from "@/lib/auto-offers";
import { agingSettingsFromRow, parseDefaultFloor, parseSteps } from "@/lib/aging";
import { envOn } from "@/lib/aging-server";
import { isValidAdRate } from "@/lib/ebay-marketing";
import { automationSwitches } from "@/lib/automation-status";
import { parseSchedule, parseSchedulePatch, RECOMMENDED_HOURS } from "@/lib/automation-schedule";
import { parseSpeedSettings } from "@/lib/speed-settings";
import { isValidAutoAcceptPct } from "@/lib/offer-auto-accept";

export const runtime = "nodejs";

// Automation settings, each group read/written on its own so a database
// missing one migration still loads/saves the others. Everything is OFF
// until the seller turns it on.
//   autoOffers   -> migration 042
//   learnFixes   -> migration 043
//   aging/promo  -> migration 045 (price drops, markdown sales, promoted listings)
const AUTO_COLS = "auto_offers_enabled, auto_offers_percent, auto_offers_min_days, auto_offers_all_items, auto_offers_repeat_days";

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { supabase, user } = auth;
  const [auto, learn, aging, sched] = await Promise.all([
    supabase.from("app_settings").select(AUTO_COLS).eq("user_id", user.id).maybeSingle(),
    supabase.from("app_settings").select("learn_fixes_enabled").eq("user_id", user.id).maybeSingle(),
    supabase.from("app_settings").select("price_drops_enabled, price_drop_mode, price_drop_steps, promoted_enabled, promoted_ad_rate").eq("user_id", user.id).maybeSingle(),
    supabase.from("app_settings").select("automation_schedule, automation_last_runs").eq("user_id", user.id).maybeSingle(),
  ]);
  const [paused, floorRow, noFloor, aaRow, withFloor] = await Promise.all([
    supabase.from("app_settings").select("speed_settings").eq("user_id", user.id).maybeSingle(),
    supabase.from("app_settings").select("automation_default_floor").eq("user_id", user.id).maybeSingle(),
    // Live items with no Best Offer floor and no cost (review item 4).
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", user.id).not("ebay_listing_id", "is", null).is("best_offer_floor", null).is("cost_basis", null).is("sold_at", null),
    // Best Offer auto-accept % (migration 064), and live items with Best Offer on (a floor).
    supabase.from("app_settings").select("offer_auto_accept_pct").eq("user_id", user.id).maybeSingle(),
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", user.id).not("ebay_listing_id", "is", null).not("best_offer_floor", "is", null).is("sold_at", null),
  ]);
  const aaPct = (aaRow.data as { offer_auto_accept_pct?: number | null } | null)?.offer_auto_accept_pct ?? null;
  const ar = (aging.data ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    autoOffers: auto.error ? null : settingsFromRow(auto.data as Record<string, unknown> | null),
    autoOffersLive: autoOffersLive(),
    learnFixes: learn.error ? null : (learn.data as { learn_fixes_enabled?: boolean } | null)?.learn_fixes_enabled !== false,
    aging: aging.error ? null : agingSettingsFromRow(ar),
    promoted: aging.error ? null : { enabled: ar.promoted_enabled === true, adRate: Number(ar.promoted_ad_rate ?? 3) },
    // When each automation runs (migration 059); null = not available yet.
    schedule: sched.error ? null : parseSchedule((sched.data as { automation_schedule?: unknown } | null)?.automation_schedule),
    recommendedHours: RECOMMENDED_HOURS,
    // When each part last started / finished (claim markers, migration 060).
    lastRuns: sched.error ? null : ((sched.data as { automation_last_runs?: Record<string, string> } | null)?.automation_last_runs ?? {}),
    // Safe floor for items with no floor and no cost (migration 060); null = off.
    defaultFloor: floorRow.error ? undefined : parseDefaultFloor((floorRow.data as { automation_default_floor?: unknown } | null)?.automation_default_floor),
    noFloorCount: noFloor.error ? null : noFloor.count ?? 0,
    offerAutoAcceptPct: aaRow.error ? undefined : isValidAutoAcceptPct(aaPct) ? aaPct : null,
    liveWithFloorCount: withFloor.error ? null : withFloor.count ?? 0,
    paused: !paused.error && parseSpeedSettings((paused.data as { speed_settings?: unknown } | null)?.speed_settings ?? null).automationsPaused,
    live: { drops: envOn("PRICE_DROPS_ENABLED"), sales: envOn("MARKDOWN_SALES_ENABLED"), promoted: envOn("PROMOTED_LISTINGS_ENABLED") },
    // On/off only, never the values.
    switches: automationSwitches().map(({ env, label, on }) => ({ env, label, on })),
  });
}

function intIn(v: unknown, lo: number, hi: number): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null;
}

export async function PATCH(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const { supabase, user } = auth;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });

  const patch: Record<string, unknown> = {};
  const a = body.autoOffers as Record<string, unknown> | undefined;
  if (a && typeof a === "object") {
    if (a.enabled !== undefined) { if (typeof a.enabled !== "boolean") return bad("enabled"); patch.auto_offers_enabled = a.enabled; }
    if (a.allItems !== undefined) { if (typeof a.allItems !== "boolean") return bad("allItems"); patch.auto_offers_all_items = a.allItems; }
    if (a.percent !== undefined) { const v = intIn(a.percent, 5, 50); if (v == null) return bad("percent (5–50)"); patch.auto_offers_percent = v; }
    if (a.minDays !== undefined) { const v = intIn(a.minDays, 0, 365); if (v == null) return bad("minDays (0–365)"); patch.auto_offers_min_days = v; }
    if (a.repeatDays !== undefined) { const v = intIn(a.repeatDays, 2, 90); if (v == null) return bad("repeatDays (2–90)"); patch.auto_offers_repeat_days = v; }
  }
  if (body.learnFixes !== undefined) {
    if (typeof body.learnFixes !== "boolean") return bad("learnFixes");
    patch.learn_fixes_enabled = body.learnFixes;
  }
  const g = body.aging as Record<string, unknown> | undefined;
  if (g && typeof g === "object") {
    if (g.enabled !== undefined) { if (typeof g.enabled !== "boolean") return bad("aging.enabled"); patch.price_drops_enabled = g.enabled; }
    if (g.mode !== undefined) { if (g.mode !== "price" && g.mode !== "sale" && g.mode !== "mixed") return bad("aging.mode"); patch.price_drop_mode = g.mode; }
    if (g.steps !== undefined) { const st = parseSteps(g.steps); if (!st) return bad("ladder (1–5 steps, days 7–365 and % 5–50, both going up)"); patch.price_drop_steps = st; }
  }
  const pr = body.promoted as Record<string, unknown> | undefined;
  if (pr && typeof pr === "object") {
    if (pr.enabled !== undefined) { if (typeof pr.enabled !== "boolean") return bad("promoted.enabled"); patch.promoted_enabled = pr.enabled; }
    if (pr.adRate !== undefined) { if (!isValidAdRate(pr.adRate)) return bad("ad rate (2–20%)"); patch.promoted_ad_rate = pr.adRate; }
  }
  if (body.defaultFloor !== undefined) {
    const df = body.defaultFloor as unknown;
    const ok = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 50 && x <= 95;
    if (df === false || df === null) patch.automation_default_floor = { enabled: false };
    else if (df && typeof df === "object" && ok((df as Record<string, unknown>).under50) && ok((df as Record<string, unknown>).over50)) {
      patch.automation_default_floor = { under50: (df as Record<string, number>).under50, over50: (df as Record<string, number>).over50 };
    } else return bad("defaultFloor (false, or under50/over50 between 50 and 95)");
  }
  if (body.offerAutoAcceptPct !== undefined) {
    if (body.offerAutoAcceptPct !== null && !isValidAutoAcceptPct(body.offerAutoAcceptPct)) return bad("offerAutoAcceptPct (70–98, or null for off)");
    patch.offer_auto_accept_pct = body.offerAutoAcceptPct;
  }
  if (body.schedule !== undefined) {
    const sp = parseSchedulePatch(body.schedule);
    if ("error" in sp) return bad(sp.error);
    const { data: cur, error: readErr } = await supabase.from("app_settings").select("automation_schedule").eq("user_id", user.id).maybeSingle();
    if (readErr) return NextResponse.json({ error: "Automation times need a one-time database update (migration 059).", needsMigration: true }, { status: 409 });
    const { timeZoneSet: _set, ...current } = parseSchedule((cur as { automation_schedule?: unknown } | null)?.automation_schedule);
    void _set;
    const stored = ((cur as { automation_schedule?: Record<string, unknown> } | null)?.automation_schedule ?? {}) as Record<string, unknown>;
    // Keep "time zone not chosen yet" until one is sent, so the browser's
    // own zone can still fill it in.
    const merged: Record<string, unknown> = { ...current, ...sp.values };
    if (!("timeZone" in sp.values) && !stored.timeZone) delete merged.timeZone;
    patch.automation_schedule = merged;
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  const { error } = await supabase.from("app_settings").upsert({ user_id: user.id, ...patch }, { onConflict: "user_id" });
  if (error) {
    const pending = /auto_offers|learn_fixes|price_drop|promoted_|automation_schedule|offer_auto_accept/.test(error.message ?? "") || error.code === "PGRST204" || error.code === "42703";
    return NextResponse.json({ error: pending ? "This setting needs a one-time database update (migrations 042/043/045/059/064)." : "Couldn't save.", needsMigration: pending }, { status: pending ? 409 : 500 });
  }
  return NextResponse.json({ ok: true });
}

function bad(field: string) {
  return NextResponse.json({ error: `Invalid ${field}.` }, { status: 400 });
}
