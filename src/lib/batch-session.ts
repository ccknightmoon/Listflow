// No work lost (Dec 2026): the server copy of an in-progress batch.
//
// The phone keeps its full copy in IndexedDB (src/lib/batch-recovery.ts,
// photo files included). The same copy, minus the photo files (their
// storage links instead), goes to the server every few seconds
// (batch_sessions, migration 058), so a batch survives a dead phone, a
// cleared browser or moving to another device.
//
// Pure helpers only (browser + server safe); the fetch side is in
// batch-session-client.ts and the routes in /api/batch-session.
import type { BatchRecoverySnapshot } from "@/lib/batch-recovery";

/** The server copy is ignored after this long (orphan photo cleanup removes unused photos after 7 days). */
export const SESSION_MAX_AGE_MS = 6 * 86400_000;
/** The page is considered alive while its last heartbeat is younger than this. */
export const HEARTBEAT_STALE_MS = 75_000;
/** How often the open page says it is alive while items are still being analysed. */
export const HEARTBEAT_EVERY_MS = 25_000;
/** A backstop re-checks this often while the page is alive. */
export const BACKSTOP_RECHECK_MS = 60_000;
/** A backstop never waits longer than this for a page (then it gives up quietly). */
export const BACKSTOP_MAX_WAIT_MS = 3 * 3600_000;
/** First check of a backstop after it is queued. */
export const BACKSTOP_FIRST_CHECK_MS = 60_000;
/** Server copies bigger than this are refused (the page keeps its own copy). */
export const SESSION_MAX_BYTES = 3_000_000;

/** The item key the queue uses for item i (same as the hide hand-off). */
export function itemKey(i: number): string {
  return String(i).padStart(4, "0");
}

export interface ServerPhoto {
  url?: string;
  mediaType: string;
  previewUrl: string;
  takenAt?: number | null;
  fileTime?: number | null;
  coverScore?: number;
  hash?: string | null;
  pid?: string;
  srcSize?: number;
}

/** What the batch page keeps on the server (and in IndexedDB) beyond the old snapshot. */
export interface SessionExtras {
  /** This batch's session id (batch_sessions.id). */
  sessionId?: string;
  /** When this copy was made (ms). Newest copy wins between phone and server. */
  savedAt?: number;
  /** Server queue batch id used for backstops / hand-offs of this batch. */
  serverBatchId?: string | null;
  /** Item keys that have a backstop waiting on the server. */
  backstopKeys?: string[];
  /** Item indices the server took over (hand-off), shown as "Finishing on the server". */
  handedOff?: number[];
  /** Every photo is uploaded and nothing waits for the seller: the server may sort and read the batch if the page goes quiet. */
  serverFinish?: { cards: boolean } | null;
}

/**
 * Which photo this is, in every copy of a batch. `hash` is only a look-alike
 * fingerprint (two SKU cards, or two shots of one shirt, can share it), so
 * photos carry their own `pid`; the hash is for photos from before Dec 22.
 */
export function photoIdOf(p: unknown): string | null {
  const o = p as { pid?: unknown; hash?: unknown } | null;
  if (!o || typeof o !== "object") return null;
  if (typeof o.pid === "string" && o.pid) return o.pid;
  return typeof o.hash === "string" && o.hash ? o.hash : null;
}

export type SessionSnapshot = BatchRecoverySnapshot & SessionExtras;

type PhotoLike = { url?: string; mediaType?: string; previewUrl?: string; takenAt?: number | null; fileTime?: number | null; coverScore?: number; hash?: string | null; pid?: string; srcSize?: number };

/** The phone copy -> the server copy: no photo files, only their storage links. */
export function toServerSnapshot(s: SessionSnapshot): SessionSnapshot {
  const photos = (s.photos as PhotoLike[]).map((p): ServerPhoto => ({
    ...(p.url ? { url: p.url } : {}),
    mediaType: p.mediaType || "image/jpeg",
    previewUrl: p.url ?? "",
    ...(p.takenAt != null ? { takenAt: p.takenAt } : {}),
    ...(p.fileTime != null ? { fileTime: p.fileTime } : {}),
    ...(typeof p.coverScore === "number" ? { coverScore: p.coverScore } : {}),
    ...(p.hash ? { hash: p.hash } : {}),
    ...(p.pid ? { pid: p.pid } : {}),
    ...(p.srcSize ? { srcSize: p.srcSize } : {}),
  }));
  return { ...s, photos };
}

/**
 * A server copy opened on a device that doesn't have the photo files:
 * photos that never finished uploading can't come back. They are dropped
 * and every group is renumbered; an item left with no photos keeps its
 * place only if it already has an AI answer or a draft.
 */
export function fromServerSnapshot(s: SessionSnapshot, localPhotos?: unknown[]): { snapshot: SessionSnapshot; missingPhotos: number } {
  const photos = s.photos as PhotoLike[];
  // Photos that hadn't uploaded yet but are still on THIS phone (same batch):
  // take their bytes from the phone copy instead of dropping them (Dec 14).
  const onPhone = new Map<string, Record<string, unknown>>();
  for (const lp of (localPhotos ?? []) as Array<Record<string, unknown>>) {
    const h = photoIdOf(lp);
    if (h && lp.blob) onPhone.set(h, lp);
  }
  const fromPhone = (p: PhotoLike) => {
    const h = photoIdOf(p);
    return h ? onPhone.get(h) : undefined;
  };
  const keep: number[] = [];
  const newIndex = new Map<number, number>();
  photos.forEach((p, i) => {
    if (p?.url || fromPhone(p)) {
      newIndex.set(i, keep.length);
      keep.push(i);
    }
  });
  const missingPhotos = photos.length - keep.length;
  const restored = keep.map((i) => {
    const p = photos[i];
    if (p.url) return { ...p, previewUrl: p.url };
    const lp = fromPhone(p)!;
    return { ...p, blob: lp.blob, ...(lp.thumbBlob ? { thumbBlob: lp.thumbBlob } : {}), ...(lp.originalBlob ? { originalBlob: lp.originalBlob } : {}), previewUrl: "" };
  });
  const groups = (s.groups ?? []).map((g) => g.map((i) => newIndex.get(i)).filter((i): i is number => i !== undefined));
  // SKU-card codes are keyed by photo index: renumber them the same way.
  const byNewIndex = <T,>(m: Record<number, T> | undefined) => m
    ? Object.fromEntries(Object.entries(m).flatMap(([k, v]) => {
        const n = newIndex.get(Number(k));
        return n === undefined ? [] : [[n, v]];
      }))
    : undefined;
  const { skuByPhoto: oldSku, skuCardInfo: oldCards } = s as Pick<BatchRecoverySnapshot, "skuByPhoto" | "skuCardInfo">;
  const skuByPhoto = byNewIndex(oldSku);
  const skuCardInfo = byNewIndex(oldCards);
  // So is each item's tag photo.
  const results = Array.isArray(s.results)
    ? s.results.map((r) => {
        const t = (r as { tagPhotoId?: unknown } | null)?.tagPhotoId;
        return typeof t === "number" ? { ...(r as object), tagPhotoId: newIndex.get(t) } : r;
      })
    : s.results;
  return { snapshot: { ...s, results, photos: restored, groups, ...(skuByPhoto ? { skuByPhoto } : {}), ...(skuCardInfo ? { skuCardInfo } : {}) } as SessionSnapshot, missingPhotos };
}

/** Items the page has finished with (an AI answer or an error): a backstop never redoes them. */
export function doneKeysOf(results: unknown[]): string[] {
  const out: string[] = [];
  results.forEach((r, i) => {
    const x = (r ?? {}) as { pending?: unknown };
    if (r && !x.pending) out.push(itemKey(i));
  });
  return out;
}

/** Phone copy vs server copy: the newer one wins (a copy without a time counts as oldest). */
export function pickNewer<T extends { savedAt?: number } | null | undefined>(local: T, server: T): { pick: T; from: "local" | "server" | null } {
  if (!local && !server) return { pick: local, from: null };
  if (!server) return { pick: local, from: "local" };
  if (!local) return { pick: server, from: "server" };
  return (server.savedAt ?? 0) > (local.savedAt ?? 0) ? { pick: server, from: "server" } : { pick: local, from: "local" };
}

export interface SessionStatus {
  closed: boolean;
  heartbeatAt: string | null;
  doneKeys: string[];
  step?: string | null;
  /** The page's word that the server may finish this batch (see SessionExtras.serverFinish). */
  serverFinish?: boolean;
  /** Queue batch that took this batch over. */
  takenBy?: string | null;
}

/**
 * What a waiting GROUP backstop does now (Dec 22, 2026): all photos are
 * uploaded, but the page still has to sort them into items. "run" only when
 * the page went quiet and nothing in the batch waits for the seller.
 */
export function groupBackstopDecision(session: SessionStatus | null | undefined, batchId: string, jobCreatedAt: string, now: number): BackstopDecision {
  if (session?.closed) return session.takenBy === batchId ? "run" : "skip"; // taken by this job on an earlier try
  if (session?.step === "review" || session?.step === "results") return "skip"; // sorted: waits for the seller, or each item has its own backstop
  if (now - Date.parse(jobCreatedAt) > BACKSTOP_MAX_WAIT_MS) return "skip";
  if (!session || !session.serverFinish) return "wait";
  const beat = session.heartbeatAt ? Date.parse(session.heartbeatAt) : 0;
  return now - beat < HEARTBEAT_STALE_MS ? "wait" : "run";
}

/**
 * The server took this batch over: the photos on this phone it doesn't have
 * (added after its last copy) as a batch of their own, or null when it has all.
 */
export function leftoverPhotos<T>(photos: T[], takenIds: readonly string[]): T[] {
  const has = new Set(takenIds);
  return photos.filter((p) => { const id = photoIdOf(p); return !id || !has.has(id); });
}

export type BackstopDecision = "skip" | "wait" | "run";

/**
 * What a waiting analysis backstop does now.
 *   skip: the batch was closed/discarded, the page already finished the item, or it waited too long
 *   wait: the page is alive and still working on it
 *   run:  the page went quiet (phone died, tab killed): finish it on the server
 * `session` undefined = couldn't read it (try again later); null = no row.
 */
export function backstopDecision(session: SessionStatus | null | undefined, key: string, jobCreatedAt: string, now: number): BackstopDecision {
  const age = now - Date.parse(jobCreatedAt);
  if (session === undefined) return age > BACKSTOP_MAX_WAIT_MS ? "skip" : "wait";
  if (session === null) return age > 3 * 60_000 ? "run" : "wait";
  if (session.closed) return "skip";
  if (session.doneKeys.includes(key)) return "skip";
  const beat = session.heartbeatAt ? Date.parse(session.heartbeatAt) : 0;
  if (now - beat < HEARTBEAT_STALE_MS) return age > BACKSTOP_MAX_WAIT_MS ? "skip" : "wait";
  return "run";
}

/** One in-app batch on the Batches list (built on the server from its saved copy). */
export interface SessionCard {
  id: string;
  createdAt: string;
  updatedAt: string;
  step: string;
  photoCount: number;
  itemCount: number;
  /** Items still to do here (not listed, not scheduled, not handed to the server). */
  left: number;
  listed: number;
  /** First photo of the first item (app link), for the card picture. */
  cover: string | null;
  serverBatchId: string | null;
  /** "needs" = still has work; "done" = nothing left; "server" = all of it went to a server batch (that card shows it). */
  status: "needs" | "done" | "server";
  /** Plain words for the card, e.g. "5 items to check". */
  line: string;
  /** Closed on the phone (finished or set aside): it opens to its item list, not the photo screen. */
  closed?: boolean;
}

type SessionStateLite = Partial<Pick<SessionSnapshot, "groups" | "results" | "draftIds" | "listedUrls" | "handedOff" | "serverBatchId">> & { photos?: { url?: string; previewUrl?: string }[]; cover?: string | null; closed?: boolean };

/**
 * What a closed batch keeps (Dec 16: a finished batch vanished from Batches
 * because closing wiped its copy). Only which drafts it made, which were
 * listed, how many items and a cover -- no photos, no AI results.
 */
export function slimClosedState(prev: { groups?: unknown; draftIds?: unknown; listedUrls?: unknown; cover?: unknown }): Record<string, unknown> {
  const groups = Array.isArray(prev.groups) ? prev.groups.map((g) => (Array.isArray(g) ? g.slice(0, 1) : [])) : [];
  const draftIds = prev.draftIds && typeof prev.draftIds === "object" && !Array.isArray(prev.draftIds) ? prev.draftIds : {};
  const listedUrls = prev.listedUrls && typeof prev.listedUrls === "object" && !Array.isArray(prev.listedUrls) ? prev.listedUrls : {};
  if (groups.length === 0 && Object.keys(draftIds).length === 0) return {};
  return { closed: true, groups, draftIds, listedUrls, cover: typeof prev.cover === "string" ? prev.cover : null };
}

/**
 * Where an in-app batch stands. `draftDone` says, per draft id, whether that
 * draft is listed / scheduled / gone (true) or still to list (false);
 * missing = unknown (counted as still to do, never hide work by mistake).
 */
export function sessionCard(
  row: { id: string; created_at: string; updated_at: string; step: string | null },
  state: SessionStateLite,
  draftDone: Map<string, boolean>
): SessionCard {
  const photos = Array.isArray(state.photos) ? state.photos : [];
  const groups = Array.isArray(state.groups) ? state.groups : [];
  const results = Array.isArray(state.results) ? state.results : [];
  const draftIds = state.draftIds ?? {};
  const listedUrls = state.listedUrls ?? {};
  const handed = new Set(Array.isArray(state.handedOff) ? state.handedOff : []);
  const step = row.step || "upload";
  const coverIdx = groups[0]?.[0] ?? 0;
  const cover = photos[coverIdx]?.url || photos[0]?.url || state.cover || null;
  const closed = state.closed === true;
  const base = { id: row.id, createdAt: row.created_at, updatedAt: row.updated_at, step, photoCount: photos.length, itemCount: groups.length, cover, serverBatchId: state.serverBatchId ?? null, ...(closed ? { closed: true } : {}) };
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  if (groups.length === 0) {
    return { ...base, left: photos.length ? 1 : 0, listed: 0, status: photos.length ? "needs" : "done", line: photos.length ? `${plural(photos.length, "photo")} · not sorted into items yet` : "Empty" };
  }
  let left = 0;
  let listed = 0;
  let handedCount = 0;
  for (let i = 0; i < groups.length; i++) {
    const id = draftIds[i];
    if (i in listedUrls || (id && draftDone.get(id) === true)) { listed++; continue; }
    if (handed.has(i)) { handedCount++; continue; }
    left++; // still to analyse, check or list (a failed one needs a retry)
  }
  if (left === 0 && handedCount > 0 && base.serverBatchId) {
    return { ...base, left: 0, listed, status: "server", line: `${plural(handedCount, "item")} finishing in the background` };
  }
  if (left === 0) return { ...base, left: 0, listed, status: "done", line: `${listed} listed` };
  const line = step === "review" && results.length === 0
    ? `${plural(groups.length, "item")} to check`
    : `${left} to list${listed ? ` · ${listed} listed` : ""}`;
  return { ...base, left, listed, status: "needs", line };
}

/**
 * Photos already uploaded stay uploaded (Dec 14: a frozen phone never told
 * the server copy its 147 upload links, so a reopen uploaded all 149 again
 * on a weak signal). Incoming photos without a link get the link the stored
 * copy has for the same photo (see photoIdOf). Returns the filled list and
 * the links filled, by photo id (the phone adopts those and skips the upload).
 */
export function keepKnownUrls(incoming: unknown[], stored: unknown[]): { photos: unknown[]; filled: Record<string, string> } {
  const known = new Map<string, string>();
  for (const p of stored) {
    const o = p as { url?: unknown } | null;
    const id = photoIdOf(p);
    if (o && id && typeof o.url === "string" && o.url) known.set(id, o.url);
  }
  const filled: Record<string, string> = {};
  if (known.size === 0) return { photos: incoming, filled };
  const photos = incoming.map((p) => {
    const o = p as { url?: unknown } | null;
    if (!o || typeof o !== "object" || (typeof o.url === "string" && o.url)) return p;
    const id = photoIdOf(p);
    const url = id ? known.get(id) : undefined;
    if (!url) return p;
    filled[id!] = url;
    return { ...(o as object), url };
  });
  return { photos, filled };
}
