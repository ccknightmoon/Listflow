/**
 * Photo Select on an item's review card (Dec 18, Sel: the arrows and bin on
 * every photo felt packed). Pure moves inside ONE item's photo list; photos
 * never leave the item here (that's the group check's job before analysis).
 */

/** Picked photos one place earlier / later, keeping their own order. Stops at the edge. */
export function moveInside(group: number[], picked: number[], dir: "earlier" | "later"): number[] {
  const set = new Set(picked);
  if (!group.some((p) => set.has(p))) return group;
  const arr = [...group];
  if (dir === "earlier") {
    if (set.has(arr[0])) return group;
    for (let i = 1; i < arr.length; i++) if (set.has(arr[i])) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
  } else {
    if (set.has(arr[arr.length - 1])) return group;
    for (let i = arr.length - 2; i >= 0; i--) if (set.has(arr[i])) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
  }
  return arr;
}

/** The photo becomes the main (first) photo; the rest keep their order. */
export function makeMainPhoto(group: number[], photo: number): number[] {
  if (!group.includes(photo) || group[0] === photo) return group;
  return [photo, ...group.filter((p) => p !== photo)];
}

/** Removes the picked photos. Never empties the item: returns null instead. */
export function removePicked(group: number[], picked: number[]): number[] | null {
  const set = new Set(picked);
  const left = group.filter((p) => !set.has(p));
  return left.length ? left : null;
}

/** Picks kept in the item's order (a tap toggles one). */
export function togglePick(group: number[], picked: number[], photo: number): number[] {
  const set = new Set(picked);
  if (set.has(photo)) set.delete(photo);
  else set.add(photo);
  return group.filter((p) => set.has(p));
}
