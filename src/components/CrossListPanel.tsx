"use client";

// "Cross-list" in the draft editor: copy-ready title, description and a
// fee-aware price for Poshmark / Mercari / Depop, plus the photos. Listflow
// never posts there -- you paste it in. Tick "I listed it here" so a sale
// on eBay reminds you to take it down everywhere else.
import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { buildCrossDraft, PLATFORM_INFO, PLATFORMS, type CrossItem, type Platform } from "@/lib/crosslist";
import { crossListablePhotos } from "@/lib/listing-policy";

interface Props { draftId: string; item: CrossItem; listedOn: Platform[] | undefined }

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn text-xs py-1 px-2" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked */ }
    }}>
      {done ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {label}
    </button>
  );
}

export default function CrossListPanel({ draftId, item, listedOn }: Props) {
  const [platform, setPlatform] = useState<Platform>("poshmark");
  const [listed, setListed] = useState<Platform[]>(listedOn ?? []);
  const [msg, setMsg] = useState<string | null>(null);
  const d = buildCrossDraft(platform, item);
  const info = PLATFORM_INFO[platform];
  const { photos, ebayHosted } = crossListablePhotos(item.photoUrls);

  async function toggleListed(v: boolean) {
    const next = v ? [...new Set([...listed, platform])] : listed.filter((p) => p !== platform);
    const prev = listed;
    setListed(next);
    try {
      await apiFetch("/api/drafts/extras", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [draftId], crosslistedOn: next }) });
      setMsg(null);
    } catch (e) {
      setListed(prev);
      setMsg((e as Error).message);
    }
  }

  return (
    <details className="card p-3 mt-3 text-xs" data-testid="crosslist-panel">
      <summary className="text-sm font-medium cursor-pointer">Cross-list to Poshmark / Mercari / Depop{listed.length ? ` · listed on ${listed.map((p) => PLATFORM_INFO[p].name).join(", ")}` : ""}</summary>
      <p className="mt-2" style={{ color: "var(--text-secondary)" }}>Copy-ready text and a price that keeps about what eBay pays you. Listflow doesn&apos;t post for you (those sites don&apos;t allow bots) — paste it in.</p>
      <div className="flex gap-1 mt-2" role="tablist">
        {PLATFORMS.map((p) => (
          <button key={p} type="button" role="tab" aria-selected={platform === p} onClick={() => setPlatform(p)} className="px-2.5 py-1 rounded-full" style={{ background: platform === p ? "var(--accent-tint)" : "transparent", border: "1px solid var(--glass-line)" }}>{PLATFORM_INFO[p].name}</button>
        ))}
      </div>
      <div className="mt-2 flex flex-col gap-2">
        <p><strong>Price {formatMoney(d.price)}</strong> — you keep ~{formatMoney(d.keeps)} ({info.feeNote}). Break-even {formatMoney(d.breakEven)}.</p>
        {d.warning && <p style={{ color: "var(--warning, #b45309)" }}>{d.warning}</p>}
        <div><p className="font-medium">Title</p><p className="truncate">{d.title}</p><CopyBtn text={d.title} label="Copy title" /></div>
        <div><p className="font-medium">Description</p><p className="whitespace-pre-wrap max-h-32 overflow-auto" style={{ color: "var(--text-secondary)" }}>{d.description}</p><CopyBtn text={d.description} label="Copy description" /></div>
        {photos.length > 0 && (
          <div><p className="font-medium">Photos ({photos.length}) — open, then save to your phone</p>
            <div className="flex flex-wrap gap-1 mt-1">{photos.map((u, i) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" download className="underline">#{i + 1}</a>)}</div>
          </div>
        )}
        {ebayHosted > 0 && (
          <p style={{ color: "var(--text-tertiary)" }}>{ebayHosted} photo{ebayHosted === 1 ? " is" : "s are"} hosted by eBay, so {ebayHosted === 1 ? "it isn't" : "they aren't"} offered here (eBay&apos;s developer rules). Use your original photos.</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <a href={info.sellUrl} target="_blank" rel="noopener noreferrer" className="btn text-xs py-1 px-2">Open {info.name} <ExternalLink className="w-3 h-3" /></a>
          {listedOn === undefined
            ? <span style={{ color: "var(--text-tertiary)" }}>(Remembering where it&apos;s listed needs database update 048.)</span>
            : <label className="flex items-center gap-1"><input type="checkbox" checked={listed.includes(platform)} onChange={(e) => void toggleListed(e.target.checked)} /> I listed it on {info.name}</label>}
        </div>
        <p style={{ color: "var(--text-tertiary)" }}>When it sells on eBay, Listflow reminds you (To-ship + the Sold! alert) to remove it from the other sites so it can&apos;t sell twice.</p>
        {msg && <p style={{ color: "var(--danger)" }}>{msg}</p>}
      </div>
    </details>
  );
}
