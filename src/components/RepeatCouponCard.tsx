"use client";

// Settings → Automation → "Thank-you coupon on packing slips" (advisor idea #4).
import { useEffect, useState } from "react";
import { confirmAction } from "@/lib/confirm";
import type { RepeatCoupon } from "@/lib/repeat-coupon";

interface Status { coupon: RepeatCoupon | null; recommended: { percent: number; minSpend: number; days: number }; canMarketing: boolean }

export default function RepeatCouponCard() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState("");
  const [end, setEnd] = useState("");
  const [pct, setPct] = useState("10");
  const [min, setMin] = useState("0");
  const load = () => fetch("/api/automation/repeat-coupon").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => setS(null));
  useEffect(() => { void load(); }, []);
  if (!s) return null;
  const rec = s.recommended;
  const send = async (method: "POST" | "DELETE", body?: unknown) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/automation/repeat-coupon", { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      setNote(r.ok ? (method === "DELETE" ? "Stopped printing it." : "Done. It prints on your packing slips from now on.") : j.error ?? "That didn't go through. Try again.");
      await load();
    } catch {
      setNote("Couldn't reach Listflow. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!(await confirmAction({ title: "Make the thank-you coupon on eBay?", message: `${rec.percent}% off a buyer's next order of $${rec.minSpend}+, one use per buyer, for ${Math.round(rec.days / 30)} months. It's private: it isn't shown on eBay, only printed on your packing slips. You can end it any time in Seller Hub → Marketing → Discounts.`, confirmLabel: "Make it" }))) return;
    void send("POST", { percent: rec.percent, minSpend: rec.minSpend });
  };
  return (
    <div data-testid="repeat-coupon">
      <p className="text-sm font-medium">Thank-you coupon on packing slips (Recommended)</p>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        A private eBay coupon printed on every packing slip, so buyers come back to your store. Buyers use it on eBay at checkout. It doesn&apos;t add to your multi-buy discount: eBay gives the buyer the better of the two.
      </p>
      {s.coupon ? (
        <div className="text-xs mt-1">
          <p className="font-medium" style={{ color: "var(--success)" }}>Printing {s.coupon.code}: {s.coupon.percent}% off{s.coupon.minSpend > 0 ? ` orders of $${s.coupon.minSpend}+` : ""}, until {new Date(s.coupon.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.</p>
          <button type="button" className="underline mt-1" disabled={busy} onClick={() => void send("DELETE")}>Stop printing it</button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 mt-2">
          {s.canMarketing ? (
            <button type="button" className="btn btn-primary text-xs px-3 py-1.5 self-start" disabled={busy} onClick={() => void create()}>Make it: {rec.percent}% off next order of ${rec.minSpend}+</button>
          ) : (
            <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Needs eBay&apos;s marketing permission: tap &ldquo;Reconnect eBay&rdquo; in Settings → eBay first.</p>
          )}
          <button type="button" className="text-xs underline self-start" onClick={() => setManual((v) => !v)}>I made one in Seller Hub</button>
          {manual && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input className="input w-36" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Coupon code" />
              <input className="input w-16" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value.replace(/\D/g, ""))} aria-label="Percent off" />% off, min $
              <input className="input w-16" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Minimum spend" />
              <input className="input" type="date" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Coupon end date" />
              <button type="button" className="btn text-xs px-3 py-1.5" disabled={busy || !code || !end} onClick={() => void send("POST", { manual: true, code, endDate: `${end}T23:59:00`, percent: Number(pct), minSpend: Number(min || 0) })}>Use it</button>
            </div>
          )}
        </div>
      )}
      {note && <p className="text-xs mt-1" role="status" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}
