"use client";

// Settings → Automation, top card: "Ask me first" (the default for every
// seller) or "Let Listflow act on its own", overall or per automation.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import Switch from "@/components/Switch";
import { confirmAction } from "@/lib/confirm";
import { APPROVAL_KINDS, APPROVAL_LABELS, ALWAYS_ASK_OVER, allAuto, type ApprovalKind, type ApprovalModes } from "@/lib/approvals";

export default function ApprovalModesCard() {
  const [modes, setModes] = useState<ApprovalModes | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ modes: ApprovalModes }>("/api/settings/approvals").then((r) => setModes(r.modes), () => setMsg("Couldn't load."));
  }, []);

  async function save(body: Record<string, string>, next: ApprovalModes) {
    const prev = modes;
    setModes(next);
    try {
      await apiFetch("/api/settings/approvals", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setMsg("Saved ✓");
    } catch (e) {
      setModes(prev);
      setMsg((e as Error).message);
    }
  }

  async function setAll(auto: boolean) {
    if (!modes) return;
    if (auto && !(await confirmAction({ title: "Let Listflow act on its own?", message: `Every automation you turned on will run without asking. You'll still see what it did on the Approvals screen. Price drops on items $${ALWAYS_ASK_OVER} and up always ask.`, confirmLabel: "Act on its own" }))) return;
    const v = auto ? "auto" : "ask";
    const next = { ...modes };
    for (const k of APPROVAL_KINDS) next[k] = v;
    void save({ all: v }, next);
  }

  function setOne(k: ApprovalKind, auto: boolean) {
    if (!modes) return;
    void save({ [k]: auto ? "auto" : "ask" }, { ...modes, [k]: auto ? "auto" : "ask" });
  }

  return (
    <div className="card p-3" data-testid="approval-modes">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-medium">Let Listflow act on its own</p>
          <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            Off (recommended to start): before changing prices, sending offers, relisting, promoting or leaving feedback, Listflow asks you first on the <Link href="/approvals" className="underline">Approvals</Link> screen and shows what changes, why, and what it means for your money. Turn on once you trust it.
          </p>
        </div>
        {modes ? <Switch label="Let Listflow act on its own" checked={allAuto(modes)} onChange={(v) => void setAll(v)} /> : <Loader2 className="w-4 h-4 animate-spin" />}
      </div>
      {modes && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer">Choose for each automation</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {APPROVAL_KINDS.map((k) => (
              <li key={k} className="flex items-center gap-3">
                <div className="flex-1">
                  <p className="font-medium">{APPROVAL_LABELS[k].title}: {modes[k] === "auto" ? "Automatic" : "Ask me first"}</p>
                  <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>{APPROVAL_LABELS[k].what}{k === "price_drops" ? `. Items $${ALWAYS_ASK_OVER}+ always ask.` : ""}</p>
                </div>
                <Switch label={`${APPROVAL_LABELS[k].title} automatic`} checked={modes[k] === "auto"} onChange={(v) => setOne(k, v)} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {msg && <p className="text-[11px] mt-1" role="status">{msg}</p>}
    </div>
  );
}
