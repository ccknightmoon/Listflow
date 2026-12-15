// "Check photos" (Dec 15, 2026): the seller sees every item of a batch as a
// grid of photos and moves photos between items before listing. Pure rules,
// shared by the screen (CheckPhotosSheet) and the server (POST
// /api/drafts/regroup), so both agree on what a valid layout is.
//
// Safety rules (Sel: "no mix ups with the listings"):
// - Listed / scheduled / lot / being-listed items are locked: no photo moves
//   in or out, and they can't be joined or removed.
// - Every photo is accounted for: each one is in exactly one item or in the
//   "removed" pile. Nothing is lost or doubled, nothing from elsewhere comes in.
// - 1 to MAX_ITEM_PHOTOS photos per item (eBay's limit).
// - Items whose photos changed (moved in/out, split) are read again by the AI
//   so their text matches their photos.

export const MAX_ITEM_PHOTOS = 24;

export interface PhotoItem {
  /** Stable id on the screen: the draft id, or "new-…" for a split. */
  key: string;
  draftId: string | null;
  /** For a split: the draft it came from (text copied until the re-read). */
  fromDraftId: string | null;
  photos: string[];
  /** Why it can't change (listed, scheduled…), or null. */
  locked: string | null;
}

export interface PhotoLayout {
  items: PhotoItem[];
  removed: string[];
}

let newCounter = 0;
const newKey = () => `new-${Date.now().toString(36)}-${(newCounter++).toString(36)}`;

function itemOf(layout: PhotoLayout, photo: string): number {
  return layout.items.findIndex((it) => it.photos.includes(photo));
}

/** Drops items left with no photos (their draft is deleted on Save). Locked ones never empty. */
function tidy(items: PhotoItem[]): PhotoItem[] {
  return items.filter((it) => it.photos.length > 0 || it.locked);
}

/** The picked photos that can move (not in a locked item). */
export function movable(layout: PhotoLayout, picked: string[]): string[] {
  return picked.filter((p) => {
    const i = itemOf(layout, p);
    return i >= 0 && !layout.items[i].locked;
  });
}

/**
 * Moves the picked photos into item `targetKey`: to its end, or to its start
 * ("next item" keeps shot order: the photos come right before its own).
 */
export function movePhotos(layout: PhotoLayout, picked: string[], targetKey: string, at: "start" | "end" = "end"): PhotoLayout {
  const target = layout.items.find((it) => it.key === targetKey);
  if (!target || target.locked) return layout;
  const moving = movable(layout, picked).filter((p) => !target.photos.includes(p));
  if (!moving.length) return layout;
  const set = new Set(moving);
  // Keep the picked photos in the order they're shown, not the tap order.
  const ordered = layout.items.flatMap((it) => it.photos).filter((p) => set.has(p));
  const items = layout.items.map((it) => {
    if (it.key === targetKey) return { ...it, photos: at === "start" ? [...ordered, ...it.photos] : [...it.photos, ...ordered] };
    return it.locked ? it : { ...it, photos: it.photos.filter((p) => !set.has(p)) };
  });
  return { ...layout, items: tidy(items) };
}

/** Moves the picked photos to the item before / after the first picked one's item. */
export function moveToNeighbour(layout: PhotoLayout, picked: string[], dir: "prev" | "next"): PhotoLayout {
  const first = movable(layout, picked)[0];
  if (!first) return layout;
  const i = itemOf(layout, first);
  const j = dir === "prev" ? i - 1 : i + 1;
  const target = layout.items[j];
  if (!target || target.locked) return layout;
  return movePhotos(layout, picked, target.key, dir === "prev" ? "end" : "start");
}

/** The picked photos become a new item placed right after their item. */
export function newItemFrom(layout: PhotoLayout, picked: string[]): PhotoLayout {
  const moving = movable(layout, picked);
  if (!moving.length) return layout;
  const set = new Set(moving);
  const ordered = layout.items.flatMap((it) => it.photos).filter((p) => set.has(p));
  const i = itemOf(layout, ordered[0]);
  const src = layout.items[i];
  const fresh: PhotoItem = { key: newKey(), draftId: null, fromDraftId: src.draftId ?? src.fromDraftId, photos: ordered, locked: null };
  const items = layout.items.map((it) => (it.locked ? it : { ...it, photos: it.photos.filter((p) => !set.has(p)) }));
  items.splice(i + 1, 0, fresh);
  return { ...layout, items: tidy(items) };
}

/** "A new item starts here": this photo and every photo after it in its item become a new item. */
export function splitAt(layout: PhotoLayout, photo: string): PhotoLayout {
  const i = itemOf(layout, photo);
  if (i < 0 || layout.items[i].locked) return layout;
  const at = layout.items[i].photos.indexOf(photo);
  if (at <= 0) return layout; // already the first photo of its item
  return newItemFrom(layout, layout.items[i].photos.slice(at));
}

/** Joins item `key` with the one after it (the second item's photos go to the end). */
export function joinWithNext(layout: PhotoLayout, key: string): PhotoLayout {
  const i = layout.items.findIndex((it) => it.key === key);
  const a = layout.items[i];
  const b = layout.items[i + 1];
  if (!a || !b || a.locked || b.locked) return layout;
  const items = [...layout.items];
  items.splice(i, 2, { ...a, photos: [...a.photos, ...b.photos] });
  return { ...layout, items };
}

/** Takes the picked photos off their items (kept in "removed", Undo brings them back). */
export function removePhotos(layout: PhotoLayout, picked: string[]): PhotoLayout {
  const moving = movable(layout, picked);
  if (!moving.length) return layout;
  const set = new Set(moving);
  const items = layout.items.map((it) => (it.locked ? it : { ...it, photos: it.photos.filter((p) => !set.has(p)) }));
  return { items: tidy(items), removed: [...layout.removed, ...moving] };
}

/** Puts a photo back on the item it's next to in shot order (or the first open item). */
export function restorePhoto(layout: PhotoLayout, photo: string, toKey: string): PhotoLayout {
  if (!layout.removed.includes(photo)) return layout;
  const target = layout.items.find((it) => it.key === toKey && !it.locked);
  if (!target) return layout;
  return {
    items: layout.items.map((it) => (it.key === toKey ? { ...it, photos: [...it.photos, photo] } : it)),
    removed: layout.removed.filter((p) => p !== photo),
  };
}

/** Makes a photo the first one (eBay's cover) of its item. */
export function makeCover(layout: PhotoLayout, photo: string): PhotoLayout {
  const i = itemOf(layout, photo);
  if (i < 0 || layout.items[i].locked) return layout;
  return {
    ...layout,
    items: layout.items.map((it, k) => (k === i ? { ...it, photos: [photo, ...it.photos.filter((p) => p !== photo)] } : it)),
  };
}

export interface LayoutProblem {
  key: string | null;
  message: string;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Everything that would stop a Save. `original` is the layout as loaded.
 * Checked on the screen (Save stays off) and again on the server.
 */
export function layoutProblems(original: PhotoLayout, next: PhotoLayout): LayoutProblem[] {
  const out: LayoutProblem[] = [];
  const universe = new Set([...original.items.flatMap((it) => it.photos), ...original.removed]);
  const seen = new Set<string>();
  const all = [...next.items.flatMap((it) => it.photos), ...next.removed];
  for (const p of all) {
    if (!universe.has(p)) out.push({ key: null, message: "A photo from outside this batch got in. Reload and try again." });
    else if (seen.has(p)) out.push({ key: null, message: "A photo is in two places. Undo the last change and try again." });
    seen.add(p);
  }
  if ([...universe].some((p) => !seen.has(p))) out.push({ key: null, message: "A photo went missing. Undo the last change and try again." });

  const draftSeen = new Set<string>();
  const origByDraft = new Map(original.items.filter((it) => it.draftId).map((it) => [it.draftId as string, it]));
  next.items.forEach((it, n) => {
    if (it.draftId) {
      if (draftSeen.has(it.draftId) || !origByDraft.has(it.draftId)) out.push({ key: it.key, message: "An item is listed twice. Reload and try again." });
      draftSeen.add(it.draftId);
    } else if (!it.fromDraftId || !origByDraft.has(it.fromDraftId)) {
      out.push({ key: it.key, message: "A new item has nothing to copy from. Reload and try again." });
    }
    if (it.photos.length === 0) out.push({ key: it.key, message: `Item ${n + 1} has no photos.` });
    if (it.photos.length > MAX_ITEM_PHOTOS) out.push({ key: it.key, message: `Item ${n + 1} has ${it.photos.length} photos. eBay allows ${MAX_ITEM_PHOTOS}: move some to a new item.` });
  });
  for (const o of original.items) {
    if (!o.locked || !o.draftId) continue;
    const now = next.items.find((it) => it.draftId === o.draftId);
    if (!now || !sameList(now.photos, o.photos)) out.push({ key: o.key, message: `A ${o.locked} item can't change.` });
  }
  return out;
}

export interface RegroupPlan {
  /** Existing drafts whose photo list changes (order or content). */
  update: Array<{ draftId: string; photos: string[]; reread: boolean }>;
  /** New drafts from splits, placed after `fromDraftId`. */
  create: Array<{ key: string; fromDraftId: string; photos: string[] }>;
  /** Drafts left with no photos (joined into another item). */
  trash: string[];
  /** Drafts the seller looked at with unchanged photos: their "check the photos" hold is cleared. */
  confirm: string[];
}

/**
 * What Save does. An item is read again when photos moved in or out of it
 * (a new cover or a removed photo alone keeps its text).
 */
export function regroupPlan(original: PhotoLayout, next: PhotoLayout): RegroupPlan {
  const origByDraft = new Map(original.items.filter((it) => it.draftId).map((it) => [it.draftId as string, it]));
  const home = new Map<string, string>(); // photo -> original draft
  for (const it of original.items) if (it.draftId) for (const p of it.photos) home.set(p, it.draftId);
  const plan: RegroupPlan = { update: [], create: [], trash: [], confirm: [] };
  const kept = new Set<string>();
  for (const it of next.items) {
    if (!it.draftId) {
      plan.create.push({ key: it.key, fromDraftId: it.fromDraftId as string, photos: it.photos });
      continue;
    }
    kept.add(it.draftId);
    const o = origByDraft.get(it.draftId);
    if (!o || o.locked) continue;
    const before = new Set(o.photos);
    const movedIn = it.photos.some((p) => !before.has(p) && home.get(p) !== it.draftId);
    const now = new Set(it.photos);
    const movedOut = o.photos.some((p) => !now.has(p) && !next.removed.includes(p));
    if (sameList(o.photos, it.photos)) plan.confirm.push(it.draftId);
    else plan.update.push({ draftId: it.draftId, photos: it.photos, reread: movedIn || movedOut });
  }
  for (const o of original.items) if (o.draftId && !o.locked && !kept.has(o.draftId)) plan.trash.push(o.draftId);
  return plan;
}

/** How many items Save changes, in words for the button / summary. */
export function planSummary(plan: RegroupPlan): string {
  const parts: string[] = [];
  const changed = plan.update.length;
  if (changed) parts.push(`${changed} item${changed === 1 ? "" : "s"} changed`);
  if (plan.create.length) parts.push(`${plan.create.length} new item${plan.create.length === 1 ? "" : "s"}`);
  if (plan.trash.length) parts.push(`${plan.trash.length} joined into another`);
  return parts.join(" · ") || "No changes";
}

/** True when the layout differs from the loaded one. */
export function layoutChanged(original: PhotoLayout, next: PhotoLayout): boolean {
  if (original.items.length !== next.items.length || original.removed.length !== next.removed.length) return true;
  return next.items.some((it, i) => it.key !== original.items[i].key || !sameList(it.photos, original.items[i].photos));
}
