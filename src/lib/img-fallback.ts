// A picture that won't load tries the next source in its list (Dec 17, 2026:
// Sel's Review & list strip showed "?" for every photo while the same photos
// showed fine on the item card, which already fell back to the server copy).

/** Unique, non-empty sources in order: the first one is shown first. */
export function sourceChain(src: string | null | undefined, alts: Array<string | null | undefined> = []): string[] {
  const out: string[] = [];
  for (const s of [src, ...alts]) if (s && !out.includes(s)) out.push(s);
  return out;
}

/** <img onError>: move to the next source in the chain (once each). */
export function nextSourceOnError(chain: string[]) {
  return (e: { currentTarget: HTMLImageElement }) => {
    const img = e.currentTarget;
    const at = Number(img.dataset.srcAt ?? "0") + 1;
    if (at >= chain.length) return;
    img.dataset.srcAt = String(at);
    img.src = chain[at];
  };
}

const warmed = new Set<string>();
/** Start downloading pictures before they're shown (the next review card). */
export function warmImages(urls: Array<string | null | undefined>, max = 30): void {
  if (typeof Image === "undefined") return;
  for (const u of urls.slice(0, max)) {
    if (!u || warmed.has(u)) continue;
    warmed.add(u);
    if (warmed.size > 400) warmed.clear();
    const img = new Image();
    img.decoding = "async";
    img.src = u;
  }
}
