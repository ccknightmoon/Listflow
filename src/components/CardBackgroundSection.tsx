"use client";

// Thank-you card → "Background art": thin patterns that fill the empty space
// (border, corners or the whole card with clear space behind the words).
// Off by default. Three ways to use them: one pattern, "Mix it up" (a
// different one on every card) and "Take turns" (the seller's picks, in
// order). Swatches are drawn by the same code that prints them.

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Dices, X } from "lucide-react";
import {
  backgroundPool, BG_CATEGORIES, BG_FRAMES, BG_MODES, BG_PATTERNS, BG_PLACEMENTS, BG_STRENGTHS, inHolidaySeason,
  isBackgroundOn, MAX_PICKS, patternCategory, patternLabel, POPULAR, swatchLayer,
  type BgCategory, type BgMode, type CardBackground,
} from "@/lib/card-patterns";
import { paintBits } from "@/lib/thank-you-card-render";
import type { BitPage } from "@/lib/pdf-1bit";

const SWATCH_DOTS = 160;
type Tab = BgCategory | "popular";

function Swatch({ id, strength }: { id: string; strength: CardBackground["strength"] }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (ref.current) paintBits(ref.current, { black: swatchLayer(id, strength, SWATCH_DOTS), width: SWATCH_DOTS, height: SWATCH_DOTS });
  }, [id, strength]);
  return <canvas ref={ref} aria-hidden className="w-full aspect-square block rounded" style={{ background: "#fff" }} />;
}

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className="text-xs px-3 min-h-[36px] rounded-full font-medium"
          style={{ background: value === o.id ? "var(--accent)" : "var(--glass)", color: value === o.id ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const placementShort = (v: CardBackground) => BG_PLACEMENTS.find((p) => p.id === v.placement)?.short ?? "";
const strengthWord = (v: CardBackground) => (v.strength === "light" ? "Light" : "Medium");

/** One line saying what's on, for the folded section. */
export function backgroundSummary(v: CardBackground): string {
  if (!isBackgroundOn(v)) return (v.mode ?? "one") === "rotate" ? "Take turns: pick 2 or more patterns." : "Fill the empty space with a pattern. Off now.";
  const tail = `${placementShort(v)} · ${strengthWord(v)}`;
  if (v.mode === "random") {
    const on = v.kinds?.length ? BG_CATEGORIES.filter((c) => v.kinds!.includes(c.id)) : BG_CATEGORIES;
    const off = BG_CATEGORIES.filter((c) => !on.includes(c));
    const kinds = !off.length ? "all kinds" : on.length > off.length ? `all but ${off.map((c) => c.label).join(", ")}` : on.map((c) => c.label).join(", ");
    return `Mix it up (${kinds}) · ${tail}`;
  }
  if (v.mode === "rotate") {
    const picks = v.picks ?? [];
    const names = picks.slice(0, 3).map(patternLabel).join(", ") + (picks.length > 3 ? ` +${picks.length - 3}` : "");
    return `Takes turns: ${names} · ${tail}`;
  }
  return `${patternLabel(v.pattern)} · ${tail}`;
}

export default function CardBackgroundSection({ value, onChange, card, couponOn, photoLogo }: {
  value: CardBackground;
  onChange: (v: CardBackground) => void;
  /** Latest preview render (shown small inside the open section). */
  card: BitPage | null;
  couponOn: boolean;
  photoLogo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(() => patternCategory(value.pattern) ?? "popular");
  const [note, setNote] = useState<string | null>(null);
  const mini = useRef<HTMLCanvasElement | null>(null);
  const mode: BgMode = value.mode ?? "one";
  const picks = value.picks ?? [];
  const kinds = value.kinds ?? [];
  const on = isBackgroundOn(value);
  const set = (patch: Partial<CardBackground>) => { setNote(null); onChange({ ...value, ...patch }); };

  useEffect(() => {
    if (open && card && mini.current) paintBits(mini.current, card);
  }, [open, card]);

  const inTab = tab === "popular" ? POPULAR.map((id) => BG_PATTERNS.find((p) => p.id === id)!).filter(Boolean) : BG_PATTERNS.filter((p) => p.category === tab);
  const surprise = () => {
    const pool = BG_PATTERNS.filter((p) => p.id !== value.pattern);
    const p = pool[Math.floor(Math.random() * pool.length)];
    if (p) { set({ pattern: p.id }); setTab(p.category); }
  };

  const pickMode = (m: BgMode) => {
    if (m === mode) return;
    if (m === "rotate") {
      // Start the picks with the pattern already chosen.
      const seed = picks.length ? picks : value.pattern !== "none" ? [value.pattern] : [];
      set({ mode: m, picks: seed });
    } else if (m === "one") {
      set({ mode: m, pattern: value.pattern !== "none" ? value.pattern : picks[0] ?? "none" });
    } else {
      set({ mode: m, pattern: value.pattern !== "none" ? value.pattern : backgroundPool({ ...value, mode: m })[0] ?? "none" });
    }
  };

  const togglePick = (id: string) => {
    if (picks.includes(id)) {
      const next = picks.filter((p) => p !== id);
      set({ picks: next, pattern: next[0] ?? value.pattern });
      return;
    }
    if (picks.length >= MAX_PICKS) { setNote(`That's the most (${MAX_PICKS}). Remove one to add another.`); return; }
    const next = [...picks, id];
    set({ picks: next, pattern: next[0] });
  };

  const toggleKind = (k: BgCategory) => {
    const all = kinds.length === 0;
    const current = all ? BG_CATEGORIES.map((c) => c.id) : kinds;
    const next = current.includes(k) ? current.filter((c) => c !== k) : [...current, k];
    if (!next.length) { setNote("Keep at least one kind."); return; }
    set({ kinds: next.length === BG_CATEGORIES.length ? [] : next });
  };

  const tabCount = (t: Tab) => (mode === "rotate" ? picks.filter((id) => (t === "popular" ? POPULAR.includes(id) : patternCategory(id) === t)).length : 0);
  const pool = backgroundPool(value);
  const season = inHolidaySeason(new Date());

  return (
    <div className="flex flex-col gap-2 rounded-lg p-3 min-w-0" style={{ border: "1px solid var(--glass-line)" }}>
      <button type="button" className="w-full flex items-center justify-between gap-2 text-sm font-medium text-left min-h-[36px]" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="ty-bg">
        <span>Background art</span>
        <ChevronDown className="w-4 h-4 flex-none transition-transform" style={{ transform: open ? "rotate(180deg)" : undefined }} />
      </button>
      {!open && <p className="text-xs -mt-1 break-words" style={{ color: "var(--text-tertiary)" }}>{backgroundSummary(value)}</p>}
      {open && (
        <div className="flex flex-col gap-3 min-w-0" data-testid="ty-bg-panel">
          <div role="radiogroup" aria-label="How patterns are used" className="grid grid-cols-3 gap-1 p-1 rounded-xl" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} data-testid="ty-bg-modes">
            {BG_MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => pickMode(m.id)}
                className="text-xs font-medium rounded-lg min-h-[44px] px-1 leading-tight"
                style={{ background: mode === m.id ? "var(--accent)" : "transparent", color: mode === m.id ? "#fff" : "var(--text-secondary)" }}>
                {m.label}
              </button>
            ))}
          </div>

          {mode === "one" && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs min-w-0 flex-1 basis-40" style={{ color: "var(--text-secondary)" }}>Pick a pattern. Words always get a clear space, so they stay easy to read.</p>
              <button type="button" className="btn text-xs min-h-[36px] flex-none" onClick={surprise}><Dices className="w-3.5 h-3.5" /> Surprise me</button>
            </div>
          )}

          {mode === "random" && (
            <div className="flex flex-col gap-2" data-testid="ty-bg-random">
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Every card gets a different pattern. Turn kinds off to leave them out.</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kinds in the mix">
                {BG_CATEGORIES.map((c) => {
                  const inMix = kinds.length === 0 || kinds.includes(c.id);
                  return (
                    <button key={c.id} type="button" aria-pressed={inMix} onClick={() => toggleKind(c.id)}
                      className="text-xs px-3 min-h-[36px] rounded-full inline-flex items-center gap-1"
                      style={{ background: inMix ? "var(--accent)" : "var(--bg-surface)", color: inMix ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
                      {inMix && <Check className="w-3 h-3" />}{c.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
                Picks from {pool.length} patterns.{season ? "" : " Snowflakes, trees and gifts join from Nov 15 to Jan 5."}
              </p>
            </div>
          )}

          {mode === "rotate" && (
            <div className="flex flex-col gap-1.5" data-testid="ty-bg-picks">
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Tap patterns to add them. Cards take turns in this order, then start over.</p>
              <p className="text-sm font-medium">Your picks ({picks.length} of {MAX_PICKS})</p>
              {picks.length > 0 ? (
                <div className="flex gap-2 overflow-x-auto pb-1 min-w-0">
                  {picks.map((id, k) => (
                    <div key={id} className="relative flex-none" style={{ width: 52 }}>
                      <div className="rounded p-0.5" style={{ border: "1px solid var(--glass-line)", background: "var(--bg-surface)" }}><Swatch id={id} strength={value.strength} /></div>
                      <span className="absolute top-0.5 left-0.5 text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center" style={{ background: "var(--accent)", color: "#fff" }}>{k + 1}</span>
                      <button type="button" aria-label={`Remove ${patternLabel(id)}`} onClick={() => togglePick(id)}
                        className="absolute -top-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--bg-surface)", border: "1px solid var(--glass-line)" }}>
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              {picks.length < 2 && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Pick at least 2 patterns to take turns.</p>}
            </div>
          )}

          {note && <p className="text-xs" role="status" style={{ color: "var(--warning, #b45309)" }}>{note}</p>}

          {mode !== "random" && (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1 min-w-0" role="tablist" aria-label="Pattern kinds">
                {([{ id: "popular", label: "Popular" }, ...BG_CATEGORIES] as Array<{ id: Tab; label: string }>).map((c) => {
                  const n = tabCount(c.id);
                  return (
                    <button key={c.id} type="button" role="tab" aria-selected={tab === c.id} onClick={() => setTab(c.id)}
                      className="text-xs px-3 min-h-[36px] rounded-full flex-none whitespace-nowrap"
                      style={{ background: tab === c.id ? "var(--accent)" : "var(--bg-surface)", color: tab === c.id ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
                      {c.label}{n > 0 ? ` · ${n}` : ""}
                    </button>
                  );
                })}
              </div>
              <div role={mode === "rotate" ? "group" : "radiogroup"} aria-label="Pattern" className="grid grid-cols-3 sm:grid-cols-5 gap-2" data-testid="ty-bg-patterns">
                {[...(mode === "one" ? [{ id: "none", label: "None" }] : []), ...inTab].map((p) => {
                  const order = mode === "rotate" ? picks.indexOf(p.id) : -1;
                  const picked = mode === "rotate" ? order >= 0 : value.pattern === p.id || (p.id === "none" && !on);
                  return (
                    <button key={p.id} type="button" role={mode === "rotate" ? undefined : "radio"}
                      aria-checked={mode === "rotate" ? undefined : picked} aria-pressed={mode === "rotate" ? picked : undefined}
                      onClick={() => (mode === "rotate" ? togglePick(p.id) : set({ pattern: p.id }))}
                      className="relative flex flex-col gap-1 p-1.5 rounded-lg text-left min-w-0"
                      style={{ background: "var(--bg-surface)", border: picked ? "2px solid var(--accent)" : "1px solid var(--glass-line)" }}>
                      {p.id === "none"
                        ? <span className="w-full aspect-square rounded flex items-center justify-center text-xs" style={{ background: "#fff", color: "#666" }}>Plain</span>
                        : <Swatch id={p.id} strength={value.strength} />}
                      <span className="text-[11px] leading-tight break-words" style={{ color: "var(--text-secondary)" }}>{p.label}</span>
                      {picked && (order >= 0
                        ? <span className="absolute top-1 right-1 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center" style={{ background: "var(--accent)", color: "#fff" }}>{order + 1}</span>
                        : <Check className="absolute top-1 right-1 w-4 h-4 rounded-full p-0.5" style={{ background: "var(--accent)", color: "#fff" }} />)}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {on && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">Where</p>
                <Chips label="Where the pattern goes" value={value.placement} options={BG_PLACEMENTS} onChange={(v) => set({ placement: v })} />
                {mode !== "one" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Same for every pattern, so every card has the same room for words.</p>}
                {value.placement === "border" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Recommended. The border takes a little room, so long notes may print a bit smaller.</p>}
                {value.placement === "full" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Words, logo{couponOn ? " and the coupon box" : ""} get a clear space behind them.</p>}
                {value.placement === "full" && photoLogo && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Photo-style logos look best with Border or Corners.</p>}
              </div>
              {value.placement === "border" && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium">Edge line</p>
                  <Chips label="Line inside the border" value={value.frame ?? "line"} options={BG_FRAMES} onChange={(v) => set({ frame: v })} />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">How dark</p>
                <Chips label="How dark" value={value.strength} options={BG_STRENGTHS} onChange={(v) => set({ strength: v })} />
                <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Light is easiest on label printers. Medium uses thicker lines.</p>
              </div>
              <div className="flex items-end gap-3">
                <canvas ref={mini} aria-label="Small preview with the pattern" style={{ width: 96, height: 144, background: "#fff", border: "1px solid var(--glass-line)", borderRadius: 4 }} />
                <div className="flex flex-col gap-1 min-w-0">
                  {mode !== "one" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Tap Show next under the big preview to see the others.</p>}
                  <button type="button" className="text-xs underline min-h-[32px] text-left" onClick={() => set({ mode: "one", pattern: "none" })}>No background</button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
