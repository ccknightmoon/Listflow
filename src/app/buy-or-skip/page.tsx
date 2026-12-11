"use client";

// Buy or skip (advisor idea 7): a quick check at the rag house. Type a
// brand / kind or snap the tag, and see how items like it did in YOUR
// store: how many sold, for how much, how fast, and how many still sit.
// Read-only; the photo isn't saved.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Camera, Loader2 } from "lucide-react";
import { goBack } from "@/lib/back-nav";
import type { BuyAnswer, BuyQuery } from "@/lib/buy-or-skip";

type Resp = BuyAnswer & { query: BuyQuery; fromPhoto: boolean };

const VERDICT_STYLE: Record<BuyAnswer["verdict"], { bg: string; fg: string; label: string }> = {
  buy: { bg: "var(--success-bg, rgba(34,197,94,0.12))", fg: "var(--success)", label: "Buy" },
  maybe: { bg: "var(--warning-bg)", fg: "var(--warning-text)", label: "Maybe" },
  skip: { bg: "var(--danger-bg, rgba(239,68,68,0.12))", fg: "var(--danger)", label: "Skip" },
  unknown: { bg: "var(--glass)", fg: "var(--text-secondary)", label: "Not sure" },
};

const usd = (x: number) => `$${x.toFixed(2)}`;

function AnswerView({ a }: { a: Resp }) {
  const v = VERDICT_STYLE[a.verdict];
  return (
    <section className="card p-4 flex flex-col gap-2" data-testid="buy-answer">
      <span className="text-xs font-semibold uppercase tracking-wide self-start px-2 py-1 rounded" style={{ background: v.bg, color: v.fg }}>{v.label}</span>
      <h2 className="text-base font-semibold">{a.headline}</h2>
      {a.fromPhoto && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Read from the photo: {[a.query.brand, a.query.kind, a.query.words].filter(Boolean).join(" · ")}</p>}
      <ul className="text-sm flex flex-col gap-1">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      {a.sold && a.sold.matches.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium mt-1">Your sales like it</p>
          {a.sold.matches.map((m) => (
            <p key={`${m.listingId}-${m.soldAt}`} className="text-xs flex gap-2" style={{ color: "var(--text-secondary)" }}>
              <span className="flex-1 truncate">{m.title}</span>
              <span className="whitespace-nowrap">{usd(m.price)}{m.daysToSell !== null ? ` · ${m.daysToSell}d` : ""}</span>
            </p>
          ))}
        </div>
      )}
      <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Based only on your own sales and listings.</p>
    </section>
  );
}

export default function BuyOrSkipPage() {
  const router = useRouter();
  const [brand, setBrand] = useState("");
  const [kind, setKind] = useState("");
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Resp | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function ask(photo?: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/sourcing/buy-or-skip", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brand, kind, words, ...(photo ? { photo } : {}) }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || typeof j.verdict !== "string") { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check that. Try again."); return; }
      setAnswer(j);
    } catch {
      setErr("Couldn't check that. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function onPhoto(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const { processPhoto } = await import("@/lib/photo-pipeline-client");
      const p = await processPhoto(f, { fix: false, maxDim: 768, quality: 0.8 });
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error("read"));
        fr.readAsDataURL(p.blob);
      });
      await ask(dataUrl);
    } catch {
      setErr("Couldn't use that photo. Type the brand and kind instead.");
      setBusy(false);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[700px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8 flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-medium">Buy or skip</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>How items like this did in your store.</p>
        </div>
      </div>

      <form className="card p-4 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <input className="input text-base" placeholder="Brand (e.g. Harley-Davidson)" value={brand} onChange={(e) => setBrand(e.target.value)} autoCapitalize="words" />
        <input className="input text-base" placeholder="Kind (e.g. t-shirt, jacket)" value={kind} onChange={(e) => setKind(e.target.value)} />
        <input className="input text-base" placeholder="Other words (optional: print, team, era)" value={words} onChange={(e) => setWords(e.target.value)} />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary flex-1 py-3" disabled={busy || !(brand.trim() || kind.trim() || words.trim())}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin inline" /> : "Check"}
          </button>
          <button type="button" className="btn flex-1 py-3 flex items-center justify-center gap-2" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Camera className="w-4 h-4" /> Snap the tag
          </button>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onPhoto(e.target.files?.[0])} />
        </div>
        <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>A photo uses one AI read and isn&apos;t saved.</p>
      </form>

      {err && <p className="text-sm" role="alert">{err}</p>}
      {answer && <AnswerView a={answer} />}
    </main>
  );
}
