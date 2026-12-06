// No work lost (Dec 2026): an unsaved edit in the draft editor is kept on
// the device until the server has it. Written synchronously on every
// change (a tab killed inside the autosave wait, or an edit made offline,
// used to vanish); cleared once a save lands. On the next open, the copy is
// sent to the server -- but only if the draft hasn't changed elsewhere
// since (the server's version wins over an old phone copy).

export interface EditBackup {
  payload: Record<string, unknown>;
  /** The draft version (updated_at) the edit was made on. */
  base: string | null;
  /** The form state it captures (to know whether a finished save covered it). */
  sig: string;
  at: number;
}

const key = (draftId: string) => `listflow-edit-${draftId}`;
/** Older than this: dropped instead of applied. */
export const EDIT_BACKUP_MAX_AGE_MS = 14 * 86400_000;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function writeEditBackup(draftId: string, b: EditBackup): void {
  try {
    storage()?.setItem(key(draftId), JSON.stringify(b));
  } catch {
    /* storage full / private mode: the autosave still runs */
  }
}

export function readEditBackup(draftId: string): EditBackup | null {
  try {
    const raw = storage()?.getItem(key(draftId));
    if (!raw) return null;
    const b = JSON.parse(raw) as EditBackup;
    if (!b || typeof b !== "object" || !b.payload || typeof b.payload !== "object") return null;
    return b;
  } catch {
    return null;
  }
}

export function clearEditBackup(draftId: string, onlyIfSig?: string): void {
  try {
    if (onlyIfSig !== undefined) {
      const cur = readEditBackup(draftId);
      if (cur && cur.sig !== onlyIfSig) return; // a newer edit is still waiting
    }
    storage()?.removeItem(key(draftId));
  } catch {
    /* ignore */
  }
}

/** On open: send the device's copy (apply), throw it away (drop), or nothing to do. */
export function backupAction(b: EditBackup | null, serverUpdatedAt: string | null | undefined, listed: boolean, now = Date.now()): "apply" | "drop" | "none" {
  if (!b) return "none";
  if (listed) return "drop"; // live listings are edited from Inventory
  if (now - (b.at ?? 0) > EDIT_BACKUP_MAX_AGE_MS) return "drop";
  if (!b.base || !serverUpdatedAt || b.base !== serverUpdatedAt) return "drop"; // changed elsewhere since
  return "apply";
}
