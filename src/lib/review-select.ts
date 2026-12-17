// Photo Select on the group review (Dec 17, 2026, Sel chose "Full version").
// The seller taps Select on an item, picks photos (tap, or tap one and
// long-press another for a range), then moves them: New item, Move to,
// Item before / after, Make cover, Take off. Pure rules here so the order and
// SKU rules are tested; batch-upload/page.tsx keeps the undo stack.
//
// Photos are batch photo indexes; `groups` is the review's item list.
// `skus[g]` is item g's SKU (what customSkus / skuByPhoto say for it).
//
// SKU rule: the SKU photo (card / bag) sits next to one end of its item
// ("last" = after the last photo, Sel's setting). The SKU stays with the photo
// at that end. Photos moved into an item take that item's SKU; a new item made
// from photos away from the card has no SKU (the seller types it). A SKU is
// never copied onto two items.

export type CardPos = "first" | "last";

export interface ReviewLayout {
  groups: number[][];
  skus: Array<string | undefined>;
  /** Photos taken off (shown in the "Taken off" tray, Put back returns them). */
  takenOff: number[];
}

function clone(l: ReviewLayout): ReviewLayout {
  return { groups: l.groups.map((g) => [...g]), skus: [...l.skus], takenOff: [...l.takenOff] };
}

/** Drops items left empty (and their SKU slot). */
function tidy(l: ReviewLayout): ReviewLayout {
  const groups: number[][] = [];
  const skus: Array<string | undefined> = [];
  l.groups.forEach((g, i) => {
    if (g.length) { groups.push(g); skus.push(l.skus[i]); }
  });
  return { groups, skus, takenOff: l.takenOff };
}

/** The picked photos of item g, in the item's own order. */
function inOrder(group: number[], picked: number[]): number[] {
  const set = new Set(picked);
  return group.filter((p) => set.has(p));
}

/** The photo the SKU card sits next to. */
function cardSide(group: number[], pos: CardPos): number | undefined {
  return pos === "first" ? group[0] : group[group.length - 1];
}

/** Every photo between two picks (inclusive), in item order. Used for long-press range picks. */
export function pickRange(group: number[], a: number, b: number): number[] {
  const i = group.indexOf(a);
  const j = group.indexOf(b);
  if (i < 0 || j < 0) return [];
  return group.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** From the first picked photo to the end of the item ("Pick rest of item"). */
export function pickRest(group: number[], picked: number[]): number[] {
  const first = group.findIndex((p) => picked.includes(p));
  return first < 0 ? [] : group.slice(first);
}

/**
 * The picked photos become a new item. It goes right after the item, or right
 * before it when the picks hold the item's first photo but not its last (shot
 * order stays right). Picking every photo changes nothing.
 */
export function newItemFrom(layout: ReviewLayout, g: number, picked: number[], pos: CardPos): ReviewLayout {
  const group = layout.groups[g];
  if (!group) return layout;
  const moving = inOrder(group, picked);
  if (!moving.length || moving.length === group.length) return layout;
  const next = clone(layout);
  const rest = group.filter((p) => !moving.includes(p));
  const side = cardSide(group, pos);
  const skuMoves = side !== undefined && moving.includes(side);
  const sku = layout.skus[g];
  const before = moving.includes(group[0]) && !moving.includes(group[group.length - 1]);
  next.groups[g] = rest;
  next.skus[g] = skuMoves ? undefined : sku;
  const at = before ? g : g + 1;
  next.groups.splice(at, 0, moving);
  next.skus.splice(at, 0, skuMoves ? sku : undefined);
  return next;
}

/** "A new item starts here": this photo and every photo after it in its item. */
export function splitBefore(layout: ReviewLayout, g: number, photo: number, pos: CardPos): ReviewLayout {
  const group = layout.groups[g];
  const at = group ? group.indexOf(photo) : -1;
  if (at <= 0) return layout;
  return newItemFrom(layout, g, group.slice(at), pos);
}

/**
 * Moves the picked photos of item g into item `target`: to its start when the
 * target comes later (shot order), else to its end. An item left empty is
 * dropped; its SKU goes along only when the target has none.
 */
export function moveTo(layout: ReviewLayout, g: number, picked: number[], target: number): ReviewLayout {
  const group = layout.groups[g];
  if (!group || target === g || target < 0 || target >= layout.groups.length) return layout;
  const moving = inOrder(group, picked);
  if (!moving.length) return layout;
  const next = clone(layout);
  next.groups[g] = group.filter((p) => !moving.includes(p));
  next.groups[target] = target > g ? [...moving, ...next.groups[target]] : [...next.groups[target], ...moving];
  if (!next.groups[g].length && !next.skus[target] && next.skus[g]) next.skus[target] = next.skus[g];
  return tidy(next);
}

/** Puts the first picked photo first in its item (the listing's main photo). */
export function makeCover(layout: ReviewLayout, g: number, photo: number): ReviewLayout {
  const group = layout.groups[g];
  if (!group || group.indexOf(photo) <= 0) return layout;
  const next = clone(layout);
  next.groups[g] = [photo, ...group.filter((p) => p !== photo)];
  return next;
}

/** Takes the picked photos off the item into the tray. An item left empty is dropped. */
export function takeOff(layout: ReviewLayout, g: number, picked: number[]): ReviewLayout {
  const group = layout.groups[g];
  if (!group) return layout;
  const moving = inOrder(group, picked);
  if (!moving.length) return layout;
  const next = clone(layout);
  next.groups[g] = group.filter((p) => !moving.includes(p));
  next.takenOff = [...next.takenOff.filter((p) => !moving.includes(p)), ...moving];
  return tidy(next);
}

/**
 * Puts a taken-off photo back next to its nearest shot: after the closest
 * earlier photo still in an item, else before the closest later one, else as
 * an item of its own.
 */
export function putBack(layout: ReviewLayout, photo: number): ReviewLayout {
  if (!layout.takenOff.includes(photo)) return layout;
  const next = clone(layout);
  next.takenOff = next.takenOff.filter((p) => p !== photo);
  if (next.groups.some((g) => g.includes(photo))) return next;
  const all = next.groups.flat();
  const earlier = all.filter((p) => p < photo);
  const later = all.filter((p) => p > photo);
  if (earlier.length) {
    const near = Math.max(...earlier);
    const g = next.groups.findIndex((x) => x.includes(near));
    next.groups[g].splice(next.groups[g].indexOf(near) + 1, 0, photo);
  } else if (later.length) {
    const near = Math.min(...later);
    const g = next.groups.findIndex((x) => x.includes(near));
    next.groups[g].splice(next.groups[g].indexOf(near), 0, photo);
  } else {
    next.groups.push([photo]);
    next.skus.push(undefined);
  }
  return next;
}

/** customSkus (by item) + skuByPhoto, the way the page keeps them, from a layout. */
export function skuMaps(layout: ReviewLayout): { customSkus: Record<number, string>; skuByPhoto: Record<number, string> } {
  const customSkus: Record<number, string> = {};
  const skuByPhoto: Record<number, string> = {};
  layout.groups.forEach((g, i) => {
    const sku = layout.skus[i];
    if (!sku) return;
    customSkus[i] = sku;
    for (const p of g) skuByPhoto[p] = sku;
  });
  return { customSkus, skuByPhoto };
}

/**
 * Moves the picked photos one place earlier / later inside their item (they
 * keep their own order). Stops at the item's edge: Item before / after moves
 * photos between items.
 */
export function moveWithin(layout: ReviewLayout, g: number, picked: number[], dir: "earlier" | "later"): ReviewLayout {
  const group = layout.groups[g];
  if (!group) return layout;
  const set = new Set(picked);
  if (!group.some((p) => set.has(p))) return layout;
  const arr = [...group];
  if (dir === "earlier") {
    if (set.has(arr[0])) return layout;
    for (let i = 1; i < arr.length; i++) if (set.has(arr[i])) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
  } else {
    if (set.has(arr[arr.length - 1])) return layout;
    for (let i = arr.length - 2; i >= 0; i--) if (set.has(arr[i])) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
  }
  const next = clone(layout);
  next.groups[g] = arr;
  return next;
}
