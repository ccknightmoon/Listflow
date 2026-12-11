"use client";

// Settings → "Sold!" alerts on this phone/computer (web push). Off until
// tapped; the browser asks for permission. Needs VAPID keys on the server.
import { useEffect, useState } from "react";
import Switch from "@/components/Switch";
import { deviceSubscribed, loadPushConfig, pushSupported, subscribeDevice, unsubscribeDevice, type PushConfig } from "@/lib/push-client";

export default function SaleAlertsSettings() {
  const [cfg, setCfg] = useState<PushConfig | null>(null);
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const supported = pushSupported();

  useEffect(() => {
    loadPushConfig().then(setCfg, () => setCfg(null));
    void deviceSubscribed().then(setOn);
  }, []);

  async function toggle(v: boolean) {
    setMsg(null);
    try {
      if (v) {
        await subscribeDevice(cfg);
        setOn(true);
        setMsg("On for this device ✓ (sales and things waiting for your OK)");
      } else {
        await unsubscribeDevice();
        setOn(false);
        setMsg("Off for this device");
      }
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <div className="card p-3 flex items-center gap-3" data-testid="sale-alerts">
      <div className="flex-1">
        <p className="text-sm font-medium">Phone alerts on this device</p>
        <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>A notification when something sells, and when Listflow has changes waiting for your OK.</p>
        {cfg && !cfg.configured && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>Not switched on for the app yet, so no notifications are sent.</p>}
        {cfg && cfg.configured && !cfg.available && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>Not available yet.</p>}
        {!supported && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>This browser can&apos;t show alerts. On iPhone, add Listflow to the Home Screen first.</p>}
        {msg && <p className="text-[11px] mt-1" role="status">{msg}</p>}
      </div>
      <Switch label="Sold alerts" checked={on} disabled={!supported || !cfg?.configured || !cfg?.available} onChange={(v) => void toggle(v)} />
    </div>
  );
}
