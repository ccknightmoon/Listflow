"use client";

// Settings → "Shipping presets": weight + package per item type. The review
// cards fill an item's EMPTY package fields from the detected type; anything
// typed on the item wins. ON by default with Sel's numbers.
import { useEffect, useState, type FocusEvent } from "react";
import { apiFetch } from "@/lib/api";
import { Switch } from "@/components/AutomationSettings";
import { formatOz, ozFromBoxes, splitOz, PACKAGE_LABELS, PRESETS_DEFAULT, type PackageFields, type PackageType, type ShippingPreset, type ShippingPresetSettings } from "@/lib/shipping-presets";

interface Resp { available: boolean; settings: ShippingPresetSettings }

let cache: ShippingPresetSettings | null = null;

/** The seller's presets (defaults until loaded / when the migration isn't applied). */
export function useShippingPresets(): ShippingPresetSettings {
  const [s, setS] = useState<ShippingPresetSettings>(cache ?? PRESETS_DEFAULT);
  useEffect(() => {
    if (cache) return;
    apiFetch<Resp>("/api/settings/shipping-presets?learned=1").then((r) => { cache = r.settings ?? PRESETS_DEFAULT; setS(cache); }, () => {});
  }, []);
  return s;
}

/**
 * lb + oz inputs for an ounce value.
 * Dec 12 fix (Sel's tee showed 5 lb 12 oz): the boxes used to re-split the
 * total on every key, so typing "12" into an ounce box that said "8" became
 * 81 oz (5 lb 1 oz) and then 5 lb 12 oz. Now each box keeps what is typed
 * while it has focus, tapping a box selects its number (typing replaces it),
 * and ounces stop at 15 (more goes in the pound box).
 */
export function WeightInput({ oz, onChange, label, disabled }: { oz: number | null | undefined; onChange: (oz: number | null) => void; label: string; disabled?: boolean }) {
  const split = splitOz(oz);
  const [edit, setEdit] = useState<{ lb: string; oz: string } | null>(null);
  const shown = edit ?? split;
  const set = (lb: string, o: string) => {
    const next = { lb: lb.replace(/\D/g, "").slice(0, 2), oz: o.replace(/\D/g, "").slice(0, 2) };
    if (Number(next.oz) > 15) next.oz = "15";
    setEdit(next);
    onChange(ozFromBoxes(next.lb, next.oz));
  };
  const focus = (e: FocusEvent<HTMLInputElement>) => { setEdit(split); e.target.select(); };
  return (
    <span className="inline-flex items-center gap-1">
      <input className="input py-1 w-12 text-center" inputMode="numeric" aria-label={`${label} pounds`} disabled={disabled} value={shown.lb} onFocus={focus} onBlur={() => setEdit(null)} onChange={(e) => set(e.target.value, shown.oz)} />lb
      <input className="input py-1 w-12 text-center" inputMode="numeric" aria-label={`${label} ounces`} disabled={disabled} value={shown.oz} onFocus={focus} onBlur={() => setEdit(null)} onChange={(e) => set(shown.lb, e.target.value)} />oz
    </span>
  );
}

export function PackageTypeSelect({ value, onChange, label, disabled }: { value: PackageType | null | undefined; onChange: (v: PackageType) => void; label: string; disabled?: boolean }) {
  return (
    <select className="input py-1" aria-label={`${label} package`} disabled={disabled} value={value ?? ""} onChange={(e) => onChange(e.target.value as PackageType)}>
      {!value && <option value="">Package…</option>}
      {(Object.keys(PACKAGE_LABELS) as PackageType[]).map((t) => <option key={t} value={t}>{PACKAGE_LABELS[t]}</option>)}
    </select>
  );
}

export function ShippingPresetsView({ initial, available, onSave }: { initial: ShippingPresetSettings; available: boolean; onSave: (s: ShippingPresetSettings) => Promise<string | null> }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [rows, setRows] = useState<ShippingPreset[]>(initial.presets);
  const [msg, setMsg] = useState<string | null>(null);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial.presets);
  const set = (i: number, p: Partial<ShippingPreset>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));

  async function save(next: { enabled?: boolean; presets?: ShippingPreset[] }) {
    const err = await onSave({ enabled: next.enabled ?? enabled, presets: next.presets ?? rows });
    setMsg(err ?? "Saved ✓");
    return !err;
  }

  if (!available) return <p className="text-xs" style={{ color: "var(--text-tertiary)" }} data-testid="shipping-presets">Not available yet. Until then the built-in presets are used and can&apos;t be edited.</p>;

  return (
    <div className="flex flex-col gap-3 text-xs" data-testid="shipping-presets">
      <div className="flex items-center gap-3">
        <p className="flex-1" style={{ color: "var(--text-secondary)" }}>
          {enabled ? "On — new items get the weight and package for their type. Only empty fields are filled; what you type on an item always wins." : "Off — items use the automatic estimate unless you type a weight."}
        </p>
        <Switch label="Shipping presets" checked={enabled} onChange={async (v) => { const prev = enabled; setEnabled(v); if (!(await save({ enabled: v }))) setEnabled(prev); }} />
      </div>
      {enabled && (
        <div className="flex flex-col gap-2">
          {rows.map((r, i) => (
            <div key={r.key} className="flex flex-wrap items-center gap-2" data-testid={`preset-${r.key}`}>
              <span className="w-36 font-medium">{r.label}</span>
              <WeightInput label={r.label} oz={r.weightOz} onChange={(oz) => set(i, { weightOz: oz ?? 1 })} />
              <PackageTypeSelect label={r.label} value={r.packageType} onChange={(t) => set(i, { packageType: t })} />
              <span className="inline-flex items-center gap-1">
                {(["lengthIn", "widthIn", "heightIn"] as const).map((k, j) => (
                  <span key={k} className="inline-flex items-center gap-1">
                    {j > 0 && "×"}
                    <input className="input py-1 w-10 text-center" inputMode="decimal" aria-label={`${r.label} ${k.replace("In", "")}`} value={r[k]} onChange={(e) => set(i, { [k]: Math.max(1, Math.min(108, Number(e.target.value.replace(/[^\d.]/g, "")) || 1)) })} />
                  </span>
                ))}
                in
              </span>
            </div>
          ))}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary text-sm py-1 px-2" disabled={!dirty} onClick={() => void save({ presets: rows })}>Save presets</button>
            <button type="button" className="btn text-sm py-1 px-2" onClick={() => setRows(PRESETS_DEFAULT.presets)}>Reset to defaults</button>
          </div>
          <p style={{ color: "var(--text-tertiary)" }}>
            Weight is the packed weight eBay uses for calculated shipping (e.g. tee {formatOz(8)}, hoodie {formatOz(24)}). Your eBay shipping policies don&apos;t change; with a flat or free policy the package is ignored.
          </p>
        </div>
      )}
      {msg && <p role="status" style={{ color: "var(--text-tertiary)" }}>{msg}</p>}
    </div>
  );
}

export default function ShippingPresetsCard() {
  const [state, setState] = useState<Resp | null>(null);
  useEffect(() => {
    apiFetch<Resp>("/api/settings/shipping-presets?learned=1").then(setState, () => setState({ available: false, settings: PRESETS_DEFAULT }));
  }, []);
  if (!state) return <p className="text-xs">Loading…</p>;
  return (
    <ShippingPresetsView
      initial={state.settings}
      available={state.available}
      onSave={async (s) => {
        try {
          const r = await apiFetch<{ settings: ShippingPresetSettings }>("/api/settings/shipping-presets", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: s.enabled, presets: s.presets }) });
          cache = r.settings;
          setState({ available: true, settings: r.settings });
          return null;
        } catch (e) {
          return (e as Error).message || "Couldn't save.";
        }
      }}
    />
  );
}

/**
 * Per-item package on a review card / the draft editor: shows what will be
 * declared (typed values, else the preset for the detected type) and lets
 * Sel change any of it. An edit is saved as the item's own value.
 */
export function PackageFieldsRow({ fields, presetLabel, onChange, disabled, idPrefix, warning }: {
  fields: PackageFields;
  /** Set when some values come from a preset (shown as a hint). */
  presetLabel?: string | null;
  onChange: (f: PackageFields) => void;
  disabled?: boolean;
  idPrefix: string;
  /** "Check the weight" note (weightLooksOff). */
  warning?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid={`${idPrefix}-package`}>
      <span style={{ color: "var(--text-tertiary)" }}>Ships</span>
      <WeightInput label="Package weight" oz={fields.weightOz} disabled={disabled} onChange={(oz) => onChange({ ...fields, weightOz: oz ?? undefined })} />
      <PackageTypeSelect label="Package" value={fields.packageType} disabled={disabled} onChange={(t) => onChange({ ...fields, packageType: t })} />
      {fields.lengthIn && fields.widthIn && fields.heightIn ? <span style={{ color: "var(--text-tertiary)" }}>{fields.lengthIn}×{fields.widthIn}×{fields.heightIn} in</span> : null}
      {presetLabel ? <span style={{ color: "var(--text-tertiary)" }}>· preset: {presetLabel}</span> : !fields.weightOz ? <span style={{ color: "var(--text-tertiary)" }}>· auto estimate</span> : null}
      {warning ? <span className="w-full font-medium" style={{ color: "var(--warning-text, #b45309)" }} data-testid={`${idPrefix}-weight-warning`}>{warning}</span> : null}
    </div>
  );
}
