// "List & next" in the draft editor (Dec 2026): the draft after this one in
// Drafts' default order (newest first), skipping ones already sent to list.
export function pickNextDraft(ids: string[], current: string, skip: (id: string) => boolean): string | null {
  const i = ids.indexOf(current);
  const after = i >= 0 ? [...ids.slice(i + 1), ...ids.slice(0, i)] : ids;
  return after.find((id) => id !== current && !skip(id)) ?? null;
}
