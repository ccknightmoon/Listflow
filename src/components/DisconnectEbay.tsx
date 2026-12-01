"use client";

// Settings → eBay → "Disconnect eBay" (release/v3, multi-seller readiness).
import { useState } from "react";
import { confirmAction } from "@/lib/confirm";

export default function DisconnectEbay({ onDone }: { onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; link?: string } | null>(null);
  async function go() {
    const ok = await confirmAction({
      title: "Disconnect eBay?",
      message: "Listflow deletes its eBay sign-in for your account and the eBay history it keeps (sync state, offer and price-drop logs). Your drafts, photos and costs stay. Your live eBay listings are NOT changed. You can reconnect any time.",
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await fetch("/api/ebay/disconnect", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setMsg({ text: j.error ?? "Couldn't disconnect." });
      else {
        setMsg({ text: "Disconnected. To also remove Listflow from your eBay account, open eBay's app permissions:", link: j.ebayPermissionsUrl });
        onDone?.();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="text-xs">
      <button type="button" className="btn text-xs px-3 py-1.5" style={{ color: "var(--danger)" }} onClick={go} disabled={busy}>
        {busy ? "Disconnecting…" : "Disconnect eBay"}
      </button>
      {msg && (
        <p className="mt-1">
          {msg.text} {msg.link && <a className="underline" href={msg.link} target="_blank" rel="noreferrer">eBay → Third-party app permissions</a>}
        </p>
      )}
    </div>
  );
}
