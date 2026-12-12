// iPhone Safari can hand back photos saved in the phone's own storage
// (IndexedDB) as "dead" Blobs after a reload: they look fine but can't be
// read, so every <img> shows a broken "?" (Dec 12, 2026: a whole restored
// batch). The photos were safe on the server all along. These helpers find
// dead Blobs and switch those photos to their server copy.

/** True when the Blob can actually be read (dead ones reject or hang). */
export async function blobReadable(b: Blob | undefined | null, timeoutMs = 4000): Promise<boolean> {
  if (!b) return false;
  try {
    const read = b.size > 0 ? b.slice(0, 16).arrayBuffer().then((buf) => buf.byteLength > 0) : Promise.resolve(false);
    const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs));
    return await Promise.race([read, timeout]);
  } catch {
    return false;
  }
}

export interface RepairablePhoto {
  previewUrl: string;
  url?: string;
  blob?: Blob;
  thumbBlob?: Blob;
  thumbUrl?: string;
  originalBlob?: Blob;
}

/**
 * Checks every photo that has a Blob. A dead one with a server copy gets
 * that copy as its picture (Blobs dropped); a dead one with no server copy
 * is counted as lost. Returns replacements keyed by the original object.
 */
export async function repairDeadPhotos<T extends RepairablePhoto>(
  photos: T[],
  readable: (b: Blob) => Promise<boolean> = (b) => blobReadable(b),
): Promise<{ fixes: Map<T, T>; lost: number }> {
  const fixes = new Map<T, T>();
  let lost = 0;
  await Promise.all(
    photos.map(async (p) => {
      if (!p.blob) return;
      if (await readable(p.blob)) {
        // Main photo fine; a dead small copy alone just falls back to it.
        if (p.thumbBlob && !(await readable(p.thumbBlob))) {
          const { thumbBlob: _t, thumbUrl: _u, ...rest } = p;
          void _t; void _u;
          fixes.set(p, rest as T);
        }
        return;
      }
      if (!p.url) {
        lost++;
        return;
      }
      const { blob: _b, thumbBlob: _t, thumbUrl: _u, originalBlob: _o, ...rest } = p;
      void _b; void _t; void _u; void _o;
      fixes.set(p, { ...(rest as T), previewUrl: p.url });
    }),
  );
  return { fixes, lost };
}

/**
 * <img onError>: when a picture won't load, try the photo's server copy once.
 */
export function fallbackToServerCopy(url: string | undefined) {
  return (e: { currentTarget: HTMLImageElement }) => {
    const img = e.currentTarget;
    if (!url || img.dataset.fellBack === "1") return;
    img.dataset.fellBack = "1";
    img.src = url;
  };
}
