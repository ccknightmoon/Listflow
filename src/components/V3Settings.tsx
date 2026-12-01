"use client";

// release/v3 settings cards (migration 053), all backed by /api/settings/v3.
import { useEffect, useState, useCallback } from "react";
import Switch from "@/components/Switch";
import { v3FromRow, type V3Settings, type V3Key } from "@/lib/v3-settings";

export function useV3Settings() {
  const [s, setS] = useState<V3Settings>(v3FromRow(null));
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/settings/v3")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.settings && setS(j.settings))
      .catch(() => {});
  }, []);
  const save = useCallback(async <K extends V3Key>(key: K, value: V3Settings[K]) => {
    const prev = s;
    setS((x) => ({ ...x, [key]: value }));
    setMsg(null);
    const r = await fetch("/api/settings/v3", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok) {
      setS(prev);
      setMsg(j?.error ?? "Couldn't save.");
    } else if (j?.settings) setS(j.settings);
  }, [s]);
  return { s, save, msg };
}

export function Row({ title, sub, checked, onChange }: { title: string; sub: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{sub}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

export function PhotoFixSettingsView({ enabled, onChange }: { enabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row
      title="Auto-fix new photos"
      sub="Straightens, trims plain background and brightens dark shots, and puts the best front shot first. Only new uploads; the untouched original is kept (“Use original” on the photo)."
      checked={enabled}
      onChange={onChange}
    />
  );
}

export function PhotoFixSettings() {
  const { s, save, msg } = useV3Settings();
  return (
    <div>
      <PhotoFixSettingsView enabled={s.photoEnhance.enabled} onChange={(v) => save("photoEnhance", { enabled: v })} />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}

export function AiHistorySettings() {
  const { s, save, msg } = useV3Settings();
  return (
    <div>
      <Row
        title="Learn from my past listings"
        sub="The AI fill sees up to 5 of your own listed or sold items of the same brand/type (titles, prices, your usual Department/Fit…) so new items match how you list. Facts still come only from the photos. Off by default."
        checked={s.aiHistory}
        onChange={(v) => save("aiHistory", v)}
      />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}
