"use client";

// Top of the review card for an item that didn't list: what's wrong and the
// fix right there (Sel, Dec 30, 2026). Rules in src/lib/listing-problem-fix.ts.
import { useState, type ReactNode } from "react";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import type { ListingProblem, ProblemStep } from "@/lib/listing-problem-fix";

export type ProblemAction = "photos" | "duplicate" | "mixed";
const ACTION: Record<ProblemAction, string> = {
  photos: "Upload them again",
  duplicate: "It's a different item",
  mixed: "They're all one item",
};

export default function ProblemBox({ problem, skuFix, onUseSku, onField, onAction, onDetails }: {
  problem: ListingProblem;
  /** The SKU row (suggested number, type another). */
  skuFix: ReactNode;
  onUseSku?: (sku: string) => Promise<string | null>;
  onField?: (aspect: string, value: string) => Promise<string | null>;
  onAction?: (kind: ProblemAction) => Promise<string | null>;
  onDetails: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ key: string; text: string } | null>(null);
  const run = async (key: string, go: () => Promise<string | null>) => {
    setBusy(key);
    setErr(null);
    const e = await go().catch(() => "That didn't go through. Try again.");
    setBusy(null);
    if (e) setErr({ key, text: e });
  };
  const fixed = problem.headline === "Fixed";
  const button = (key: string, label: string, go: () => Promise<string | null>) => (
    <button type="button" className="btn btn-primary text-sm min-h-[44px] px-4" disabled={busy !== null} onClick={() => void run(key, go)}>
      {busy === key ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {label}
    </button>
  );
  const fix = (s: ProblemStep, key: string): ReactNode => {
    switch (s.kind) {
      case "sku": return skuFix;
      case "skuConfirm": return <div className="flex flex-wrap items-center gap-2">{onUseSku && button(key, `Use ${s.sku} anyway`, () => onUseSku(s.sku))}{skuFix}</div>;
      case "field": return onField ? <FieldFix step={s} busy={busy === key} onSave={(v) => run(key, () => onField(s.aspect, v))} /> : details;
      case "photos": case "duplicate": case "mixed": return onAction ? button(key, ACTION[s.kind], () => onAction(s.kind)) : details;
      case "connect": return <a href="/api/ebay/connect" className="btn btn-primary text-sm min-h-[44px] px-4">Connect eBay</a>;
      case "price": return <span className="text-sm" style={{ color: "var(--text-secondary)" }}>Fix it in the price boxes below.</span>;
      default: return details;
    }
  };
  const details = <button type="button" className="btn text-sm min-h-[44px] px-4" onClick={onDetails}>Open all details</button>;
  return (
    <div className="rounded-xl p-3 mb-2" role="status" data-testid="problem-box" data-own-keys
      style={fixed ? { background: "var(--glass)", border: "1px solid var(--success)" } : { background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
      <p className="font-semibold flex items-center gap-2" style={{ color: fixed ? "var(--success)" : "var(--warning-text)" }}>
        {fixed ? <Check className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />} {problem.headline}
      </p>
      {problem.note && <p className="text-sm mt-1">{problem.note}</p>}
      {problem.steps.map((s) => {
        const key = `${s.kind}:${s.kind === "field" ? s.aspect : s.text}`;
        return (
          <div key={key} className="mt-2" data-testid={`problem-${s.kind}`}>
            <p className="text-sm mb-1.5">{s.text}</p>
            {fix(s, key)}
            {err?.key === key && <p className="text-xs mt-1" role="alert" style={{ color: "var(--danger)" }}>{err.text}</p>}
          </div>
        );
      })}
    </div>
  );
}

function FieldFix({ step, busy, onSave }: { step: Extract<ProblemStep, { kind: "field" }>; busy: boolean; onSave: (v: string) => void }) {
  const [text, setText] = useState("");
  if (step.strict && step.options.length) {
    return (
      <select className="input text-base min-h-[44px]" aria-label={step.aspect} value="" disabled={busy} onChange={(e) => { if (e.target.value) onSave(e.target.value); }}>
        <option value="">Pick {step.aspect}…</option>
        {step.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  const v = text.replace(/\s+/g, " ").trim();
  const list = `problem-${step.aspect.replace(/\W+/g, "-")}`;
  return (
    <div className="flex items-center gap-2">
      <input className="input flex-1 min-w-0 text-base" aria-label={step.aspect} placeholder={step.aspect} value={text} disabled={busy} maxLength={65} list={step.options.length ? list : undefined}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && v) { e.preventDefault(); onSave(v); } }} />
      {step.options.length > 0 && <datalist id={list}>{step.options.slice(0, 50).map((o) => <option key={o} value={o} />)}</datalist>}
      <button type="button" className="btn btn-primary min-h-[44px] px-4" disabled={busy || !v} onClick={() => onSave(v)}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}</button>
    </div>
  );
}
