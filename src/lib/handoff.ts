// Speed plan P2 (resilience): which items to hand to the server queue when
// the phone locks / the app is switched mid-analysis. Pure.
// Only items still being analysed whose photos are ALL uploaded can go
// (the server reads photos from storage); the rest resume on the phone when
// it's back (their photos are kept on the phone by batch recovery).
export interface HandoffItem { i: number; key: string; photoUrls: string[]; sku?: string }

export function itemsToHandOff(
  results: Array<{ pending?: boolean; error?: string } | undefined>,
  groups: number[][],
  photoUrl: (photoIdx: number) => string | undefined,
  skuFor: (i: number) => string | undefined,
  already: ReadonlySet<number>,
  maxPhotos = 24,
): HandoffItem[] {
  const out: HandoffItem[] = [];
  results.forEach((r, i) => {
    if (!r || !r.pending || r.error || already.has(i)) return;
    const g = (groups[i] ?? []).slice(0, maxPhotos);
    if (!g.length) return;
    const urls = g.map(photoUrl);
    if (urls.some((u) => !u)) return;
    const sku = skuFor(i);
    out.push({ i, key: String(i).padStart(4, "0"), photoUrls: urls as string[], ...(sku && /^[A-Za-z0-9]{1,50}$/.test(sku) ? { sku } : {}) });
  });
  return out;
}

export function handoffMessage(count: number): string {
  return `${count} item${count === 1 ? " was" : "s were"} still being analysed when the app went to the background, so the server finished ${count === 1 ? "it" : "them"}.`;
}
