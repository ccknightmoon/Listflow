"use client";

// Settings → Automation, top card: "Ask me first" (the default for every
// seller) or "Let Listflow act on its own", overall or per automation.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import Fold from "@/components/Fold";
import Switch from "@/components/Switch";
import { confirmAction } from "@/lib/confirm";
import { SMALL_DROP_MAX } from "@/lib/speed-settings";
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
    <Fold testId="approval-modes" title="Let Listflow act on its own" summary={modes && allAuto(modes) ? "On: it acts, then shows you what it did" : "Off: it asks you first (Recommended)"}
      action={modes ? <Switch label="Let Listflow act on its own" checked={allAuto(modes)} onChange={(v) => void setAll(v)} /> : <Loader2 className="w-4 h-4 animate-spin" />}>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        When it asks, the <Link href="/approvals" className="underline">Approvals</Link> screen shows what changes, why, and what it means for your money. Or choose for each one:
      </p>
      {modes && (
        <ul className="mt-2 flex flex-col gap-3 text-sm">
          {APPROVAL_KINDS.map((k) => (
            <li key={k} className="flex items-center gap-3">
              <div className="flex-1">
                <p className="font-medium">{APPROVAL_LABELS[k].title}</p>
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{modes[k] === "auto" ? "Automatic" : "Asks first"}{k === "price_drops" ? `. Items $${ALWAYS_ASK_OVER}+ always ask.` : ""}</p>
              </div>
              <Switch label={`${APPROVAL_LABELS[k].title} automatic`} checked={modes[k] === "auto"} onChange={(v) => setOne(k, v)} />
            </li>
          ))}
        </ul>
      )}
      {modes && modes.price_drops === "ask" && <SmallDropsSetting />}
      {msg && <p className="text-xs mt-1" role="status">{msg}</p>}
    </Fold>
  );
}

/** Round 5: let small price drops through without asking (off = 0, the default). */
function SmallDropsSetting() {
  const [val, setVal] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/settings/speed").then((r) => (r.ok ? r.json() : null)).then((j) => setVal(String(j?.settings?.smallDropAuto ?? 0))).catch(() => setVal("0"));
  }, []);
  async function save() {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > SMALL_DROP_MAX) { setNote(`Type 0 to ${SMALL_DROP_MAX}.`); return; }
    const r = await fetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ smallDropAuto: n }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setNote(r?.ok ? (n > 0 ? `Saved ✓ Drops of $${n} or less go through by themselves.` : "Saved ✓ Every drop asks first.") : (j?.error ?? "Couldn't save."));
  }
  if (val == null) return null;
  return (
    <div className="mt-3 pt-3 border-t text-xs" style={{ borderColor: "var(--glass-line)" }} data-testid="small-drops">
      <p className="font-medium">Small price drops without asking</p>
      <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
        Drops of this many dollars or less go through by themselves. 0 = always ask.
      </p>
      <div className="flex items-center gap-2 mt-1">
        <span>$</span>
        <input className="input w-20 text-base" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} aria-label="Small drop dollars" />
        <button type="button" className="btn text-sm min-h-[44px]" onClick={() => void save()}>Save</button>
      </div>
      {note && <p className="text-xs mt-1" role="status">{note}</p>}
    </div>
  );
}
