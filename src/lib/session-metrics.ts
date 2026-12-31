// Speed plan Phase 0: how much of Sel's own time and how many taps one
// listing session costs, measured instead of estimated (SPEED-PLAN.md §2).
//
// Pure state + functions (no React, no fetch) so they are easy to test:
//  - every tap/keypress on the listing screen is an "interaction";
//  - the time between two interactions counts as attention, capped at
//    ATTENTION_GAP_CAP_MS (a longer gap = he put the phone down / waited);
//  - that attention and the tap are credited to the item card he touched
//    (data-lf-item on the card), or to the batch when it wasn't a card;
//  - when an item is listed (or saved for later) its AI values are compared
//    with what was actually sent -> "fields corrected".
// The browser sends one `timing.session` row per session (updated copies
// share a sessionId; App health keeps the newest) and one `timing.review`
// entry per finished item.

export const ATTENTION_GAP_CAP_MS = 20_000;
/** Fields compared between the AI's first answer and what was listed. */
export const REVIEW_FIELDS = [
  "title", "brand", "size", "color", "condition", "itemType", "flaws", "price", "floor",
  "sku", "storeCategory", "category", "specifics", "measurements", "package",
] as const;
export type ReviewField = (typeof REVIEW_FIELDS)[number];

export const FIELD_LABELS: Record<ReviewField, string> = {
  title: "Title", brand: "Brand", size: "Size", color: "Color", condition: "Condition", itemType: "Item type",
  flaws: "Flaws", price: "Price", floor: "Lowest offer", sku: "SKU", storeCategory: "Store category",
  category: "eBay category", specifics: "Item specifics", measurements: "Measurements", package: "Package",
};

/** Where on the listing screens a tap landed (Dec 23: the review and the photo viewer used to count for no item). */
export const SESSION_STEPS = ["photos", "grouping", "list", "review", "viewer", "edit"] as const;
export type SessionStep = (typeof SESSION_STEPS)[number];
export const STEP_LABELS: Record<SessionStep, string> = {
  photos: "Adding photos", grouping: "Item check", list: "Results list", review: "Review", viewer: "Looking at photos", edit: "Fixing fields",
};
export type StepTotals = Partial<Record<SessionStep, { taps: number; ms: number }>>;

/** What a tap in the review was for (Dec 29: Dec 27's 20 taps per item couldn't be told apart). */
export const TAP_KINDS = ["scroll", "photos", "answers", "facts", "title", "sku", "price", "fields", "decide", "other"] as const;
export type TapKind = (typeof TAP_KINDS)[number];
export const TAP_LABELS: Record<TapKind, string> = {
  scroll: "Scrolling", photos: "Photos", answers: "One-tap answers", facts: "Brand/size/condition/era", title: "Title", sku: "SKU", price: "Price",
  fields: "Other fields", decide: "Approve/skip/next", other: "Other",
};
export type KindTotals = Partial<Record<TapKind, { taps: number; ms: number }>>;
export const isTapKind = (v: unknown): v is TapKind => (TAP_KINDS as readonly unknown[]).includes(v);

export type ItemSnapshot = Partial<Record<ReviewField, string>>;

export interface ItemMetrics {
  taps: number;
  activeMs: number;
  /** Set when the item was listed or saved; fields that differed from the AI's answer. */
  done?: "listed" | "saved";
  fields?: ReviewField[];
  /** Shown as "Ready to list" when the AI's answer first came in (speed review, Dec 18). */
  ready?: boolean;
}

export interface SessionState {
  sessionId: string;
  startedAt: number;
  lastAt: number | null;
  taps: number;
  activeMs: number;
  /** Attention not on any item card (picking photos, grouping, bulk buttons). */
  batchTaps: number;
  batchActiveMs: number;
  items: Record<number, ItemMetrics>;
  photos: number;
  /** Taps and attention per screen. */
  steps?: StepTotals;
  /** The review's taps by what they were for. */
  kinds?: KindTotals;
  lastKind?: { kind: TapKind; ms: number } | null;
  /** How many of `taps` were keys typed on a keyboard. */
  keys?: number;
  /** Grouping: spots the split self-check flagged, and moves/splits/merges Sel made on the group screen. */
  groupFlags?: number;
  groupFixes?: number;
  /** Moves/splits grouping made by itself (two clues agreed), and how many Sel undid. */
  groupAutoFixes?: number;
  groupUndos?: number;
}

export function newSession(now = Date.now(), id = randomId()): SessionState {
  return { sessionId: id, startedAt: now, lastAt: null, taps: 0, activeMs: 0, batchTaps: 0, batchActiveMs: 0, items: {}, photos: 0 };
}

function randomId(): string {
  try {
    return globalThis.crypto?.randomUUID?.() ?? `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  } catch {
    return `s${Date.now().toString(36)}`;
  }
}

function itemOf(s: SessionState, i: number): ItemMetrics {
  return (s.items[i] ??= { taps: 0, activeMs: 0 });
}

/** One tap/keypress. `item` = the card it landed on (null = not a card), `at` = which screen, and whether it was a key. */
export function recordInteraction(s: SessionState, now: number, item: number | null, at: { step?: SessionStep; key?: boolean; kind?: TapKind } = {}): void {
  const gap = s.lastAt === null ? 0 : Math.max(0, Math.min(ATTENTION_GAP_CAP_MS, now - s.lastAt));
  s.lastAt = now;
  s.taps++;
  s.activeMs += gap;
  s.lastKind = at.kind ? { kind: at.kind, ms: gap } : null;
  if (at.kind) addKind(s, at.kind, 1, gap);
  if (at.key) s.keys = (s.keys ?? 0) + 1;
  if (at.step) {
    const t = ((s.steps ??= {})[at.step] ??= { taps: 0, ms: 0 });
    t.taps++;
    t.ms += gap;
  }
  if (item !== null && Number.isInteger(item) && item >= 0) {
    const m = itemOf(s, item);
    m.taps++;
    m.activeMs += gap;
  } else {
    s.batchTaps++;
    s.batchActiveMs += gap;
  }
}

function addKind(s: SessionState, kind: TapKind, taps: number, ms: number): void {
  const t = ((s.kinds ??= {})[kind] ??= { taps: 0, ms: 0 });
  t.taps += taps;
  t.ms += ms;
  if (t.taps <= 0) delete s.kinds[kind];
}

/** The last touch turned out to be a scroll, not a tap on what was under the finger. */
export function lastWasScroll(s: SessionState): void {
  const k = s.lastKind;
  if (!k || k.kind === "scroll") return;
  addKind(s, k.kind, -1, -k.ms);
  addKind(s, "scroll", 1, k.ms);
  s.lastKind = { kind: "scroll", ms: k.ms };
}

const norm = (v: string | undefined) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Pure: which fields differ between the AI's answer and the final values (blank → blank isn't a change). */
export function correctedFields(ai: ItemSnapshot, final: ItemSnapshot): ReviewField[] {
  const out: ReviewField[] = [];
  for (const f of REVIEW_FIELDS) {
    if (!(f in final)) continue;
    const a = norm(ai[f]);
    const b = norm(final[f]);
    if (a === b) continue;
    if ((f === "price" || f === "floor") && a && b && Number(a) === Number(b)) continue;
    out.push(f);
  }
  return out;
}

/** An item was listed / saved: store which fields were corrected. Returns the review entry to send (once per item). */
export function recordItemDone(s: SessionState, item: number, how: "listed" | "saved", fields: ReviewField[], ready?: boolean): { ms: number; taps: number; fields: ReviewField[]; how: "listed" | "saved" } | null {
  const m = itemOf(s, item);
  if (typeof ready === "boolean" && m.ready === undefined) m.ready = ready;
  const first = !m.done;
  // "listed" beats "saved"; fields are the latest comparison.
  if (!m.done || how === "listed") m.done = how;
  m.fields = fields;
  return first ? { ms: m.activeMs, taps: m.taps, fields, how } : null;
}

export interface SessionSummary {
  sessionId: string;
  startedAt: string;
  wallMs: number;
  activeMs: number;
  taps: number;
  photos: number;
  items: number;
  listed: number;
  saved: number;
  /** Sel's own time per finished item (attention, not waiting). */
  msPerItem: number | null;
  tapsPerItem: number | null;
  itemsCorrected: number;
  corrected: Partial<Record<ReviewField, number>>;
  /** Grouping accuracy log: flagged spots and Sel's own group fixes. */
  groupFlags?: number;
  groupFixes?: number;
  /** Moves/splits grouping made by itself (two clues agreed), and how many Sel undid. */
  groupAutoFixes?: number;
  groupUndos?: number;
  /** Items that showed "Ready to list" when they came in, and how many of those were still changed. */
  readyItems?: number;
  readyCorrected?: number;
  /** Taps and attention per screen, and how many of the taps were typed keys. */
  steps?: StepTotals;
  kinds?: KindTotals;
  keys?: number;
}

/** Pure: the numbers App health shows ("Last session: X s/item, Y taps/item"). */
export function summarizeSession(s: SessionState, now = Date.now()): SessionSummary {
  const done = Object.values(s.items).filter((m) => m.done);
  const corrected: Partial<Record<ReviewField, number>> = {};
  for (const m of done) for (const f of m.fields ?? []) corrected[f] = (corrected[f] ?? 0) + 1;
  const n = done.length;
  return {
    sessionId: s.sessionId,
    startedAt: new Date(s.startedAt).toISOString(),
    wallMs: Math.max(0, (s.lastAt ?? now) - s.startedAt),
    activeMs: s.activeMs,
    taps: s.taps,
    photos: s.photos,
    items: n,
    listed: done.filter((m) => m.done === "listed").length,
    saved: done.filter((m) => m.done === "saved").length,
    msPerItem: n ? Math.round(s.activeMs / n) : null,
    tapsPerItem: n ? Math.round((s.taps / n) * 10) / 10 : null,
    itemsCorrected: done.filter((m) => (m.fields ?? []).length > 0).length,
    corrected,
    ...(s.steps && Object.keys(s.steps).length ? { steps: s.steps } : {}),
    ...(s.kinds && Object.keys(s.kinds).length ? { kinds: s.kinds } : {}),
    ...(s.keys ? { keys: s.keys } : {}),
    ...(s.groupFlags ? { groupFlags: s.groupFlags } : {}),
    ...(s.groupFixes ? { groupFixes: s.groupFixes } : {}),
    ...(s.groupAutoFixes ? { groupAutoFixes: s.groupAutoFixes } : {}),
    ...(s.groupUndos ? { groupUndos: s.groupUndos } : {}),
    ...(done.some((m) => m.ready !== undefined) ? {
      readyItems: done.filter((m) => m.ready).length,
      readyCorrected: done.filter((m) => m.ready && (m.fields ?? []).length > 0).length,
    } : {}),
  };
}

/** Server: validate a summary the browser sent (never trust the numbers blindly). */
export function parseSessionSummary(body: unknown): SessionSummary | null {
  const o = (body ?? {}) as Record<string, unknown>;
  const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  if (typeof o.sessionId !== "string" || !/^[A-Za-z0-9-]{4,64}$/.test(o.sessionId)) return null;
  const items = num(o.items, 2000);
  const taps = num(o.taps, 100_000);
  const activeMs = num(o.activeMs, 24 * 3_600_000);
  const wallMs = num(o.wallMs, 7 * 24 * 3_600_000);
  if (items === null || taps === null || activeMs === null || wallMs === null) return null;
  const corrected: Partial<Record<ReviewField, number>> = {};
  const c = (o.corrected ?? {}) as Record<string, unknown>;
  for (const f of REVIEW_FIELDS) {
    const v = num(c[f], 2000);
    if (v) corrected[f] = Math.round(v);
  }
  const totals = <K extends string>(raw: unknown, names: readonly K[]) => {
    const out: Partial<Record<K, { taps: number; ms: number }>> = {};
    const from = (raw ?? {}) as Record<string, unknown>;
    for (const k of names) {
      const v = (from[k] ?? {}) as Record<string, unknown>;
      const t = num(v.taps, 100_000), ms = num(v.ms, 24 * 3_600_000);
      if (t && ms !== null) out[k] = { taps: Math.round(t), ms: Math.round(ms) };
    }
    return out;
  };
  const steps: StepTotals = totals(o.steps, SESSION_STEPS);
  const kinds: KindTotals = totals(o.kinds, TAP_KINDS);
  const startedAt = typeof o.startedAt === "string" && !Number.isNaN(Date.parse(o.startedAt)) ? o.startedAt : new Date().toISOString();
  return {
    sessionId: o.sessionId,
    startedAt,
    wallMs: Math.round(wallMs),
    activeMs: Math.round(activeMs),
    taps: Math.round(taps),
    photos: Math.round(num(o.photos, 100_000) ?? 0),
    items: Math.round(items),
    listed: Math.round(num(o.listed, 2000) ?? 0),
    saved: Math.round(num(o.saved, 2000) ?? 0),
    msPerItem: items ? Math.round(activeMs / items) : null,
    tapsPerItem: items ? Math.round((taps / items) * 10) / 10 : null,
    itemsCorrected: Math.round(num(o.itemsCorrected, 2000) ?? 0),
    corrected,
    ...(Object.keys(steps).length ? { steps } : {}),
    ...(Object.keys(kinds).length ? { kinds } : {}),
    ...(num(o.keys, 100_000) ? { keys: Math.round(num(o.keys, 100_000)!) } : {}),
    ...(num(o.groupFlags, 2000) ? { groupFlags: Math.round(num(o.groupFlags, 2000)!) } : {}),
    ...(num(o.groupFixes, 5000) ? { groupFixes: Math.round(num(o.groupFixes, 5000)!) } : {}),
    ...(num(o.groupAutoFixes, 5000) ? { groupAutoFixes: Math.round(num(o.groupAutoFixes, 5000)!) } : {}),
    ...(num(o.groupUndos, 5000) ? { groupUndos: Math.round(num(o.groupUndos, 5000)!) } : {}),
    ...(num(o.readyItems, 2000) !== null ? { readyItems: Math.round(num(o.readyItems, 2000)!), readyCorrected: Math.round(Math.min(num(o.readyCorrected, 2000) ?? 0, num(o.readyItems, 2000)!)) } : {}),
  };
}

/** App health: newest session that finished at least one item (copies of one session -> the latest/largest). */
export function pickLastSession(rows: Array<{ created_at: string; detail?: Record<string, unknown> | null }>): (SessionSummary & { at: string }) | null {
  const best = new Map<string, SessionSummary & { at: string }>();
  for (const r of rows) {
    const s = parseSessionSummary(r.detail);
    if (!s || s.items < 1) continue;
    const prev = best.get(s.sessionId);
    if (!prev || s.items > prev.items || (s.items === prev.items && r.created_at > prev.at)) best.set(s.sessionId, { ...s, at: r.created_at });
  }
  let latest: (SessionSummary & { at: string }) | null = null;
  for (const s of best.values()) if (!latest || s.startedAt > latest.startedAt) latest = s;
  return latest;
}

/** "18 s/item, 4.5 taps/item" */
export function sessionLine(s: Pick<SessionSummary, "msPerItem" | "tapsPerItem" | "items">): string {
  if (!s.items || s.msPerItem === null || s.tapsPerItem === null) return "no items finished";
  const sec = s.msPerItem < 10_000 ? (s.msPerItem / 1000).toFixed(1) : String(Math.round(s.msPerItem / 1000));
  return `${sec} s/item, ${s.tapsPerItem} taps/item`;
}

/** "Review 12 taps · 40 s, Fixing fields 5 taps · 20 s" per item, longest first. "" = not measured. */
export function stepsLine(s: Pick<SessionSummary, "steps" | "items">): string {
  return perItem(s.steps, s.items, STEP_LABELS);
}

/** The review's taps per item by what they were for, longest first. "" = not measured. */
export function kindsLine(s: Pick<SessionSummary, "kinds" | "items">): string {
  return perItem(s.kinds, s.items, TAP_LABELS);
}

function perItem<K extends string>(t: Partial<Record<K, { taps: number; ms: number }>> | undefined, items: number, labels: Record<K, string>): string {
  if (!t || !items) return "";
  return (Object.entries(t) as Array<[K, { taps: number; ms: number }]>)
    .sort((a, b) => b[1].ms - a[1].ms)
    .map(([k, v]) => {
      const n = Math.round((v.taps / items) * 10) / 10;
      return `${labels[k]} ${n} tap${n === 1 ? "" : "s"} · ${Math.round(v.ms / items / 1000)} s`;
    })
    .join(", ");
}

/**
 * Listflow tidied an item by itself (filled a required field, cleaned a value):
 * move the AI's answer along so it doesn't count as the seller's correction.
 * Fields the seller had already changed keep the old answer.
 */
export function carryAutoFix(ai: ItemSnapshot, before: ItemSnapshot, after: ItemSnapshot): ItemSnapshot {
  const out = { ...ai };
  for (const f of REVIEW_FIELDS) if (norm(ai[f]) === norm(before[f]) && f in after) out[f] = after[f];
  return out;
}

/** "Price 3, Size 1" (most-corrected first). */
export function correctedLine(c: Partial<Record<ReviewField, number>>): string {
  const parts = (Object.entries(c) as Array<[ReviewField, number]>).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return parts.length ? parts.map(([f, n]) => `${FIELD_LABELS[f]} ${n}`).join(", ") : "none";
}

/** Loose shape of an analysed item (AiResult) — only what's compared. */
export interface SnapshotSource {
  suggestedTitle?: string | null;
  brand?: string | null;
  size?: string | null;
  color?: string | null;
  condition?: string | null;
  itemType?: string | null;
  flaws?: string | null;
  categoryId?: string | null;
  itemSpecifics?: Record<string, string[]> | null;
  measurementsList?: Array<{ key?: string; value?: unknown }> | null;
  packageOverride?: unknown;
}

const stable = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== "").map((k) => `${k}:${stable(o[k])}`).join(",")}}`;
  }
  return String(v);
};

/** Pure: the comparable values of one item (AI answer at analysis time, or what's on screen when it's listed). */
export function reviewSnapshot(r: SnapshotSource | null | undefined, extra: { price?: string; floor?: string } = {}): ItemSnapshot {
  if (!r) return {};
  const specifics = r.itemSpecifics && typeof r.itemSpecifics === "object"
    ? Object.fromEntries(Object.entries(r.itemSpecifics).map(([k, v]) => [k, (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean)]).filter(([, v]) => (v as string[]).length))
    : null;
  return {
    title: r.suggestedTitle ?? "",
    brand: r.brand ?? "",
    size: r.size ?? "",
    color: r.color ?? "",
    condition: r.condition ?? "",
    itemType: r.itemType ?? "",
    flaws: r.flaws ?? "",
    category: r.categoryId ?? "",
    specifics: stable(specifics),
    measurements: stable((r.measurementsList ?? []).map((m) => ({ k: m?.key, v: m?.value }))),
    package: stable(r.packageOverride ?? null),
    ...(extra.price !== undefined ? { price: extra.price } : {}),
    ...(extra.floor !== undefined ? { floor: extra.floor } : {}),
  };
}
