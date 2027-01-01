"use client";

// The one-tap questions for an item that isn't Ready (quick-questions.ts):
// on the review card and on the short rows of Review & list. An answer that
// went through takes its question away; one that didn't says why.
import { useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import type { QuickKey, QuickQuestion } from "@/lib/quick-questions";

export default function QuickAnswers({ questions, onAnswer, disabled }: {
  questions: QuickQuestion[];
  /** Saves the answer; returns an error message or null. */
  onAnswer: (key: QuickKey, value: string) => Promise<string | null>;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ key: QuickKey; text: string } | null>(null);
  if (!questions.length) return null;
  const answer = async (key: QuickKey, value: string) => {
    setBusy(`${key}:${value}`);
    setErr(null);
    const e = await onAnswer(key, value).catch(() => "That didn't go through. Try again.");
    setBusy(null);
    if (e) setErr({ key, text: e });
  };
  return (
    <div className="rounded-xl px-3 py-2 flex flex-col gap-2" data-testid="quick-answers" data-lf-tap="answers" data-own-keys
      style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
      {questions.map((q) => (
        <div key={q.key} data-testid={`quick-${q.key}`}>
          <p className="text-sm leading-snug" style={{ color: "var(--warning-text)" }}>{q.text}</p>
          <div className="flex flex-wrap gap-2 mt-1.5">
            {q.choices.map((c) => (
              <button key={c.value} type="button" className="btn text-sm min-h-[44px] px-3 flex-1 min-w-[72px]" disabled={disabled || busy !== null} onClick={() => void answer(q.key, c.value)}>
                {busy === `${q.key}:${c.value}` && <Loader2 className="w-4 h-4 animate-spin" />} {c.label}
              </button>
            ))}
          </div>
          {q.link && (
            <a href={q.link.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold underline" style={{ color: "var(--warning-text)" }}>
              {q.link.label} <ExternalLink className="w-4 h-4" />
            </a>
          )}
          {err?.key === q.key && <p className="text-xs mt-1" role="alert" style={{ color: "var(--danger)" }}>{err.text}</p>}
        </div>
      ))}
    </div>
  );
}
