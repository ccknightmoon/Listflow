// "This draft is now on eBay" markers kept on the device, plus the one
// clean-up every publish path runs on success.
//
// Dec 1, 2026 bug: an item listed from Batch upload stayed open as if it
// were still a draft, and after reopening the app the batch came back as
// "unfinished" with the listed item in it. The server row was right (linked,
// Live) -- what was wrong were copies kept on the phone. So after a
// successful publish, nothing saved on the device may show that draft as a
// draft again: the instant-paint Drafts copy (persisted-snapshot.ts), the
// in-tab page cache, Home's counts and the Live list are dropped or pruned,
// and open screens are told to reload. The server stays the source of truth
// (Drafts = ebay_listing_id is null); this only guards what's painted from
// saved copies before the live list arrives.
import { addTombstones, pruneTombstones, type Tombstones } from "@/lib/deleted-drafts";
import { dropSnapshot, loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import { clearPageCache } from "@/lib/page-cache";
import { EBAY_CHANGED_EVENT } from "@/lib/ebay-sync-client";

const KEY = "listflow:listed-drafts:v1";

export function readListed(): Tombstones {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? pruneTombstones(JSON.parse(raw) as Tombstones) : {};
  } catch {
    return {};
  }
}

export function rememberListed(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(addTombstones(readListed(), ids)));
  } catch {
    // storage blocked: the server list is still authoritative
  }
}

/**
 * A saved Drafts copy (taken at `savedAt`) minus anything this device saw go
 * live after that copy was made. Markers older than the copy are ignored, so
 * an item ended later (back in Drafts on the server) isn't hidden forever.
 */
export function withoutListed<T extends { id: string; ebay_listing_id?: string | null }>(items: T[], listed: Tombstones, savedAt: number): T[] {
  return items.filter((d) => !d.ebay_listing_id && !(typeof listed[d.id] === "number" && listed[d.id] >= savedAt));
}

/** Pure: a saved Drafts copy with these drafts taken out. */
export function pruneDraftsCopy<T extends { id: string }>(copy: { drafts: T[]; total: number }, ids: string[]): { drafts: T[]; total: number } {
  const gone = new Set(ids);
  const drafts = copy.drafts.filter((d) => !gone.has(d.id));
  return { drafts, total: Math.max(0, (copy.total ?? copy.drafts.length) - (copy.drafts.length - drafts.length)) };
}

/** Run once a publish succeeded (live or scheduled) for these drafts. */
export function afterListedOnEbay(draftIds: string[]): void {
  if (typeof window === "undefined" || draftIds.length === 0) return;
  rememberListed(draftIds);
  try {
    const snap = loadSnapshot<{ drafts: { id: string }[]; total: number }>("drafts", 3 * 86_400_000);
    if (snap && Array.isArray(snap.value?.drafts)) saveSnapshot("drafts", pruneDraftsCopy(snap.value, draftIds), snap.userId);
  } catch {
    dropSnapshot("drafts");
  }
  dropSnapshot("store"); // Live list: load fresh so the new item is there
  dropSnapshot("home"); // Home's Drafts/Live counts
  clearPageCache();
  window.dispatchEvent(new Event("listflow:counts-changed"));
  window.dispatchEvent(new CustomEvent(EBAY_CHANGED_EVENT, { detail: { sold: [], ended: [], edited: 0, conflicts: 0, newUnlinked: [], changed: true } }));
}
