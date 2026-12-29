// Advisor round 4 (Dec 11, 2026, Sel: "do everything else"): the pure rules
// behind three new ask-first requests on the Approvals screen. Nothing here
// talks to eBay; server code is in advisor-round4-server.ts. Pure, tested.
//
//  * list_drafts: each morning, "List these N today?" for ready drafts, plus
//    what holds the rest back ("2 need a price").
//  * cover_photos: on older listings, move the photo the AI is sure is the
//    best first photo to the front (only photos already on the listing).
//  * last_chance: items live a year with no watchers and no sale get offered
//    a 7-day auction starting at the offer floor (or 60% of the price).
import { draftFixes, type DraftForFixes } from "@/lib/draft-fixes";

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- 1. List drafts, a little each day ----------

export const LIST_DRAFTS_PER_DAY = 25;
/** A draft this new may still be being edited; leave it for tomorrow. */
export const LIST_DRAFTS_MIN_AGE_MS = 60 * 60_000;

export interface DraftCandidate extends DraftForFixes {
  id: string;
  created_at: string | null;
  updated_at?: string | null;
}

export function planListDrafts<T extends DraftCandidate>(drafts: T[], now = Date.now(), limit = LIST_DRAFTS_PER_DAY): { ready: T[]; held: Record<string, number>; heldCount: number } {
  const ready: T[] = [];
  const held: Record<string, number> = {};
  let heldCount = 0;
  for (const d of drafts) {
    const t = Date.parse(String(d.updated_at ?? d.created_at ?? ""));
    if (Number.isFinite(t) && now - t < LIST_DRAFTS_MIN_AGE_MS) continue;
    const fixes = draftFixes(d);
    if (fixes.length === 0) { ready.push(d); continue; }
    heldCount++;
    for (const f of fixes) held[f] = (held[f] ?? 0) + 1;
  }
  // Most valuable first, then oldest.
  ready.sort((a, b) => (Number(b.suggested_price) || 0) - (Number(a.suggested_price) || 0) || String(a.created_at).localeCompare(String(b.created_at)));
  return { ready: ready.slice(0, limit), held, heldCount };
}

export function listDraftsLines(ready: Array<{ suggested_price: number | string | null }>, held: Record<string, number>, freeListingsLeft: number | null): string[] {
  if (!ready.length) return [];
  const total = ready.reduce((a, d) => a + (Number(d.suggested_price) || 0), 0);
  const out = [`${plural(ready.length, "draft")} ready to go, ${money(total)} asking in total.`];
  out.push(freeListingsLeft != null && freeListingsLeft >= ready.length ? "Your eBay Store plan covers these listings, so listing them is free." : "eBay checks each one before it goes live; anything it refuses stays in Drafts.");
  const heldText = Object.entries(held).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${n} need${n === 1 ? "s" : ""} ${w === "details" || w === "fewer photos" ? w : `a ${w}`}`);
  if (heldText.length) out.push(`Not ready yet: ${heldText.join(", ")}. Fix them in Drafts.`);
  return out;
}

// ---------- 2. Better first photo ----------

export const COVER_PHOTOS_PER_DAY = 25;
/** Only listings live this long; new ones already got the AI cover pick. */
export const COVER_MIN_AGE_DAYS = 30;

export const COVER_PICK_PROMPT = [
  "These are the photos of ONE used clothing item for sale on eBay, numbered from 0 in the order given.",
  "Pick the photo that should be FIRST in search results: the whole item, laid flat or on a hanger, clearly visible.",
  "Prefer the side with the biggest graphic or print. Never pick a tag, label, tape measure, close-up, flaw or a cut-off item.",
  'Answer JSON only: {"index": <number>, "sure": <true|false>, "why": "<5-10 plain words>"}.',
  "Say sure=true only if the pick is clearly better than photo 0 for a buyer scrolling search results; if photo 0 is already fine or it's close, answer index 0.",
].join(" ");

/** The AI's pick, only when it's sure and it's not already first. */
export function parseCoverPick(raw: unknown, photoCount: number): { index: number; why: string } | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const i = typeof o.index === "number" ? o.index : Number(o.index);
  if (o.sure !== true || !Number.isInteger(i) || i <= 0 || i >= photoCount) return null;
  const why = typeof o.why === "string" ? o.why.trim().slice(0, 80) : "";
  return { index: i, why };
}

/** eBay picture identity, ignoring size codes and query strings (".../z/<id>/$_57.JPG?set_id=..."). */
export function imageKey(url: string): string {
  const m = /\/z\/([^/]+)\//.exec(url);
  if (m) return m[1];
  return url.split("?")[0].replace(/\$_\d+\.(jpe?g|png|webp)$/i, "");
}

/** The listing's own pictures with the picked one moved to the front; null if it's gone or already first. */
export function reorderPictures(current: string[], pickedUrl: string): string[] | null {
  const key = imageKey(pickedUrl);
  const at = current.findIndex((u) => imageKey(u) === key);
  if (at <= 0) return null;
  return [current[at], ...current.slice(0, at), ...current.slice(at + 1)];
}

export function coverLines(n: number): string[] {
  if (!n) return [];
  return [
    `${plural(n, "older listing")} where the AI is sure another of your photos makes a better first photo.`,
    "The first photo is what buyers see in search. Only the order changes; no photo is added or removed, and the item number, watchers and price stay the same.",
  ];
}

// ---------- 8. Last-chance auction ----------

export const LAST_CHANCE_DAYS = 365;
export const LAST_CHANCE_AUCTION_DAYS = 7 as const;
export const LAST_CHANCE_MIN_PRICE = 5;

export interface LastChanceItem {
  listingId: string;
  draftId: string | null;
  title: string;
  price: number;
  floor: number | null;
  listedAt: string | null;
  watchCount: number | null;
  quantitySold?: number | null;
}

/** Rounds down to a price ending in .99 (12.40 -> 11.99, 12.99 -> 12.99). */
const to99 = (n: number) => Math.max(0.99, Math.floor(n + 0.01) - 0.01);

/** Starting bid: the seller's offer floor when it's valid, else 60% of the price (ending .99). Never below $0.99. */
export function lastChanceStart(price: number, floor: number | null): number {
  if (floor != null && Number.isFinite(floor) && floor >= 0.99 && floor < price) return Math.round(floor * 100) / 100;
  return Math.round(to99(price * 0.6) * 100) / 100;
}

export function lastChanceCandidates(items: LastChanceItem[], now = Date.now()): Array<LastChanceItem & { startPrice: number; ageDays: number }> {
  const out: Array<LastChanceItem & { startPrice: number; ageDays: number }> = [];
  for (const it of items) {
    const t = Date.parse(String(it.listedAt ?? ""));
    if (!Number.isFinite(t)) continue; // unknown age: never guess
    const ageDays = Math.floor((now - t) / 86_400_000);
    if (ageDays < LAST_CHANCE_DAYS) continue;
    if (it.watchCount == null || it.watchCount > 0) continue; // unknown or watched: leave it
    if ((it.quantitySold ?? 0) > 0) continue;
    if (!(it.price >= LAST_CHANCE_MIN_PRICE)) continue;
    out.push({ ...it, ageDays, startPrice: lastChanceStart(it.price, it.floor) });
  }
  return out.sort((a, b) => b.ageDays - a.ageDays);
}

export function lastChanceLines(items: Array<{ price: number; startPrice: number }>): string[] {
  if (!items.length) return [];
  const asking = items.reduce((a, i) => a + i.price, 0);
  const starts = items.reduce((a, i) => a + i.startPrice, 0);
  return [
    `${plural(items.length, "item")} live over a year with no watchers and no sale (${money(asking)} asking).`,
    `Each becomes a ${LAST_CHANCE_AUCTION_DAYS}-day auction starting at your lowest offer (or 60% of the price if there's no lowest offer): ${money(starts)} in starting bids. Bids can only go up from there.`,
    "If an auction ends with no bids, the item goes back to Drafts at its old price and shows up in your next \"List drafts\" request. Nothing relists without your OK.",
  ];
}
