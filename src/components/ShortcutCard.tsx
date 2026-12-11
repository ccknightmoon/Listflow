"use client";

// Settings → Photos → "iPhone shortcut" (advisor #7). Makes a private upload
// key (shown once) and the steps to build a "Send to Listflow" shortcut.
// Photos sent with it become drafts on the server; nothing gets listed.
import { useEffect, useState } from "react";
import { confirmAction } from "@/lib/confirm";
import { SHORTCUT_STEPS } from "@/lib/shortcut-steps";

type Status = { hasKey: boolean; created_at?: string; last_used_at?: string | null };

export default function ShortcutCard() {
  const [st, setSt] = useState<Status | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => setOrigin(window.location.origin), 0);
    fetch("/api/shortcut/key").then((r) => r.json()).then((j) => { if (live) setSt(j); }).catch(() => { if (live) setErr("Couldn't check your shortcut key."); });
    return () => { live = false; clearTimeout(t); };
  }, []);

  async function make() {
    if (st?.hasKey && !(await confirmAction({ title: "Make a new key?", message: "Your old shortcut stops working until you paste the new key into it.", confirmLabel: "Make new key" }))) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/shortcut/key", { method: "POST" });
      const j = await r.json();
      if (!r.ok || !j.key) throw new Error(j.error || "Couldn't make a key.");
      setKey(j.key); setSt({ hasKey: true, created_at: new Date().toISOString() });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function off() {
    if (!(await confirmAction({ title: "Turn the shortcut off?", message: "Your shortcut stops uploading. You can make a new key any time.", confirmLabel: "Turn off" }))) return;
    setBusy(true);
    await fetch("/api/shortcut/key", { method: "DELETE" }).catch(() => null);
    setKey(null); setSt({ hasKey: false }); setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="shortcut-card">
      <p style={{ color: "var(--text-secondary)" }}>Shoot with the normal Camera app, run one shortcut, and drafts start building by themselves. Nothing is listed until you say so.</p>
      {err && <p role="alert">{err}</p>}
      {key && (
        <div className="card p-2">
          <p className="text-xs font-semibold">Your key (shown only now; copy it into the shortcut):</p>
          <code className="text-[11px] break-all select-all">{key}</code>
          <button type="button" className="btn text-xs min-h-[36px] mt-1" onClick={() => void navigator.clipboard?.writeText(key)}>Copy key</button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary text-sm min-h-[44px]" disabled={busy} onClick={() => void make()}>{st?.hasKey ? "Make a new key" : "Set up the shortcut"}</button>
        {st?.hasKey && <button type="button" className="btn text-sm min-h-[44px]" disabled={busy} onClick={() => void off()}>Turn off</button>}
      </div>
      {st?.hasKey && st.last_used_at && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Last photo received {new Date(st.last_used_at).toLocaleString()}.</p>}
      <details className="mt-1">
        <summary className="text-xs cursor-pointer">How to build the shortcut</summary>
        <ol className="list-decimal pl-5 flex flex-col gap-1 text-xs mt-2" style={{ color: "var(--text-secondary)" }}>
          {SHORTCUT_STEPS.map((s) => <li key={s}>{s}</li>)}
        </ol>
        <p className="text-xs mt-2">Upload link: <code className="break-all select-all">{origin}/api/shortcut/upload</code></p>
        <p className="text-xs">Finish link: <code className="break-all select-all">{origin}/api/shortcut/finish</code></p>
      </details>
    </div>
  );
}
