"use client";

// Under a reply box: "Draft with AI" + saved templates. Both only FILL the
// box -- the seller reads, edits and taps Send themselves.
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { REPLY_TEMPLATES } from "@/lib/reply-draft";

export default function ReplyHelpers({ question, itemId, onFill, disabled }: { question: string; itemId: string | null; onFill: (text: string) => void; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function draft() {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch<{ draft?: string; error?: string }>("/api/ai/reply-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, itemId }) });
      if (r.draft) onFill(r.draft); else setErr(r.error ?? "No draft");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2" data-testid="reply-helpers">
      <button type="button" className="btn text-xs py-1 px-2" disabled={disabled || busy || !question} onClick={() => void draft()}>
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} Draft with AI
      </button>
      {REPLY_TEMPLATES.map((t) => (
        <button key={t.id} type="button" className="text-[11px] px-2 py-1 rounded-full" style={{ border: "1px solid var(--glass-line)" }} disabled={disabled} onClick={() => onFill(t.text)}>{t.label}</button>
      ))}
      <span className="text-[10px] w-full" style={{ color: "var(--text-tertiary)" }}>Fills the box only — check it, then send.</span>
      {err && <span className="text-[11px] w-full" style={{ color: "var(--danger)" }}>{err}</span>}
    </div>
  );
}
