"use client";

// Thank-you card → "Discount code for next time": make a private coupon on
// eBay (the seller taps; nothing runs by itself), see it, end it, or type in
// one made in Seller Hub. One source of truth: /api/automation/repeat-coupon
// (speed_settings.repeatCoupon), also used by packing slips.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, TicketPercent } from "lucide-react";
import Switch from "@/components/Switch";
import { confirmAction } from "@/lib/confirm";
import { cleanCouponCode, COUPON_MAX_OFF, couponWarning, monthsToDays, type CouponState, type RepeatCoupon } from "@/lib/repeat-coupon";

interface Status {
  coupon: RepeatCoupon | null;
  saved: RepeatCoupon | null;
  state: CouponState | null;
  daysLeft: number;
  options: { percents: number[]; mins: number[]; months: number[]; maxOff: number };
  connected: boolean;
  canMarketing: boolean;
}

const FALLBACK_OPTIONS = { percents: [10, 15, 20], mins: [25, 35, 0], months: [6, 3, 12], maxOff: COUPON_MAX_OFF };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const minWords = (m: number) => (m > 0 ? ` on orders of $${m}+` : "");

function Pick({ label, value, options, onChange, show }: { label: string; value: number; options: number[]; onChange: (v: number) => void; show: (v: number, i: number) => string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((v, i) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className="text-xs px-3 min-h-[44px] rounded-full font-medium"
            style={{ background: value === v ? "var(--accent)" : "var(--glass)", color: value === v ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
            {show(v, i)}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function ThankYouCouponSection({ showCoupon, onShowCoupon, onCoupon }: {
  showCoupon: boolean;
  onShowCoupon: (v: boolean) => void;
  /** The coupon cards print now (null = none), for the preview. */
  onCoupon: (c: RepeatCoupon | null) => void;
}) {
  const [st, setSt] = useState<Status | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string; detail?: string } | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [making, setMaking] = useState(false);
  const [pct, setPct] = useState(10);
  const [min, setMin] = useState(25);
  const [months, setMonths] = useState(6);
  const [ownOpen, setOwnOpen] = useState(false);
  const [own, setOwn] = useState("");
  const [manual, setManual] = useState(false);
  const [mCode, setMCode] = useState("");
  const [mEnd, setMEnd] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/automation/repeat-coupon");
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as Status;
      setSt(j);
      setLoadFailed(false);
      onCoupon(j.coupon ?? null);
    } catch {
      setLoadFailed(true);
    }
  }, [onCoupon]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const call = async (method: "POST" | "DELETE", url: string, body?: unknown): Promise<{ ok: boolean; j: Record<string, unknown> }> => {
    setBusy(true);
    setNote(null);
    setShowDetail(false);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) setNote({ ok: false, text: typeof j.error === "string" ? j.error : "That didn't go through. Try again.", detail: typeof j.detail === "string" ? j.detail : undefined });
      await load();
      return { ok: r.ok, j };
    } catch {
      setNote({ ok: false, text: "Couldn't reach Listflow. Check your signal and try again." });
      return { ok: false, j: {} };
    } finally {
      setBusy(false);
    }
  };

  if (!st) {
    return (
      <div className="flex flex-col gap-1.5" data-testid="ty-coupon">
        <p className="text-sm font-medium">Discount code for next time</p>
        {loadFailed
          ? <button type="button" className="text-xs underline self-start" onClick={() => void load()}>Couldn&apos;t load your code. Tap to try again.</button>
          : <p className="text-xs flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}><Loader2 className="w-3 h-3 animate-spin" /> Loading…</p>}
      </div>
    );
  }

  const opts = st.options ?? FALLBACK_OPTIONS;
  const saved = st.saved;
  const ownCode = own.trim() ? cleanCouponCode(own) : null;
  const ownBad = ownOpen && own.trim() !== "" && !ownCode;
  const warn = couponWarning(pct, min);
  const endsOn = (m: number) => day(new Date(Date.now() + monthsToDays(m) * 86_400_000).toISOString());
  const showMaker = making || !saved || st.state === "expired";
  const replacing = !!saved && st.state !== "expired";

  const make = async () => {
    if (ownBad) return;
    const ok = await confirmAction({
      title: "Make this code on eBay?",
      message: `${pct}% off${minWords(min)}, up to $${opts.maxOff} off, one use per buyer, until ${endsOn(months)}. It's private: eBay doesn't show it, only your cards and packing slips do. You can end it any time here.${replacing ? ` Your old code ${saved!.code} keeps working until it ends.` : ""}`,
      confirmLabel: "Make it",
    });
    if (!ok) return;
    const r = await call("POST", "/api/automation/repeat-coupon", { percent: pct, minSpend: min, months, ...(ownCode ? { code: ownCode } : {}), ...(replacing ? { replace: true } : {}) });
    if (r.ok) {
      setMaking(false);
      setOwn("");
      setOwnOpen(false);
      onShowCoupon(true);
      const c = r.j.coupon as RepeatCoupon | undefined;
      setNote({ ok: true, text: c ? `Done. ${c.code} starts working on eBay in about a minute and prints on your cards.` : "Done." });
    }
  };

  const end = async () => {
    if (!saved) return;
    const viaListflow = saved.viaListflow && st.state !== "expired";
    const ok = await confirmAction({
      title: viaListflow ? `End ${saved.code} on eBay?` : `Stop printing ${saved.code}?`,
      message: viaListflow
        ? "Buyers who already have it can't use it anymore. Cards print without a code until you make a new one."
        : "This code was made in Seller Hub, so it keeps working on eBay. To end it there: Seller Hub → Marketing → Discounts.",
      confirmLabel: viaListflow ? "End it" : "Stop printing",
      destructive: viaListflow,
    });
    if (!ok) return;
    const r = await call("DELETE", `/api/automation/repeat-coupon${viaListflow ? "?end=1" : ""}`);
    if (r.ok) setNote({ ok: true, text: viaListflow ? `${saved.code} is ended on eBay.` : `Stopped printing ${saved.code}.` });
  };

  const saveManual = async () => {
    const code = cleanCouponCode(mCode);
    if (!code || !mEnd) return;
    const endIso = new Date(`${mEnd}T23:59:00`).toISOString(); // the seller's own end of day
    const r = await call("POST", "/api/automation/repeat-coupon", { manual: true, code, endDate: endIso, percent: pct, minSpend: min });
    if (r.ok) {
      setManual(false);
      setMCode("");
      onShowCoupon(true);
      setNote({ ok: true, text: `Saved. ${code} prints on your cards.` });
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="ty-coupon">
      <div className="flex items-center gap-2">
        <TicketPercent className="w-4 h-4 flex-none" style={{ color: "var(--accent-text)" }} />
        <p className="text-sm font-medium">Discount code for next time</p>
      </div>
      <p className="text-xs -mt-1" style={{ color: "var(--text-tertiary)" }}>A private eBay coupon printed on your card, so buyers come back. They type it at checkout on eBay. eBay doesn&apos;t charge for it.</p>

      {saved && st.state !== "expired" && (
        <div className="rounded-lg p-3 flex flex-col gap-2" style={{ border: "1px solid var(--glass-line)", background: "var(--glass)" }} data-testid="ty-coupon-active">
          <p className="text-sm font-semibold break-all" style={{ color: st.state === "ending" ? "var(--warning, #b45309)" : "var(--success)" }}>{saved.code}</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{saved.percent}% off{minWords(saved.minSpend)}{saved.maxOff ? `, up to $${saved.maxOff} off` : ""}. One use per buyer. Until {day(saved.endDate)}.</p>
          {st.state === "ending" && (
            <p className="text-xs" role="status" style={{ color: "var(--text-primary)" }}>
              Ends in {st.daysLeft} day{st.daysLeft === 1 ? "" : "s"}. {st.coupon ? "Make a new one soon so cards don't print a code that's about to end." : "Cards stop printing it now, because buyers wouldn't get it in time. Make a new one."}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">Print it on the card</span>
            <Switch checked={showCoupon} onChange={onShowCoupon} label="Print the code on the card" />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {st.state === "ending" && !making && <button type="button" className="btn btn-primary text-sm min-h-[44px] px-3" disabled={busy} onClick={() => setMaking(true)}>Make new code</button>}
            <button type="button" className="text-xs underline min-h-[44px]" disabled={busy} onClick={() => void end()}>{saved.viaListflow ? "End code" : "Stop printing it"}</button>
          </div>
        </div>
      )}

      {saved && st.state === "expired" && (
        <p className="text-xs" role="status" style={{ color: "var(--text-secondary)" }}>Your code {saved.code} ended {day(saved.endDate)}. Cards print without a code until you make a new one.</p>
      )}

      {showMaker && (
        !st.connected ? (
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Connect eBay to make a code: <Link className="underline" href="/settings?s=ebay">Settings → eBay</Link>.</p>
        ) : !st.canMarketing ? (
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>eBay needs one more permission first. <Link className="underline font-medium" href="/settings?s=ebay">Reconnect eBay</Link>, then come back here.</p>
        ) : (
          <div className="rounded-lg p-3 flex flex-col gap-3" style={{ border: "1px solid var(--glass-line)" }} data-testid="ty-coupon-maker">
            <Pick label="Discount" value={pct} options={opts.percents} onChange={setPct} show={(v, i) => `${v}%${i === 0 ? " (recommended)" : ""}`} />
            <Pick label="Order needs to be at least" value={min} options={opts.mins} onChange={setMin} show={(v, i) => (v > 0 ? `$${v}` : "Any amount") + (i === 0 ? " (recommended)" : "")} />
            <Pick label="Lasts" value={months} options={opts.months} onChange={setMonths} show={(v, i) => `${v} months${i === 0 ? " (recommended)" : ""}`} />
            {warn && <p className="text-xs" role="alert" style={{ color: "var(--danger)" }}>{warn}</p>}
            {!ownOpen ? (
              <button type="button" className="text-xs underline self-start" onClick={() => setOwnOpen(true)}>Choose my own code (optional)</button>
            ) : (
              <div className="flex flex-col gap-1">
                <input className="input" value={own} maxLength={20} placeholder="e.g. FUNKY-THANKS" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                  onChange={(e) => setOwn(e.target.value.toUpperCase())} aria-label="Your own code" data-testid="ty-coupon-own" />
                <p className="text-xs" style={{ color: ownBad ? "var(--danger)" : "var(--text-tertiary)" }}>8-15 letters or numbers, up to two dashes. Leave blank for a code that can&apos;t be guessed (recommended).</p>
              </div>
            )}
            <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>One use per buyer, up to ${opts.maxOff} off an order. It doesn&apos;t add to your multi-buy discount or work on a Best Offer: eBay gives the buyer the better deal.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary min-h-[44px] px-4" disabled={busy || ownBad} onClick={() => void make()} data-testid="ty-coupon-make">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {busy ? "Setting it up on eBay…" : "Make code on eBay"}
              </button>
              {making && <button type="button" className="btn min-h-[44px] px-4" disabled={busy} onClick={() => setMaking(false)}>Cancel</button>}
            </div>
          </div>
        )
      )}

      {note && (
        <div className="text-xs" role="status" style={{ color: note.ok ? "var(--success)" : "var(--danger)" }}>
          <p>{note.text}</p>
          {note.detail && (
            <>
              <button type="button" className="underline" style={{ color: "var(--text-tertiary)" }} onClick={() => setShowDetail((v) => !v)}>{showDetail ? "Hide details" : "Details"}</button>
              {showDetail && <p className="break-words" style={{ color: "var(--text-tertiary)" }}>{note.detail}</p>}
            </>
          )}
        </div>
      )}

      {(!saved || st.state === "expired") && (
        <>
          <button type="button" className="text-xs underline self-start min-h-[44px]" onClick={() => setManual((v) => !v)}>I made one in Seller Hub</button>
          {manual && (
            <div className="flex flex-col gap-2 rounded-lg p-3" style={{ border: "1px solid var(--glass-line)" }}>
              <input className="input" placeholder="Code" value={mCode} autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => setMCode(e.target.value.toUpperCase())} aria-label="Coupon code" />
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Uses the discount and minimum picked above ({pct}%{minWords(min)}). Its last day:</p>
              <input className="input" type="date" value={mEnd} onChange={(e) => setMEnd(e.target.value)} aria-label="Coupon's last day" />
              <button type="button" className="btn text-sm min-h-[44px] px-3 self-start" disabled={busy || !cleanCouponCode(mCode) || !mEnd} onClick={() => void saveManual()}>Use this code</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
