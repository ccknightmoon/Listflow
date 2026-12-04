// Offline capture (Phase 3). Photos taken with no signal stay on the phone
// (the batch is already saved in IndexedDB by batch-recovery.ts) and are
// uploaded automatically once the connection is back.

/** Indexes of photos that still need uploading (no URL yet, nothing in flight). */
export function photosNeedingUpload(
  photos: Array<{ url?: string | null; previewUrl?: string | null; blob?: Blob | null } | null | undefined>,
  uploaded: Record<number, string | undefined>,
  inflight: Record<number, unknown>,
): number[] {
  const out: number[] = [];
  photos.forEach((p, i) => {
    if (!p || p.url || uploaded[i] || i in inflight) return;
    // Kept on the phone: a Blob (speed plan photos) or a legacy data URL.
    if (!p.blob && (!p.previewUrl || !p.previewUrl.startsWith("data:"))) return;
    out.push(i);
  });
  return out;
}

/** navigator.onLine, defaulting to online where it isn't known (SSR, tests). */
export function isOnline(nav: { onLine?: boolean } | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean {
  return nav?.onLine !== false;
}

export function offlineMessage(waiting: number): string {
  if (waiting <= 0) return "You're offline. Keep shooting — photos are saved on this phone.";
  return `You're offline. ${waiting} photo${waiting === 1 ? " is" : "s are"} saved on this phone and will upload when you're back online.`;
}
