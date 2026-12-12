"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Loader2, Play, Square } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import { aggregate, compareModelStats, modelStats, BENCH_FIELDS, type BenchmarkReport, type ItemScore, type ModelStats } from "@/lib/benchmark";
import { COMPARE_MODELS } from "@/lib/ai-models";

interface Row {
  itemId: string;
  model?: string;
  ms?: number;
  visionMs?: number;
  costUsd?: number | null;
  skipped?: string;
  error?: string;
  gold?: { title: string; categoryPath: string; specifics: Record<string, string[]> };
  pred?: { title: string; categoryPath: string | null; specifics: Record<string, string[]>; ready: boolean };
  score?: ItemScore;
}

/**
 * Accuracy benchmark (read-only): runs the listing AI on photos of Sel's
 * own live listings and compares with Sel's hand-made title, category and
 * specifics. Nothing on eBay is changed. Each item costs one AI analysis.
 */
export default function BenchmarkPage() {
  const [n, setN] = useState(40);
  const [model, setModel] = useState("");
  const [compare, setCompare] = useState("");
  // Link presets (e.g. /benchmark?compare=gpt-6-luna&n=15), read once after the first render.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const clean = (v: string | null) => (v ?? "").replace(/[^a-z0-9.\-:]/gi, "").slice(0, 60);
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of the link's presets */
    if (q.get("n")) setN(Math.max(1, Math.min(60, Number(q.get("n")) || 40)));
    if (q.get("model")) setModel(clean(q.get("model")));
    if (q.get("compare")) setCompare(clean(q.get("compare")));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  const [source, setSource] = useState<"live" | "listflow">("live");
  const [rows, setRows] = useState<Row[]>([]);
  const [rowsB, setRowsB] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const stop = useRef(false);

  const scores = rows.map((r) => r.score).filter((s): s is ItemScore => !!s);
  const report: BenchmarkReport | null = scores.length ? aggregate(scores) : null;
  const modelA = model || rows.find((r) => r.model)?.model || "app default";
  const stats: ModelStats | null = rows.length ? modelStats(modelA, rows) : null;
  const cmp = compare && rowsB.length ? compareModelStats(rows, rowsB, modelA, compare) : null;

  async function run() {
    // Each item is one AI call (two when comparing models): say so first.
    const calls = n * (compare ? 2 : 1);
    if (!(await confirmAction({ title: `Use up to ${calls} AI calls?`, message: `This runs the AI on ${n} of your listings${compare ? " with two models" : ""}. It counts toward this month's AI limit and costs a little. It never changes a listing.`, confirmLabel: "Run benchmark" }))) return;
    stop.current = false;
    setRunning(true);
    setRows([]);
    setRowsB([]);
    try {
      setStatus("Picking listings…");
      const s = await apiFetch<{ ids: string[]; total: number }>(`/api/benchmark/sample?n=${n}${source === "listflow" ? "&source=listflow" : ""}`);
      if (!s.ids.length) { setStatus(source === "listflow" ? "No listings published from Listflow yet — use “All live listings”." : "No live listings found."); return; }
      let i = 0;
      const out: Row[] = [];
      const outB: Row[] = [];
      const runOne = (id: string, m: string) =>
        apiFetch<Row>("/api/benchmark/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId: id, model: m || undefined }) }).catch((e): Row => ({ itemId: id, model: m, error: (e as Error).message }));
      async function worker() {
        while (i < s.ids.length && !stop.current) {
          const id = s.ids[i++];
          setStatus(`Analyzing ${out.length + 1} of ${s.ids.length} (from ${s.total} ${source === "listflow" ? "listings you published from Listflow" : "active listings"})${compare ? ` with 2 models` : ""}…`);
          // Same item, both models, one after the other (fair latency).
          const r = await runOne(id, model);
          out.push(r);
          setRows([...out]);
          if (compare && !r.skipped) {
            outB.push(await runOne(id, compare));
            setRowsB([...outB]);
          }
        }
      }
      await Promise.all([worker(), worker()]);
      setStatus(stop.current ? "Stopped." : "Done.");
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  function download() {
    const blob = new Blob([JSON.stringify({ model: model || "default", source, report, stats, rows, ...(compare ? { compare, comparison: cmp, rowsB } : {}) }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `listflow-benchmark-${new Date().toISOString().slice(0, 10)}${model ? `-${model}` : ""}.json`;
    a.click();
  }

  return (
    <main className="min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-16">
      <div className="flex items-center gap-3 mb-4">
        <Link href="/settings" className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} aria-label="Back"><ArrowLeft className="w-4 h-4" /></Link>
        <div>
          <h1 className="text-xl font-medium">Listing accuracy benchmark</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Read-only: compares the AI with your own live listings. Nothing on eBay changes.</p>
        </div>
      </div>

      <div className="card p-4 mb-4 flex flex-wrap items-end gap-3">
        <label className="text-xs" style={{ color: "var(--text-secondary)" }}>Listings to test
          <input className="input w-24 mt-1" inputMode="numeric" value={n} onChange={(e) => setN(Math.max(1, Math.min(60, Number(e.target.value.replace(/\D/g, "")) || 1)))} />
        </label>
        <label className="text-xs" style={{ color: "var(--text-secondary)" }}>Ground truth
          <select className="input w-56 mt-1" value={source} onChange={(e) => setSource(e.target.value as "live" | "listflow")}>
            <option value="live">All live listings</option>
            <option value="listflow">Listed from Listflow (your corrected versions)</option>
          </select>
        </label>
        <label className="text-xs" style={{ color: "var(--text-secondary)" }}>Vision model (blank = app default)
          <input className="input w-48 mt-1" placeholder="e.g. gpt-4o" list="bench-models" value={model} onChange={(e) => setModel(e.target.value.trim())} />
        </label>
        <label className="text-xs" style={{ color: "var(--text-secondary)" }}>Compare with (optional)
          <input className="input w-48 mt-1" placeholder="e.g. gpt-6-luna" list="bench-models" value={compare} onChange={(e) => setCompare(e.target.value.trim())} />
        </label>
        <datalist id="bench-models">{COMPARE_MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        {running ? (
          <button type="button" className="btn" onClick={() => { stop.current = true; }}><Square className="w-4 h-4" /> Stop</button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void run()}><Play className="w-4 h-4" /> Run benchmark</button>
        )}
        {rows.length > 0 && !running && <button type="button" className="btn" onClick={download}><Download className="w-4 h-4" /> Download results</button>}
        <p className="text-xs w-full flex items-center gap-2" style={{ color: "var(--text-secondary)" }}>{running && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{status}</p>
      </div>

      {stats && (
        <div className="card p-4 mb-4 text-sm overflow-x-auto">
          <p className="font-semibold mb-2">Cost and speed{cmp ? " (items both models finished)" : ""}</p>
          <table className="w-full text-left tabular-nums">
            <thead><tr style={{ color: "var(--text-tertiary)" }}><th className="pr-3 font-normal">Model</th><th className="pr-3 font-normal">Items</th><th className="pr-3 font-normal">Field accuracy</th><th className="pr-3 font-normal">Category exact</th><th className="pr-3 font-normal">Title</th><th className="pr-3 font-normal">$ / item</th><th className="pr-3 font-normal">$ / 1,000</th><th className="pr-3 font-normal">Avg time</th><th className="font-normal">p90 time</th></tr></thead>
            <tbody>
              {(cmp ? [cmp.a, cmp.b] : [stats]).map((m) => (
                <tr key={m.model}>
                  <td className="pr-3 font-medium">{m.model}</td>
                  <td className="pr-3">{m.items}{m.errors ? ` (+${m.errors} failed)` : ""}</td>
                  <td className="pr-3">{m.report?.overallFieldAccuracy ?? "—"}%</td>
                  <td className="pr-3">{m.report?.categoryExact ?? "—"}%</td>
                  <td className="pr-3">{m.report?.titleScore ?? "—"}</td>
                  <td className="pr-3">{m.costPerItem != null ? `$${m.costPerItem.toFixed(4)}` : "unknown price"}</td>
                  <td className="pr-3">{m.costPer1000 != null ? `$${m.costPer1000.toFixed(2)}` : "—"}</td>
                  <td className="pr-3">{m.avgMs != null ? `${(m.avgMs / 1000).toFixed(1)}s` : "—"}</td>
                  <td>{m.p90Ms != null ? `${(m.p90Ms / 1000).toFixed(1)}s` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {cmp && cmp.lines.length > 0 && <ul className="mt-2 text-xs list-disc pl-4" style={{ color: "var(--text-secondary)" }}>{cmp.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
          <p className="mt-2 text-[11px]" style={{ color: "var(--text-tertiary)" }}>Cost = OpenAI&apos;s token counts × list price (checked Dec 2026; confirm on openai.com/api/pricing). Includes the text pass. Ground truth = your own final listing on eBay. Changing the app&apos;s model is a Vercel setting (OPENAI_VISION_MODEL); this page never changes it.</p>
        </div>
      )}

      {report && (
        <div className="grid lg:grid-cols-3 gap-4 mb-4">
          <div className="card p-4 text-sm">
            <p className="font-semibold mb-2">Summary ({report.items} listings)</p>
            <p>Category exact: <b>{report.categoryExact}%</b> · same branch: <b>{report.categoryBranch}%</b></p>
            <p>Field accuracy (all fields): <b>{report.overallFieldAccuracy ?? "—"}%</b></p>
            <p>Required specifics complete: <b>{report.requiredComplete}%</b></p>
            <p>Title quality: <b>{report.titleScore}/100</b></p>
            <p>Marked Ready: <b>{report.ready}%</b>{report.readyPrecision != null && <> · Ready and right: <b>{report.readyPrecision}%</b></>}</p>
          </div>
          <div className="card p-4 text-sm">
            <p className="font-semibold mb-2">By field</p>
            {BENCH_FIELDS.map((f) => (
              <p key={f} className="flex justify-between"><span>{f}</span><span className="tabular-nums">{report.fieldAccuracy[f].accuracy ?? "—"}{report.fieldAccuracy[f].accuracy != null ? "%" : ""} <span style={{ color: "var(--text-tertiary)" }}>({report.fieldAccuracy[f].compared})</span></span></p>
            ))}
          </div>
          <div className="card p-4 text-sm">
            <p className="font-semibold mb-2">Top errors</p>
            {report.topErrors.map((e) => <p key={e.error} className="flex justify-between"><span>{e.error}</span><span>{e.count}</span></p>)}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {rows.map((r) => (
          <div key={r.itemId} className="card p-3 text-xs">
            <p className="font-semibold">#{r.itemId} {r.skipped && `— skipped: ${r.skipped}`}{r.error && <span style={{ color: "var(--danger)" }}> — {r.error}</span>}</p>
            {r.gold && r.pred && (
              <div className="grid lg:grid-cols-2 gap-2 mt-1">
                <div><p style={{ color: "var(--text-tertiary)" }}>Yours</p><p>{r.gold.title}</p><p style={{ color: "var(--text-tertiary)" }}>{r.gold.categoryPath}</p></div>
                <div><p style={{ color: "var(--text-tertiary)" }}>AI {r.pred.ready ? "· Ready" : "· Needs a look"}</p><p>{r.pred.title}</p><p style={{ color: "var(--text-tertiary)" }}>{r.pred.categoryPath}</p></div>
              </div>
            )}
            {r.score && r.score.errors.length > 0 && <p className="mt-1" style={{ color: "var(--danger)" }}>{r.score.errors.join(" · ")}</p>}
            {(() => {
              const b = rowsB.find((x) => x.itemId === r.itemId);
              if (!b) return null;
              return <p className="mt-1" style={{ color: "var(--text-secondary)" }}><b>{compare}:</b> {b.error ? <span style={{ color: "var(--danger)" }}>{b.error}</span> : <>{b.pred?.title} {b.score && b.score.errors.length > 0 ? `· ${b.score.errors.join(" · ")}` : "· all checked fields right"}</>}</p>;
            })()}
          </div>
        ))}
      </div>
    </main>
  );
}
