// Browser side of phone alerts (web push): shared by Settings ("Sold!"
// alerts) and the "Turn on alerts" prompt on Home and Approvals.
import { apiFetch } from "@/lib/api";

export interface PushConfig { configured: boolean; publicKey: string | null; available: boolean; devices?: number }

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function urlB64ToUint8Array(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export function loadPushConfig(): Promise<PushConfig> {
  return apiFetch<PushConfig>("/api/push");
}

/** Is THIS device already getting alerts? */
export async function deviceSubscribed(): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    return !!(await reg.pushManager.getSubscription());
  } catch {
    return false;
  }
}

/** Asks the browser for permission and saves this device. Throws a plain message on failure. */
export async function subscribeDevice(cfg: PushConfig | null): Promise<void> {
  if (!pushSupported()) throw new Error("This browser can't show alerts. On iPhone, add Listflow to the Home Screen first (Share → Add to Home Screen), then open it from there.");
  if (!cfg?.publicKey) throw new Error("Not set up on the server yet.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for Listflow in this browser.");
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(cfg.publicKey) });
  await apiFetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
}

export async function unsubscribeDevice(): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await apiFetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
    await sub.unsubscribe();
  }
}
