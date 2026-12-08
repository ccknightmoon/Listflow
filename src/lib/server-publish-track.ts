// Batch screen: which server publish runs to follow. Every run started from
// the page (List all, review "List now", auto-list) is kept, so an earlier
// run's cards still reach Listed or an error when a later run starts.
export interface ServerPublishState {
  batchId: string;
  byDraft: Record<string, number>;
  extra?: string[];
  /** Newest run per draft (a draft sent again follows that run only). */
  latest?: Record<string, string>;
}

export function trackServerPublish(prev: ServerPublishState | null, batchId: string, draftId: string, idx: number): ServerPublishState {
  const ids = new Set<string>([...(prev ? [prev.batchId, ...(prev.extra ?? [])] : []), batchId]);
  const first = prev?.batchId ?? batchId;
  ids.delete(first);
  return {
    batchId: first,
    byDraft: { ...(prev?.byDraft ?? {}), [draftId]: idx },
    extra: [...ids],
    latest: { ...(prev?.latest ?? {}), [draftId]: batchId },
  };
}
