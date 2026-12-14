// Splitting a stretch of photos with no SKU photos inside it by how they
// look (Dec 14, 2026). The stretch is cut into chunks that run at once;
// each chunk after the first also gets the photo just before it ("context")
// so the AI can say whether the chunk's first photos continue that item.
// Pure: the page sends each chunk to /api/group-photos.

export interface LookChunk {
  /** Photo numbers sent, in order. With context, photos[0] is the last photo of the previous chunk. */
  photos: number[];
  context: boolean;
}

export function lookChunks(indices: number[], size: number): LookChunk[] {
  const n = Math.max(2, size);
  const out: LookChunk[] = [];
  for (let i = 0; i < indices.length; i += n) {
    const fresh = indices.slice(i, i + n);
    out.push(i === 0 ? { photos: fresh, context: false } : { photos: [indices[i - 1], ...fresh], context: true });
  }
  return out;
}

/**
 * Joins the AI's answers (groups of positions within each chunk) into items,
 * in shot order. A photo the AI left out stays with the photo before it.
 * In a chunk with context, the group holding the context photo continues
 * the previous item; every other group is a new item.
 */
export function joinLookChunks(chunks: LookChunk[], answers: number[][][]): number[][] {
  const items: number[][] = [];
  chunks.forEach((chunk, c) => {
    const groups = (answers[c] ?? []).map((g) => g.filter((k) => Number.isInteger(k) && k >= 0 && k < chunk.photos.length));
    // Each position belongs to one group (first answer wins).
    const owner = new Map<number, number>();
    groups.forEach((g, gi) => g.forEach((k) => { if (!owner.has(k)) owner.set(k, gi); }));
    let prevGroup = -1;
    for (let k = 0; k < chunk.photos.length; k++) {
      if (!owner.has(k)) owner.set(k, prevGroup >= 0 ? prevGroup : groups.length);
      prevGroup = owner.get(k)!;
    }
    // Groups in order of their first photo.
    const byGroup = new Map<number, number[]>();
    for (let k = 0; k < chunk.photos.length; k++) {
      const g = owner.get(k)!;
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(k);
    }
    const contextGroup = chunk.context ? owner.get(0) : undefined;
    for (const [g, ks] of byGroup) {
      const photos = ks.filter((k) => !(chunk.context && k === 0)).map((k) => chunk.photos[k]);
      if (!photos.length) continue;
      if (g === contextGroup && items.length) items[items.length - 1].push(...photos);
      else items.push(photos);
    }
  });
  return items.map((g) => [...g].sort((a, b) => a - b)).filter((g) => g.length).sort((a, b) => a[0] - b[0]);
}
