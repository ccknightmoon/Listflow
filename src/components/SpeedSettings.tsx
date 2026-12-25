"use client";

// Settings -> "Listing speed" (speed plan, migration 054, /api/settings/speed).
// SKU card split (ON by default: first or last photo), start analysing by
// itself, default Best Offer floor %, auto-list Ready items (OFF), and an
// optional default cost per item type (blank = none; never needed to list).
import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Row } from "@/components/V3Settings";
import { learnedPosition, type SkuCardMode } from "@/lib/sku-markers";
import { parseSpeedSettings, SPEED_DEFAULTS, costKey, COST_TRACKING_LABELS, type CostTracking, type SpeedSettings } from "@/lib/speed-settings";
import { confirmAction } from "@/lib/confirm";
import BulkFloorCard from "@/components/BulkFloorCard";
import TemplatesEditor from "@/components/TemplatesEditor";

export function useSpeedSettings() {
  const [s, setS] = useState<SpeedSettings>(SPEED_DEFAULTS);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The server switch (AUTO_LIST_ENABLED) must also be on for auto-list to list anything.
  const [autoListLive, setAutoListLive] = useState(true);
  const [bulkFloorLive, setBulkFloorLive] = useState(true);
  useEffect(() => {
    fetch("/api/settings/speed")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.settings) setS(parseSpeedSettings(j.settings));
        if (j && typeof j.autoListLive === "boolean") setAutoListLive(j.autoListLive);
        if (j && typeof j.bulkFloorLive === "boolean") setBulkFloorLive(j.bulkFloorLive);
      })
      .catch(() => {});
  }, []);
  const save = useCallback(async (patch: Partial<SpeedSettings>) => {
    const prev = s;
    setS((x) => ({ ...x, ...patch }));
    setMsg(null);
    setSaving(true);
    const r = await fetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setSaving(false);
    if (!r?.ok) {
      setS(prev);
      setMsg(j?.error ?? "Couldn't save.");
      return false;
    }
    if (j?.settings) setS(parseSpeedSettings(j.settings));
    return true;
  }, [s]);
  return { s, save, msg, saving, autoListLive, bulkFloorLive };
}

const MODES: Array<{ mode: SkuCardMode; title: string; sub: string }> = [
  { mode: "auto", title: "Automatic (recommended)", sub: "Finds your SKU card whether it's the first or the last photo of each item, and learns which you usually do." },
  { mode: "first", title: "Card is the first photo", sub: "Each card starts a new item." },
  { mode: "last", title: "Card is the last photo", sub: "Each card ends its item." },
  { mode: "off", title: "Off", sub: "No card search; photos are grouped by when they were taken, or by AI." },
];

export function SpeedSettingsView({ s, onSave, msg, saving, bulkFloorLive = true }: { s: SpeedSettings; onSave: (p: Partial<SpeedSettings>) => void | Promise<unknown>; msg?: string | null; saving?: boolean; bulkFloorLive?: boolean }) {
  const learned = learnedPosition(s.skuCardStats);
  const [floor, setFloor] = useState(String(s.floorPercent));
  const [lotLine, setLotLine] = useState(String(s.lotUnder));
  const [goalLine, setGoalLine] = useState(String(s.listGoal));
  const [newType, setNewType] = useState("");
  const [newCost, setNewCost] = useState("");
  const costs = Object.entries(s.defaultCosts).sort((a, b) => a[0].localeCompare(b[0]));
  const sec = { color: "var(--text-secondary)" };
  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="speed-settings">
      <div className="flex flex-col gap-1.5">
        <p className="font-medium">SKU card photo</p>
        <p className="text-xs" style={sec}>Shoot a numbered card with each item: Listflow splits the items at the cards, fills in the SKU and keeps the card out of the listing photos.</p>
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="SKU card photo">
          {MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              role="radio"
              aria-checked={s.skuCardMode === m.mode}
              onClick={() => void onSave({ skuCardMode: m.mode })}
              className="text-left rounded-lg border px-3 py-2"
              style={{ borderColor: s.skuCardMode === m.mode ? "var(--accent)" : "var(--border)", background: s.skuCardMode === m.mode ? "color-mix(in srgb, var(--accent) 12%, transparent)" : undefined }}
            >
              <span className="block font-medium">{m.title}</span>
              <span className="block text-xs" style={sec}>{m.sub}</span>
            </button>
          ))}
        </div>
        {s.skuCardMode === "auto" && (
          <p className="text-xs" style={sec}>
            {learned ? `Learned: your card is usually the ${learned} photo.` : `Still learning (${s.skuCardStats.first + s.skuCardStats.last} batch${s.skuCardStats.first + s.skuCardStats.last === 1 ? "" : "es"} seen).`}
          </p>
        )}
      </div>

      <p className="text-xs" style={sec}>Auto-list, Start analyzing by itself and Pause all automations are the switches at the top of Settings.</p>

      <div className="flex flex-col gap-1">
        <label className="font-medium" htmlFor="floor-pct">Default lowest offer (Best Offer floor)</label>
        <p className="text-xs" style={sec}>Every new item gets a floor at this % of its price (offers below it are declined by eBay automatically). You can change it on any item.</p>
        <div className="flex items-center gap-2">
          <input id="floor-pct" className="input w-20" inputMode="numeric" value={floor} onChange={(e) => setFloor(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
          <span>% of price</span>
          <button type="button" className="btn text-xs py-1 px-2" disabled={saving || floor === String(s.floorPercent)} onClick={() => void onSave({ floorPercent: Number(floor) })}>Save</button>
        </div>
      </div>

      {bulkFloorLive && <BulkFloorCard />}

      <div className="flex flex-col gap-1" data-testid="lot-under">
        <label className="font-medium" htmlFor="lot-under">Lot ideas</label>
        <p className="text-xs" style={sec}>Items priced under this get a &quot;Lot it?&quot; tag, and same-kind, same-size ones are suggested as a lot. Nothing changes until you tap Make lot. 0 turns lot ideas off.</p>
        <div className="flex items-center gap-2">
          <span>Under $</span>
          <input id="lot-under" className="input w-20" inputMode="decimal" value={lotLine} onChange={(e) => setLotLine(e.target.value.replace(/[^0-9.]/g, "").slice(0, 6))} />
          <button type="button" className="btn text-xs py-1 px-2" disabled={saving || lotLine === String(s.lotUnder) || !Number.isFinite(Number(lotLine))} onClick={() => void onSave({ lotUnder: Number(lotLine) })}>Save</button>
        </div>
      </div>



      <div className="flex flex-col gap-1" data-testid="list-goal">
        <label className="font-medium" htmlFor="list-goal">Weekly listing goal</label>
        <p className="text-xs" style={sec}>Home shows how many you listed this week against this, and your phone gets one reminder after 3 days with nothing new. 0 turns it off.</p>
        <div className="flex items-center gap-2">
          <input id="list-goal" className="input w-20" inputMode="numeric" value={goalLine} onChange={(e) => setGoalLine(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))} />
          <span>per week</span>
          <button type="button" className="btn text-xs py-1 px-2" disabled={saving || goalLine === String(s.listGoal) || goalLine === ""} onClick={() => void onSave({ listGoal: Number(goalLine) })}>Save</button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5" data-testid="cost-tracking">
        <p className="font-medium">Item costs</p>
        <p className="text-xs" style={sec}>What you paid for items, used for profit and taxes. Never needed to list.</p>
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Item costs">
          {(Object.keys(COST_TRACKING_LABELS) as CostTracking[]).map((k) => (
            <label key={k} className="flex items-start gap-2 min-h-[44px]">
              <input type="radio" name="cost-tracking" className="mt-1" checked={s.costTracking === k} onChange={() => void onSave({ costTracking: k })} />
              <span>
                <span className="font-medium">{COST_TRACKING_LABELS[k]}</span>
                <span className="block text-xs" style={sec}>{k === "off" ? "No cost boxes. Profit shows \"after eBay fees\"; price drops stop at your offer floor." : k === "per_haul" ? "Enter what each sourcing trip cost (Business → Hauls); no box on each item." : "A cost box on every item. Most exact, most typing."}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      {s.costTracking === "per_item" && (
      <div className="flex flex-col gap-1.5">
        <p className="font-medium">Default cost by item type (optional)</p>
        <p className="text-xs" style={sec}>Blank is fine — cost never blocks listing. When set, new items of that type get it, so profit numbers fill in by themselves. Without it you&apos;ll see “add costs for profit”.</p>
        {costs.length > 0 && (
          <ul className="flex flex-col gap-1">
            {costs.map(([type, cost]) => (
              <li key={type} className="flex items-center gap-2">
                <span className="flex-1">{type}</span>
                <span className="tabular-nums">${cost.toFixed(2)}</span>
                <button type="button" aria-label={`Remove ${type}`} className="btn text-xs py-1 px-2" onClick={() => { const next = { ...s.defaultCosts }; delete next[type]; void onSave({ defaultCosts: next }); }}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <input className="input flex-1" placeholder="Item type, e.g. t-shirt" value={newType} onChange={(e) => setNewType(e.target.value)} />
          <input className="input w-20" placeholder="$" inputMode="decimal" value={newCost} onChange={(e) => setNewCost(e.target.value.replace(/[^0-9.]/g, ""))} />
          <button
            type="button"
            className="btn text-xs py-1 px-2"
            disabled={!costKey(newType) || !(Number(newCost) >= 0) || newCost === ""}
            onClick={() => {
              const k = costKey(newType);
              if (!k) return;
              void Promise.resolve(onSave({ defaultCosts: { ...s.defaultCosts, [k]: Number(newCost) } })).then(() => { setNewType(""); setNewCost(""); });
            }}
          >
            <Plus className="w-3 h-3" /> Add
          </button>
        </div>
        {costs.length > 0 && <FillOlderCosts typesKey={costs.map(([t, c]) => `${t}:${c}`).join("|")} />}
      </div>
      )}

      <TemplatesEditor templates={s.templates} onSave={(t) => onSave({ templates: t })} />

      {saving && <p className="text-xs flex items-center gap-1" style={sec}><Loader2 className="w-3 h-3 animate-spin" /> Saving…</p>}
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}

// Item 33: fill the default cost into older items that have none. Never
// overwrites a cost; changes Listflow numbers only, nothing on eBay.
function FillOlderCosts({ typesKey }: { typesKey: string }) {
  const [fillable, setFillable] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/settings/fill-costs")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j && typeof j.fillable === "number") setFillable(j.fillable); })
      .catch(() => {});
    return () => { live = false; };
  }, [typesKey]);
  if (!fillable) return note ? <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{note}</p> : null;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className="btn text-xs py-1.5 px-2 self-start"
        disabled={busy}
        onClick={async () => {
          if (!(await confirmAction({ title: `Fill in costs on ${fillable} older item${fillable === 1 ? "" : "s"}?`, message: "Uses your default cost by item type. Items that already have a cost are not touched. Nothing changes on eBay.", confirmLabel: "Fill in" }))) return;
          setBusy(true);
          const r = await fetch("/api/settings/fill-costs", { method: "POST" }).catch(() => null);
          const j = r ? await r.json().catch(() => null) : null;
          setBusy(false);
          if (r?.ok && j) { setNote(`Filled in ${j.filled} item${j.filled === 1 ? "" : "s"}.`); setFillable(0); }
          else setNote(j?.error ?? "Couldn't fill costs. Try again.");
        }}
      >
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Fill in {fillable} older item{fillable === 1 ? "" : "s"} without a cost
      </button>
      {note && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}

export default function SpeedSettingsCard({ onSkuModeChange }: { onSkuModeChange?: (mode: SkuCardMode) => void }) {
  const { s, save, msg, saving, bulkFloorLive } = useSpeedSettings();
  return (
    <SpeedSettingsView
      bulkFloorLive={bulkFloorLive}
      key={`${s.floorPercent}`}
      s={s}
      msg={msg}
      saving={saving}
      onSave={async (p) => {
        const ok = await save(p);
        if (ok && p.skuCardMode) onSkuModeChange?.(p.skuCardMode);
      }}
    />
  );
}

const TIME_AWAY_HELP = "https://www.ebay.com/help/selling/selling-tools/time-away?id=5137";

function localDay(offsetDays: number) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Vacation mode: pause automations until a return date, then they switch
 *  back on by themselves (hourly cron, seller's time zone). Handling time is
 *  left to eBay's own Time Away, which extends it for orders placed while away. */
function VacationMode({ s, save }: { s: SpeedSettings; save: (p: Partial<SpeedSettings>) => Promise<boolean> }) {
  const [until, setUntil] = useState(localDay(7));
  const [open, setOpen] = useState(false);
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (s.vacationUntil) {
    return (
      <div className="py-3 border-b" style={{ borderColor: "var(--glass-line)" }} data-testid="vacation-on">
        <p className="text-sm font-medium">On vacation until {label(s.vacationUntil)}</p>
        <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
          Price drops, offers, relists and auto-list are paused. They switch back on by themselves that morning. Keep eBay&apos;s{" "}
          <a href={TIME_AWAY_HELP} target="_blank" rel="noreferrer" className="underline">Time Away</a> on so buyers see longer handling.
        </p>
        <button type="button" className="btn text-xs mt-2 py-1.5 px-3" onClick={() => void save({ vacationUntil: null, automationsPaused: false })}>I&apos;m back now</button>
      </div>
    );
  }
  return (
    <div className="py-3 border-b" style={{ borderColor: "var(--glass-line)" }} data-testid="vacation-off">
      <button type="button" className="w-full text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <p className="text-sm font-medium">Vacation mode</p>
        <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>Pause automations while you&apos;re away and turn them back on the day you return.</p>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <label className="text-xs">I&apos;m back on
            <input type="date" className="input w-full mt-1" value={until} min={localDay(1)} max={localDay(60)} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <ol className="text-xs list-decimal pl-4" style={{ color: "var(--text-secondary)" }}>
            <li>Listflow pauses price drops, offers, relists and auto-list until that day.</li>
            <li>Turn on <a href={TIME_AWAY_HELP} target="_blank" rel="noreferrer" className="underline">Time Away in eBay</a> with &ldquo;allow sales&rdquo; so handling time is extended and late shipping doesn&apos;t count against you.</li>
          </ol>
          <button type="button" className="btn btn-primary text-sm" disabled={!until} onClick={() => void save({ vacationUntil: until }).then((ok) => ok && setOpen(false))}>Start vacation mode</button>
        </div>
      )}
    </div>
  );
}

/** The switches a seller flips most, shown at the top of Settings. Same
 *  saved values as the full Listing card (one /api/settings/speed row). */
export function QuickSwitches() {
  const { s, save, msg, autoListLive } = useSpeedSettings();
  const pause = (
    <Row
      title="Pause all automations"
      sub="Stops everything that changes eBay by itself."
      checked={s.automationsPaused}
      onChange={(v) => void save({ automationsPaused: v })}
    />
  );
  return (
    <div className="flex flex-col" data-testid="quick-switches">
      {s.vacationUntil ? null : pause}
      <VacationMode s={s} save={save} />
      {autoListLive && (
      <Row
        title="Auto-list Ready items"
        sub="Lists checked items after a 10-minute Undo."
        checked={s.autoListReady}
        onChange={(v) => {
          if (!v) return void save({ autoListReady: false });
          void confirmAction({ title: "Auto-list Ready items?", message: "Only items that pass every Listflow check are listed, after a 10-minute window where you can Undo. If eBay refuses one, it stays a draft with the reason. Anything flagged still waits for you.", confirmLabel: "Turn on" }).then((ok) => ok && save({ autoListReady: true }));
        }}
      />
      )}
      <Row
        title="Start analyzing by itself"
        sub="Starts right after you pick photos with SKU cards."
        checked={s.autoStart}
        onChange={(v) => void save({ autoStart: v })}
      />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}
