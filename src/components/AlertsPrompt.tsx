"use client";

// Round 5: "Turn on alerts" on Home and Approvals. Shows only when this
// device isn't getting alerts yet, so a plan waiting for the seller's OK (or
// a sale) reaches the phone instead of expiring unseen. "Not now" hides it
// on this device for 14 days.
import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { deviceSubscribed, loadPushConfig, pushSupported, subscribeDevice, type PushConfig } from "@/lib/push-client";

const KEY = "lf-alerts-prompt-hidden-until";
const HIDE_DAYS = 14;

export default function AlertsPrompt({ where }: { where: "home" | "approvals" }) {
  const [cfg, setCfg] = useState<PushConfig | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    let alive = true;
    const hiddenUntil = Number(typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : 0) || 0;
    if (hiddenUntil > Date.now()) return;
    const sup = pushSupported();
    void (async () => {
      const c = await loadPushConfig().catch(() => null);
      if (!alive || !c?.configured || !c.available) return;
      const on = sup ? await deviceSubscribed() : false;
      if (!alive || on) return;
      setCfg(c);
      setSupported(sup);
      setShow(true);
    })();
    return () => { alive = false; };
  }, []);

  if (!show) return null;

  async function turnOn() {
    setBusy(true);
    setMsg(null);
    try {
      await subscribeDevice(cfg);
      setMsg("Alerts are on for this device ✓");
      setTimeout(() => setShow(false), 2500);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    try { localStorage.setItem(KEY, String(Date.now() + HIDE_DAYS * 86_400_000)); } catch { /* private mode */ }
    setShow(false);
  }

  return (
    <div className="card p-3 mb-3 flex items-start gap-3" data-testid={`alerts-prompt-${where}`}>
      <BellRing className="w-5 h-5 mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">Turn on alerts on this phone</p>
        <p className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
          Get a notice when something sells or when price drops and offers are waiting for your OK. Without it, those requests expire unseen.
        </p>
        {!supported && (
          <p className="text-[12px] mt-1" style={{ color: "var(--text-tertiary)" }}>
            On iPhone: tap Share → Add to Home Screen, open Listflow from the Home Screen, then tap Turn on.
          </p>
        )}
        {msg && <p className="text-[12px] mt-1" role="status">{msg}</p>}
        <div className="flex gap-2 mt-2">
          <button type="button" className="btn btn-primary text-sm min-h-[40px]" onClick={() => void turnOn()} disabled={busy || !supported}>
            {busy ? "Turning on…" : "Turn on"}
          </button>
          <button type="button" className="btn text-sm min-h-[40px]" onClick={notNow}>Not now</button>
        </div>
      </div>
      <button type="button" aria-label="Hide" className="p-1 -m-1" onClick={notNow}><X className="w-4 h-4" /></button>
    </div>
  );
}
