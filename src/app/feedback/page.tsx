"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, RefreshCw, Star } from "lucide-react";
import { BuyerTabs } from "@/components/buyers/BuyerTabs";
import { Row } from "@/components/V3Settings";
import { useSpeedSettings } from "@/components/SpeedSettings";
import { goBack } from "@/lib/back-nav";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import type { ReceivedFeedback } from "@/lib/ebay-feedback";

type Open = ReceivedFeedback & { draft: string };
interface FeedbackResponse {
  open?: Open[];
  counts?: { positive: number; neutral: number; negative: number };
  awaiting?: number | null;
  needsPermission?: boolean;
  connect?: boolean;
  error?: string;
}

/** Plan item 28: neutral/negative feedback with reply drafts, and positive feedback for buyers. */
export default function FeedbackPage() {
  const router = useRouter();
  const [data, setData] = useState<FeedbackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { s, save } = useSpeedSettings();

  async function load() {
    setLoading(true);
    try {
      const d = await apiFetch<FeedbackResponse>("/api/ebay/feedback");
      setData((prev) => (d.error && prev?.open ? { ...prev, error: d.error } : d));
    } catch (e) {
      setData((prev) => ({ ...(prev ?? {}), error: (e as Error).message || "Couldn't load feedback." }));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  async function reply(f: Open) {
    const text = (texts[f.feedbackId] ?? f.draft).trim();
    if (!(await confirmAction({ title: "Post this reply?", message: "Replies show publicly under the buyer's feedback, and eBay allows only one.", confirmLabel: "Post reply" }))) return;
    setBusy(f.feedbackId);
    setNote(null);
    try {
      await apiFetch("/api/ebay/feedback/reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ feedbackId: f.feedbackId, buyer: f.buyer, text }) });
      setData((d) => (d ? { ...d, open: (d.open ?? []).filter((x) => x.feedbackId !== f.feedbackId) } : d));
      setNote("Reply posted.");
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function leaveAll() {
    if (!(await confirmAction({ title: `Leave positive feedback for ${data?.awaiting ?? "all"} buyer${data?.awaiting === 1 ? "" : "s"}?`, message: `Comment: "${s.buyerFeedbackText}"`, confirmLabel: "Leave feedback" }))) return;
    setBusy("leave");
    setNote(null);
    try {
      const r = await apiFetch<{ left: number; failed: number; waiting: number }>("/api/ebay/feedback/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: s.buyerFeedbackText }) });
      setNote(`Left feedback for ${r.left} buyer${r.left === 1 ? "" : "s"}${r.failed ? `, ${r.failed} didn't go through` : ""}.`);
      setData((d) => (d ? { ...d, awaiting: r.waiting } : d));
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const open = data?.open ?? [];
  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1100px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-medium">Feedback</h1>
          {data?.counts && (
            <p className="text-xs text-[var(--text-secondary)]">Last 90 days: {data.counts.positive} positive · {data.counts.neutral} neutral · {data.counts.negative} negative</p>
          )}
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh feedback" className="w-11 h-11 flex items-center justify-center rounded-lg">
          {loading ? <Loader2 className="w-4 h-4 animate-spin text-[var(--text-secondary)]" /> : <RefreshCw className="w-4 h-4 text-[var(--text-secondary)]" />}
        </button>
      </div>

      <BuyerTabs current="/feedback" />

      {data?.needsPermission && (
        <div className="card p-4 mb-4 flex flex-col gap-2" data-testid="feedback-permission">
          <p className="text-sm font-medium">Turn on feedback tools</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Listflow needs eBay&apos;s feedback permission to show feedback, reply to it and leave feedback for buyers. If eBay shows an error, nothing changes: your connection stays as it is.</p>
          <a href="/api/ebay/connect?scopes=feedback" className="btn btn-primary text-sm self-start min-h-[44px] px-4">Allow on eBay</a>
        </div>
      )}
      {data?.connect && <div className="card p-3 mb-3 text-sm">eBay isn&apos;t connected. <a className="underline" href="/settings?s=ebay">Connect eBay</a></div>}
      {data?.error && <div className="card p-3 mb-3 text-sm" role="alert">{data.error}</div>}
      {note && <p className="text-xs mb-3" role="status">{note}</p>}

      {!data?.needsPermission && data && !data.connect && (
        <>
          <section className="card p-4 mb-4 flex flex-col gap-2">
            <div className="flex items-center gap-2"><Star className="w-4 h-4" /><p className="text-sm font-medium">Feedback for your buyers</p></div>
            {data.awaiting != null && (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{data.awaiting === 0 ? "Every buyer has feedback from you." : `${data.awaiting} buyer${data.awaiting === 1 ? " is" : "s are"} waiting for feedback.`}</p>
            )}
            {!!data.awaiting && (
              <button type="button" className="btn text-sm self-start" disabled={busy === "leave"} onClick={() => void leaveAll()}>
                {busy === "leave" ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Leave positive feedback for them
              </button>
            )}
            <Row title="Leave it by itself" sub="Once an hour, positive feedback for buyers waiting on it. Paused with your automations." checked={s.autoBuyerFeedback} onChange={(v) => {
              if (!v) return void save({ autoBuyerFeedback: false });
              void confirmAction({ title: "Leave feedback by itself?", message: "Once an hour Listflow leaves positive feedback for buyers who are waiting, with your comment below. eBay only lets sellers leave positive feedback, and it can't be taken back.", confirmLabel: "Turn on" }).then((ok) => ok && save({ autoBuyerFeedback: true }));
            }} />
            <label className="text-xs">Comment
              <input className="input w-full mt-1" maxLength={500} defaultValue={s.buyerFeedbackText} key={s.buyerFeedbackText} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.buyerFeedbackText) void save({ buyerFeedbackText: v }); }} />
            </label>
          </section>

          <h2 className="text-sm font-semibold mb-2">Needs a reply ({open.length})</h2>
          {open.length === 0 && !loading && <div className="card p-4 text-sm">No neutral or negative feedback waiting for a reply.</div>}
          <div className="flex flex-col gap-3">
            {open.map((f) => (
              <div key={f.feedbackId} className="card p-4 flex flex-col gap-2" data-testid="feedback-open">
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded-full font-semibold" style={{ background: f.commentType === "NEGATIVE" ? "var(--danger)" : "var(--warning-bg)", color: f.commentType === "NEGATIVE" ? "#fff" : "var(--text-primary)" }}>{f.commentType === "NEGATIVE" ? "Negative" : "Neutral"}</span>
                  <span style={{ color: "var(--text-secondary)" }}>{f.buyer}{f.enteredAt ? ` · ${new Date(f.enteredAt).toLocaleDateString()}` : ""}</span>
                </div>
                {f.listingTitle && <p className="text-xs truncate" style={{ color: "var(--text-tertiary)" }}>{f.listingTitle}</p>}
                <p className="text-sm">&ldquo;{f.text}&rdquo;</p>
                <label className="text-xs">Your reply (public)
                  <textarea className="input w-full mt-1" rows={3} maxLength={500} value={texts[f.feedbackId] ?? f.draft} onChange={(e) => setTexts((t) => ({ ...t, [f.feedbackId]: e.target.value }))} />
                </label>
                <button type="button" className="btn btn-primary text-sm self-start min-h-[44px] px-4" disabled={busy === f.feedbackId || !(texts[f.feedbackId] ?? f.draft).trim()} onClick={() => void reply(f)}>
                  {busy === f.feedbackId ? <Loader2 className="w-4 h-4 animate-spin" /> : "Post reply"}
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] mt-4" style={{ color: "var(--text-tertiary)" }}>Tip: a calm, factual reply helps future buyers more than the feedback hurts. To ask a buyer to revise feedback, use eBay&apos;s own Feedback revision request.</p>
        </>
      )}
    </main>
  );
}
