"use client";

// Settings → Automation → Price drops: how much and when (Dec 11, 2026).
// Presets Gentle / Recommended / Faster, or Custom (1-5 steps, days and %
// both going up; the API re-checks with parseSteps). Requests that are
// already waiting keep their amounts; the next plan uses the new schedule.
import { useState } from "react";
import { parseSteps, type LadderStep } from "@/lib/aging";
import { LADDER_PRESETS, ladderExample, ladderPreset, type LadderPreset } from "@/lib/approval-edits";

export default function LadderEditor({ steps, onSave }: { steps: LadderStep[]; onSave: (steps: LadderStep[]) => void | Promise<void> }) {
  const current = ladderPreset(steps);
  const [custom, setCustom] = useState<boolean>(current === "custom");
  const [rows, setRows] = useState<LadderStep[]>(steps.length ? steps : LADDER_PRESETS.recommended.steps);
  const valid = parseSteps(rows);
  const chip = (on: boolean) => (on ? { background: "var(--brand-600)", color: "#fff", borderColor: "var(--brand-600)" } : { background: "var(--glass)", borderColor: "var(--glass-line)" });
  const pick = (k: LadderPreset) => { setCustom(false); setRows(LADDER_PRESETS[k].steps); void onSave(LADDER_PRESETS[k].steps); };
  const shown = custom ? rows : steps;
  return (
    <div className="mt-2" data-testid="ladder-editor">
      <p className="text-xs font-medium">How much, and when</p>
      <div className="flex flex-wrap gap-2 mt-1">
        {(Object.keys(LADDER_PRESETS) as LadderPreset[]).map((k) => (
          <button key={k} type="button" aria-pressed={!custom && current === k} data-testid={`ladder-${k}`} onClick={() => pick(k)} className="min-h-[40px] px-3 rounded-full text-sm border" style={chip(!custom && current === k)}>
            {LADDER_PRESETS[k].label} ({LADDER_PRESETS[k].steps.map((st) => st.percent).join("/")}%)
          </button>
        ))}
        <button type="button" aria-pressed={custom} data-testid="ladder-custom" onClick={() => { setCustom(true); setRows(steps.length ? steps : LADDER_PRESETS.recommended.steps); }} className="min-h-[40px] px-3 rounded-full text-sm border" style={chip(custom)}>Custom</button>
      </div>
      {custom && (
        <div className="mt-2 flex flex-col gap-1.5">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <span>After</span>
              <input className="input py-1 w-16 text-base" inputMode="numeric" aria-label={`Step ${i + 1} days`} value={r.days} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, days: Number(e.target.value.replace(/\D/g, "")) } : x)))} />
              <span>days,</span>
              <input className="input py-1 w-14 text-base" inputMode="numeric" aria-label={`Step ${i + 1} percent`} value={r.percent} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, percent: Number(e.target.value.replace(/\D/g, "")) } : x)))} />
              <span>% off</span>
              {rows.length > 1 && <button type="button" className="underline" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          <div className="flex flex-wrap gap-3 items-center">
            {rows.length < 5 && <button type="button" className="underline" onClick={() => { const l = rows[rows.length - 1]; setRows([...rows, { days: (l?.days ?? 30) + 30, percent: Math.min(50, (l?.percent ?? 10) + 5) }]); }}>Add a step</button>}
            <button type="button" className="btn text-xs min-h-[36px] px-3" disabled={!valid} data-testid="ladder-save" onClick={() => valid && void onSave(valid)}>Save schedule</button>
          </div>
          {!valid && <p style={{ color: "var(--danger)" }}>Days 7–365 and 5–50% off, each step later and deeper than the one before.</p>}
        </div>
      )}
      {(custom ? valid : shown) && <p className="text-[11px] mt-1" style={{ color: "var(--text-secondary)" }}>{ladderExample((custom ? valid : shown)!)}</p>}
      <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Off the original price, one step at a time, at least 2 weeks apart. Always: never below your floor or cost, at most $50 per step, items $150+ always ask. Requests already waiting keep their amounts.</p>
    </div>
  );
}
