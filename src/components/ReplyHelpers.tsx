"use client";

// Under a reply box: "Draft with AI" + saved templates. Both only FILL the
// box -- the seller reads, edits and taps Send themselves.
import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { REPLY_TEMPLATES } from "@/lib/reply-draft";

// Speed plan P2-7: `autoDraft` (the opened question with an empty box)
// drafts once by itself, so a reply is read-edit-Send. Never sends.
export default function ReplyHelpers({ question, itemId, onFill, disabled, autoDraft }: { question: string; itemId: string | null; onFill: (text: string, auto?: boolean) => void; disabled?: boolean; autoDraft?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [aiFilled, setAiFilled] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const autoDone = useRef(false);
  useEffect(() => {
    if (!autoDraft || autoDone.current || disabled || !question) return;
    autoDone.current = true;
    const t = window.setTimeout(() => void draft(true), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened question
  }, [autoDraft, question]);
  // auto=true: the box was empty when it started; the caller only fills it if
  // it's STILL empty, so a draft that arrives late never wipes typing.
  async function draft(auto = false) {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch<{ draft?: string; error?: string }>("/api/ai/reply-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, itemId }) });
      if (r.draft) { onFill(r.draft, auto); setAiFilled(true); } else setErr(r.error ?? "No draft");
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
      <span className="text-[10px] w-full" style={{ color: "var(--text-tertiary)" }}>{busy ? "Drafting a reply from the listing…" : aiFilled ? "AI drafted this from the listing — check it, then send." : "Fills the box only — check it, then send."}</span>
      {err && <span className="text-[11px] w-full" style={{ color: "var(--danger)" }}>{err}</span>}
    </div>
  );
}
