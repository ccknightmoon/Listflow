"use client";

// Settings → Listing speed → Templates by item type (speed plan P3-2):
// per type (tee, polo, jacket…), what's always the same -- floor %, store
// shelf, and fixed item specifics (only fill empty ones; the AI's reading of
// THIS item always wins). Saved in speed_settings.templates.
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { costKey, type ItemTemplate } from "@/lib/speed-settings";

interface Shelf { id: string; name: string; path: string }

/** "Department: Men\nSleeve Length: Short Sleeve" -> {Department: "Men", ...} */
export function parseSpecificsLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    if (k && v) out[k.slice(0, 65)] = v.slice(0, 65);
  }
  return out;
}

export function templateSummary(t: ItemTemplate): string {
  const parts: string[] = [];
  if (t.floorPercent) parts.push(`lowest offer ${t.floorPercent}%`);
  if (t.storeCategoryName) parts.push(`category ${t.storeCategoryName}`);
  if (t.specifics) parts.push(Object.entries(t.specifics).map(([k, v]) => `${k}: ${v}`).join(", "));
  return parts.join(" · ") || "—";
}

export default function TemplatesEditor({ templates, onSave }: { templates: Record<string, ItemTemplate>; onSave: (t: Record<string, ItemTemplate>) => void | Promise<unknown> }) {
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [type, setType] = useState("");
  const [pct, setPct] = useState("");
  const [shelf, setShelf] = useState("");
  const [spec, setSpec] = useState("");
  useEffect(() => {
    fetch("/api/ebay/store-categories").then((r) => r.json()).then((d) => setShelves(Array.isArray(d?.categories) ? d.categories : [])).catch(() => {});
  }, []);
  const rows = Object.entries(templates).sort((a, b) => a[0].localeCompare(b[0]));
  const sec = { color: "var(--text-secondary)" };
  function add() {
    const k = costKey(type);
    if (!k) return;
    const s = shelves.find((x) => x.id === shelf);
    const t: ItemTemplate = {
      ...(pct ? { floorPercent: Number(pct) } : {}),
      ...(s ? { storeCategoryId: s.id, storeCategoryName: s.path || s.name } : {}),
      ...(Object.keys(parseSpecificsLines(spec)).length ? { specifics: parseSpecificsLines(spec) } : {}),
    };
    if (!Object.keys(t).length) return;
    void Promise.resolve(onSave({ ...templates, [k]: t })).then(() => { setType(""); setPct(""); setShelf(""); setSpec(""); });
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="templates-editor">
      <p className="text-xs" style={sec}>Example: every t-shirt gets Department: Men and your T-shirts category. What the AI reads on the item always wins.</p>
      {rows.length > 0 && (
        <ul className="flex flex-col gap-1">
          {rows.map(([k, t]) => (
            <li key={k} className="flex items-start gap-2 text-xs">
              <span className="font-medium min-w-[70px]">{k}</span>
              <span className="flex-1" style={sec}>{templateSummary(t)}</span>
              <button type="button" aria-label={`Remove ${k} template`} className="btn text-sm py-1 px-2" onClick={() => { const n = { ...templates }; delete n[k]; void onSave(n); }}><Trash2 className="w-3 h-3" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <input className="input" placeholder="Item type, e.g. t-shirt" value={type} onChange={(e) => setType(e.target.value)} />
        <input className="input" placeholder="Lowest offer % (optional)" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
        {shelves.length > 0 && (
          <select className="input col-span-2" value={shelf} onChange={(e) => setShelf(e.target.value)} aria-label="Store category">
            <option value="">Store category (optional)</option>
            {shelves.map((c) => <option key={c.id} value={c.id}>{c.path || c.name}</option>)}
          </select>
        )}
        <textarea className="input col-span-2 text-xs" rows={2} placeholder={"Specifics, one per line (optional)\nDepartment: Men"} value={spec} onChange={(e) => setSpec(e.target.value)} />
      </div>
      <button type="button" className="btn text-sm py-1 px-2 self-start" disabled={!costKey(type)} onClick={add}><Plus className="w-3 h-3" /> Save template</button>
    </div>
  );
}
