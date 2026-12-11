"use client";

// Settings → eBay → "eBay Store plan". Listflow reads the plan from eBay by
// itself; the picker is only the fallback for when eBay doesn't say.
// Used by Business → Listing fees (free listings per month).
import { useEffect, useState } from "react";
import { STORE_PLANS, type StorePlan } from "@/lib/listing-fees";

const PLAN_ORDER: StorePlan[] = ["none", "starter", "basic", "premium", "anchor", "enterprise"];
interface Resp { detected: StorePlan | null; picked: StorePlan | null; connected: boolean }

export default function StorePlanCard() {
  const [d, setD] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/ebay/store-plan")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j) { setErr("Couldn't check your Store plan."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't check your Store plan. Check your connection."); });
    return () => { live = false; };
  }, []);

  async function pick(p: StorePlan | null) {
    setSaved(false);
    const r = await fetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storePlan: p }) }).catch(() => null);
    if (!r || !r.ok) { setErr("Couldn't save. Try again."); return; }
    setErr(null);
    setD((x) => (x ? { ...x, picked: p } : x));
    setSaved(true);
  }

  if (!d) return <p className="text-sm">{err ?? "Checking with eBay…"}</p>;
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="store-plan">
      {d.detected ? (
        <p style={{ color: "var(--success)" }}>eBay says your plan is {STORE_PLANS[d.detected].label} ({STORE_PLANS[d.detected].freePerMonth.toLocaleString("en-US")} free listings a month). Nothing to set.</p>
      ) : (
        <p>{d.connected ? "eBay didn't say which plan you have right now." : "Connect eBay so Listflow can read your plan."} Pick it below; Listflow keeps trying eBay and uses eBay&apos;s answer when it gets one.</p>
      )}
      <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
        {d.detected ? "If eBay stops saying, use" : "My plan"}
        <select className="input text-base py-1" value={d.picked ?? ""} onChange={(e) => void pick(e.target.value ? (e.target.value as StorePlan) : null)}>
          <option value="">Not set</option>
          {PLAN_ORDER.map((p) => <option key={p} value={p}>{STORE_PLANS[p].label} ({STORE_PLANS[p].freePerMonth.toLocaleString("en-US")} free)</option>)}
        </select>
      </label>
      {saved && <p className="text-xs">Saved.</p>}
      {err && <p className="text-xs" role="alert">{err}</p>}
    </div>
  );
}
