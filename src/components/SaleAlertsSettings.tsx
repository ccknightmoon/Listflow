"use client";

// Settings → "Sold!" alerts on this phone/computer (web push). Off until
// tapped; the browser asks for permission. Needs VAPID keys on the server.
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import Switch from "@/components/Switch";

function urlB64ToUint8Array(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export default function SaleAlertsSettings() {
  const [cfg, setCfg] = useState<{ configured: boolean; publicKey: string | null; available: boolean } | null>(null);
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const supported = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  useEffect(() => {
    apiFetch<{ configured: boolean; publicKey: string | null; available: boolean }>("/api/push").then(setCfg, () => setCfg(null));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(!!s)).catch(() => {});
    }
  }, []);

  async function toggle(v: boolean) {
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      if (v) {
        if (!cfg?.publicKey) throw new Error("Not set up on the server yet.");
        if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for Listflow in this browser.");
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(cfg.publicKey) });
        await apiFetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
        setOn(true);
        setMsg("On for this device ✓ (arrives when the background sync sees the sale)");
      } else {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await apiFetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
          await sub.unsubscribe();
        }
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
        <p className="text-sm font-medium">&ldquo;Sold!&rdquo; alerts on this device</p>
        <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>A phone notification when something sells, so you can ship the same day.</p>
        {cfg && !cfg.configured && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>Not set up on the server yet (VAPID keys).</p>}
        {cfg && cfg.configured && !cfg.available && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>Needs a one-time database update (migration 046).</p>}
        {!supported && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>This browser can&apos;t show alerts. On iPhone, add Listflow to the Home Screen first.</p>}
        {msg && <p className="text-[11px] mt-1" role="status">{msg}</p>}
      </div>
      <Switch label="Sold alerts" checked={on} disabled={!supported || !cfg?.configured || !cfg?.available} onChange={(v) => void toggle(v)} />
    </div>
  );
}
