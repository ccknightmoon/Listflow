"use client";

// One buyer review (Buyers -> Reviews). A review that needs an answer opens
// with the suggested reply already in the box; plain praise only shows a
// quiet "Say thanks". Posting always asks first (see the page).
import { useState } from "react";
import { Loader2, Minus, Send, Shirt, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { FEEDBACK_MAX, type ReviewCardData } from "@/lib/review-replies";

const RATING = {
  POSITIVE: { label: "Positive", Icon: ThumbsUp, color: "var(--success)" },
  NEUTRAL: { label: "Neutral", Icon: Minus, color: "var(--warning-text)" },
  NEGATIVE: { label: "Negative", Icon: ThumbsDown, color: "var(--danger)" },
} as const;

function when(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days <= 0) return "Today";
  if (days < 30) return days === 1 ? "Yesterday" : `${days} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export interface ReviewCardProps {
  review: ReviewCardData;
  /** What's in the box; undefined = the suggestion, untouched. */
  text: string | undefined;
  busy: boolean;
  error?: string | null;
  onText: (text: string) => void;
  onPost: (text: string) => void;
  onNoReply: () => void;
}

export default function ReviewCard({ review: r, text, busy, error, onText, onPost, onNoReply }: ReviewCardProps) {
  const [open, setOpen] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { label, Icon, color } = RATING[r.commentType];
  const canReply = !r.replied && !r.automated;
  const showBox = canReply && (r.needsReply || open);
  const value = text ?? r.suggestion;

  async function another() {
    setThinking(true);
    setNote(null);
    try {
      const d = await apiFetch<{ draft?: string; error?: string }>("/api/ai/reply-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: r.text, itemId: r.listingId, buyer: r.buyer, review: r.commentType }), timeoutMs: 35_000 });
      if (d.draft) onText(d.draft.slice(0, FEEDBACK_MAX));
      else setNote("Couldn't write a new suggestion. Edit this one or try again.");
    } catch (e) {
      setNote((e as Error).message || "Couldn't write a new suggestion. Edit this one or try again.");
    } finally {
      setThinking(false);
    }
  }

  return (
    <article className="card p-4 flex flex-col gap-2.5" data-testid="review-card">
      <div className="flex items-start gap-3">
        {r.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={r.thumbnail} alt="" loading="lazy" decoding="async" width={48} height={48} className="w-12 h-12 rounded-md object-cover flex-none" />
        ) : (
          <div className="w-12 h-12 rounded-md bg-[var(--bg-page)] flex items-center justify-center flex-none"><Shirt className="w-5 h-5 text-[var(--text-secondary)]" /></div>
        )}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">
            {r.listingId ? <a href={`https://www.ebay.com/itm/${r.listingId}`} target="_blank" rel="noopener noreferrer">{r.listingTitle || "Item"}</a> : r.listingTitle || "Item"}
          </p>
          <p className="text-xs mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>{[r.buyer, when(r.enteredAt)].filter(Boolean).join(" · ")}</p>
          <p className="text-xs mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1 font-semibold" style={{ color }}><Icon className="w-3.5 h-3.5" aria-hidden /> {label}</span>
            {r.needsReply && r.reason && r.reason !== label && (
              <span className="px-2 py-0.5 rounded-full font-semibold" style={{ background: "var(--warning-bg)", color: "var(--warning-text)" }}>{r.reason}</span>
            )}
          </p>
        </div>
      </div>
      <p className="text-sm whitespace-pre-wrap">{r.text ? <>&ldquo;{r.text}&rdquo;</> : "(no comment)"}</p>

      {r.reply && (
        <div className="rounded-xl p-3 text-sm" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <p className="text-xs font-semibold mb-0.5" style={{ color: "var(--text-secondary)" }}>Your reply</p>
          {r.reply}
        </div>
      )}

      {showBox && (
        <div className="flex flex-col gap-2">
          {r.missing && <p className="text-xs font-medium" role="note" style={{ color: "var(--warning-text)" }}>{r.missing}</p>}
          <label className="text-xs font-semibold">Your reply (public)
            <textarea className="input w-full mt-1 text-sm font-normal" rows={4} maxLength={FEEDBACK_MAX} value={value} disabled={busy || thinking} onChange={(e) => onText(e.target.value)} />
          </label>
          <p className="text-xs flex justify-between gap-2" style={{ color: "var(--text-tertiary)" }}>
            <span>{text === undefined ? "Suggested reply. Edit anything." : "Edit anything before you post."}</span><span className="tabular-nums">{value.length}/{FEEDBACK_MAX}</span>
          </p>
          {(error || note) && <p className="text-xs" role="alert" style={{ color: "var(--danger)" }}>{error || note}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary text-sm min-h-[44px] px-4" disabled={busy || thinking || !value.trim()} onClick={() => onPost(value.trim())}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Post reply
            </button>
            <button type="button" className="btn text-sm min-h-[44px] px-3" disabled={busy || thinking || !r.text} onClick={() => void another()}>
              {thinking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} New suggestion
            </button>
            {r.needsReply ? (
              <button type="button" className="text-sm min-h-[44px] px-2 font-medium" style={{ color: "var(--text-secondary)" }} disabled={busy} onClick={onNoReply}>No reply needed</button>
            ) : (
              <button type="button" className="text-sm min-h-[44px] px-2 font-medium" style={{ color: "var(--text-secondary)" }} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
            )}
          </div>
        </div>
      )}
      {canReply && !showBox && (
        <button type="button" className="text-sm font-semibold self-start min-h-[44px] -my-1.5" style={{ color: "var(--accent-text)" }} onClick={() => setOpen(true)}>{r.reason ? "Reply" : "Say thanks"}</button>
      )}
    </article>
  );
}
