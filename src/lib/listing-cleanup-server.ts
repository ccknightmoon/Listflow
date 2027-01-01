// Server side of "Clean up listings": reads the tag photos, prepares the
// fixes, and sends the ones the seller approved. Nothing reaches eBay unless
// its row was approved ("queued") on the Clean up screen.
//
// It runs in its own small chain of 60-second calls (/api/cleanup/run), apart
// from the listing queue, so a clean-up can never slow down or block a batch;
// photo reads wait while a batch is being read.
import type { SupabaseClient } from "@supabase/supabase-js";
import { openAIPost, type OpenAIError } from "@/lib/openai-request";
import { visionModel } from "@/lib/ai-models";
import { looksOutOfCredit } from "@/lib/ai-credit";
import { withBackoff } from "@/lib/backoff";
import { checkAndConsumeAiUsage, DAILY_AI_CALL_LIMIT, msUntilLimitReset } from "@/lib/ai-usage";
import { resolveImagesForOpenAI } from "@/lib/private-photos-server";
import { TAG_FINDER_PROMPT } from "@/lib/photo-plan";
import { getLiveItem, isEndedStatus, liveItemHash, type LiveItem } from "@/lib/ebay-item";
import { markSynced } from "@/lib/ebay-item-import";
import { ebayConnectionForUser } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { invalidateListingsAround } from "@/lib/ebay-listings";
import { fetchAspectDefs } from "@/lib/ebay-aspects";
import { chooseCategory } from "@/lib/ebay-category";
import { isKidsPath } from "@/lib/kids-tag";
import { isEbayRateLimit } from "@/lib/listing-refresh";
import { tradingItemCall } from "@/lib/trading-publish";
import { describeTradingErrors, type TradingItemInput, type TradingResult } from "@/lib/trading-listing";
import { letterSize } from "@/lib/size-mapping";
import type { AspectDef, Aspects } from "@/lib/item-specifics";
import { alreadyThere, applySet, aspect, buildFix, decide, findProblems, movedOn, needsPhotos, plainRefusal, sideOf, valuesOf, type CleanItem, type Draftish, type Fix, type TagRead } from "@/lib/listing-cleanup";
import { workerToken } from "@/lib/jobs/trigger";
import { tableMissing, type FixRow } from "@/lib/listing-cleanup-store";

// ------------------------------------------------------------- photo read --

export const TAG_READ_PROMPT = `These photos show ONE secondhand clothing item or accessory. The first is the whole item; the others are its tags or labels.
Read ONLY what is printed or sewn on the tags. Never take a brand from the print, logo, picture, team or band on the item, and never guess from the style.
Answer JSON only:
{"brand": "the maker's name on the neck/waist tag exactly as printed (e.g. 'Hanes', 'Fruit of the Loom'), empty if no tag shows one",
 "brandClear": <true only if every letter of that name is clearly readable>,
 "sizeLine": "the whole size line as printed, including words like YOUTH, ADULT, chest range and foreign codes (e.g. 'YOUTH L (14-16)', 'ADULT 2XL (50-52)'), empty if none",
 "size": "just the size (e.g. 'L', '2XL', '32x30'), empty if not readable",
 "tagText": "all other text on the tags",
 "material": "the main fiber of the outside fabric from the care tag, one word (e.g. 'Nylon'), empty if not shown",
 "madeFor": "men, women or kids if the tag says so or the garment's cut makes it plain, else empty",
 "tagPhoto": <number of the photo that shows the brand or size best, 0 if none>}`;

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const isTrue = (v: unknown) => v === true || v === "true";

export function parseTagAnswer(raw: Record<string, unknown> | null, photos: string[]): { read: TagRead; tagPhoto: string | null } {
  const r = raw ?? {};
  const mf = str(r.madeFor).toLowerCase();
  const read: TagRead = {
    brand: str(r.brand), size: str(r.size), sizeLine: str(r.sizeLine), tagText: str(r.tagText), material: str(r.material), clear: isTrue(r.brandClear),
    madeFor: /^wom/.test(mf) ? "women" : /^men/.test(mf) ? "men" : /^(kid|boy|girl|youth)/.test(mf) ? "kids" : "", seen: false,
  };
  read.seen = !!(read.brand || read.size || read.sizeLine || read.tagText);
  const n = Number(r.tagPhoto);
  return { read, tagPhoto: read.seen && Number.isInteger(n) && n > 0 && n < photos.length ? photos[n] : null };
}

/** Thrown when the read should simply happen later. */
export class WaitError extends Error {
  constructor(message: string, public ms: number, /** Applies to every waiting photo read, not just this item. */ public everyone = false) { super(message); }
}

/** Leaves room for the day's new items: clean-up stops reading at half the daily AI limit. */
export const CLEANUP_DAILY_STOP = Math.floor(DAILY_AI_CALL_LIMIT / 2);

async function ask(apiKey: string, content: unknown[], max: number): Promise<Record<string, unknown>> {
  const res = (await withBackoff(() => openAIPost(apiKey, { model: visionModel(), max_tokens: max, response_format: { type: "json_object" }, messages: [{ role: "user", content }] }), 2)) as { choices?: { message?: { content?: string } }[] };
  return JSON.parse(res.choices?.[0]?.message?.content ?? "{}") as Record<string, unknown>;
}

/**
 * Two small looks instead of one big one: all photos at low detail to find
 * the tags, then only the tags (and the item itself) at full detail.
 */
export async function readTags(userId: string, apiKey: string | null, photos: string[]): Promise<{ read: TagRead; tagPhoto: string | null }> {
  if (!apiKey) throw new WaitError("AI isn't set up.", 3_600_000, true);
  const usage = await checkAndConsumeAiUsage(userId, 2);
  if (!usage.allowed || (usage.dayUsed ?? 0) > CLEANUP_DAILY_STOP) {
    throw new WaitError("Paused to leave today's AI reads for your new items. It carries on by itself.", msUntilLimitReset(usage.reason === "month" ? "month" : "day"), true);
  }
  const urls = photos.slice(0, 24);
  const resolved = await resolveImagesForOpenAI(urls.map((url) => ({ url })), userId);
  const img = (i: number, detail: "low" | "high") => ({ type: "image_url", image_url: { url: resolved[i].url, detail } });
  try {
    let tags: number[];
    if (urls.length <= 3) tags = urls.map((_, i) => i).slice(1);
    else {
      const f = await ask(apiKey, [{ type: "text", text: TAG_FINDER_PROMPT }, ...urls.map((_, i) => img(i, "low"))], 300);
      tags = (Array.isArray(f.tags) ? f.tags : []).filter((x): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < urls.length).slice(0, 3);
    }
    const used = [0, ...tags];
    const raw = await ask(apiKey, [{ type: "text", text: TAG_READ_PROMPT }, ...used.flatMap((i, n) => [{ type: "text", text: `Photo ${n}:` }, img(i, urls.length <= 3 || n > 0 ? "high" : "low")])], 700);
    return parseTagAnswer(raw, used.map((i) => urls[i]));
  } catch (e) {
    if ((e as OpenAIError).outOfCredit || looksOutOfCredit((e as Error).message)) throw new WaitError("Your AI credit has run out, so reading photos is paused. It carries on once you add more.", 3_600_000, true);
    if ((e as OpenAIError).isRateLimit) throw new WaitError("The AI is busy. Trying again in a minute.", 60_000);
    throw e;
  }
}

// ------------------------------------------------------------ one listing --

export interface CleanupDeps {
  getLive(listingId: string): Promise<LiveItem | { error: string }>;
  readTags(photos: string[]): Promise<{ read: TagRead; tagPhoto: string | null }>;
  defs(categoryId: string): Promise<AspectDef[]>;
  /** eBay's category search, for pairs the rules don't know. */
  findCategory(title: string, itemType: string | null, who: "Girls" | "Boys" | "Women" | "Men"): Promise<{ id: string; path: string } | null>;
  send(item: TradingItemInput): Promise<TradingResult>;
  /** Keeps what was on eBay BEFORE the change goes out. */
  saveUndo(row: FixRow, undo: Fix): Promise<void>;
  /** Brings Listflow's copy of the changed fields in line with eBay. Other edits waiting in the draft stay. */
  saveDraft(row: FixRow, live: LiveItem, changed: Fix): Promise<void>;
  /** The draft's listing today (a relisted item has a new number), null when it isn't listed. */
  listingNow(row: FixRow): Promise<string | null>;
  now(): number;
}
type Patch = Partial<FixRow>;

const itemOf = (l: LiveItem, noTag = false): CleanItem => ({ title: l.title, categoryId: l.categoryId, categoryPath: l.categoryName, aspects: l.specifics, noTag });

async function readLive(row: FixRow, deps: CleanupDeps): Promise<LiveItem | Patch> {
  const live = await deps.getLive(row.listing_id);
  if ("error" in live) throw new Error(`Couldn't read the listing from eBay: ${live.error}`);
  if (isEndedStatus(live.status)) return { status: "nothing", error: null, notes: ["This listing has ended."] };
  if (live.inventoryModel) return { status: "look", notes: ["eBay doesn't let this listing be changed in place. Open it and use Update on eBay."] };
  return live;
}
const isPatch = (x: LiveItem | Patch): x is Patch => !("itemId" in x);

async function categoryFor(d: Draftish, i: CleanItem, deps: CleanupDeps): Promise<{ id: string; path: string } | null | "none"> {
  if (!d.category) return null;
  if ("id" in d.category) return d.category;
  const who = d.category.search;
  const c = await deps.findCategory(i.title, aspect(i.aspects, "Type") || null, who);
  if (!c) return "none";
  const path = c.path.replace(/\s*[:>]\s*/g, " > ");
  const ok = who === "Girls" || who === "Boys" ? isKidsPath(path) : sideOf(path) === who.toLowerCase();
  return ok ? c : "none";
}

/** "Size: L" in the description when the item is really `size`. */
export function oldSizeInText(html: string, size: string): string | null {
  const want = letterSize(size);
  if (!want) return null;
  const said = html.replace(/<[^>]+>/g, " ").match(/\bsize\s*(?:is|[:=-])?\s*((?:x{1,4}|[2-5]x)?l|x{0,3}s|m|small|medium|large|x-large)\b/i)?.[1];
  const has = letterSize(said);
  return has && has !== want ? has : null;
}

/** Look at one listing as it is on eBay now and work out a suggestion. Changes nothing on eBay. */
export async function readOne(was: FixRow, deps: CleanupDeps): Promise<Patch> {
  const row = { ...was, listing_id: (await deps.listingNow(was)) ?? was.listing_id };
  const live = await readLive(row, deps);
  if (isPatch(live)) return live;
  const i = itemOf(live);
  const problems = findProblems(i);
  const base: Patch = { listing_id: row.listing_id, title: live.title, thumbnail: live.pictures[0] ?? row.thumbnail, price: live.price, error: null, fix: null, before: null, undo: null, done_at: null, notes: [], sure: false };
  if (!problems.length) return { ...base, status: "nothing", notes: ["Already fine on eBay."] };
  const got = needsPhotos(problems, live.title) && live.pictures.length ? await deps.readTags(live.pictures) : null;
  const d = decide(i, got?.read ?? null);
  const withPhoto: Patch = { ...base, tag_photo: got?.tagPhoto ?? null, kind: d?.kind ?? problems[0] };
  if (!d) return { ...withPhoto, status: "nothing", notes: [got?.read.seen ? "The tag doesn't show it clearly." : "No tag found in the photos."] };
  if ("look" in d) return { ...withPhoto, status: "look", notes: [d.look] };
  let cat = await categoryFor(d, i, deps);
  if (cat === "none") {
    // Without the right category a child's or women's fix is only half a fix.
    return { ...withPhoto, status: "look", notes: [...d.notes, "eBay's right category wasn't clear. Open it to pick one."] };
  }
  const defs = await deps.defs(cat?.id ?? live.categoryId ?? "");
  if (!defs.length) throw new Error("eBay's list of fields didn't load.");
  const built = buildFix(i, d, cat, defs);
  if ("look" in built) {
    // The move isn't possible, but a brand read off the tag still is.
    if (cat && d.brand) {
      cat = null;
      const only = buildFix(i, { kind: "brand", sure: d.sure, brand: d.brand, notes: [] }, null, await deps.defs(live.categoryId ?? ""));
      if ("fix" in only) return { ...withPhoto, kind: "brand", status: "ready", sure: d.sure, fix: only.fix, before: valuesOf(i, only.fix), notes: [`Also check the category: ${built.look}`] };
    }
    return { ...withPhoto, status: "look", notes: [...d.notes, built.look] };
  }
  const old = oldSizeInText(live.descriptionHtml, built.fix.set.Size?.[0] ?? (d.kind === "size" ? aspect(i.aspects, "Size") : ""));
  return { ...withPhoto, status: "ready", sure: d.sure, fix: built.fix, before: valuesOf(i, built.fix), notes: [...d.notes, ...(old ? [`The description still says size ${old}. Listflow doesn't change that text.`] : [])] };
}

/** Exactly the changed fields; specifics go as eBay's own list with only those values replaced. */
export function reviseInput(live: CleanItem & { listingId: string }, fix: Fix): TradingItemInput {
  return {
    itemId: live.listingId,
    // Blank title / description = left exactly as they are on eBay.
    title: fix.title ?? "",
    descriptionHtml: "",
    ...(fix.category ? { categoryId: fix.category.id } : {}),
    ...(Object.keys(fix.set).length || fix.category ? { aspects: applySet(live.aspects, fix.set) } : {}),
  };
}

async function change(row: FixRow, live: LiveItem, target: Fix, deps: CleanupDeps): Promise<{ after: LiveItem } | { error: string }> {
  const r = await deps.send(reviseInput({ ...itemOf(live), listingId: row.listing_id }, target));
  if (!r.ok) {
    if (isEbayRateLimit(r.errors)) throw new WaitError("eBay asked to slow down. Trying again in a minute.", 60_000);
    return { error: plainRefusal(describeTradingErrors(r, "eBay refused the change")) };
  }
  const after = await deps.getLive(row.listing_id);
  if ("error" in after) return { after: { ...live, title: target.title ?? live.title, categoryId: target.category?.id ?? live.categoryId, categoryName: target.category?.path ?? live.categoryName, specifics: applySet(live.specifics, target.set) } };
  await deps.saveDraft(row, after, target);
  return { after };
}

/** Send one approved fix. */
export async function sendOne(row: FixRow, deps: CleanupDeps): Promise<Patch> {
  if (!row.fix || !row.before) return { status: "failed", error: "Nothing to send. Tap Check again." };
  const live = await readLive(row, deps);
  if (isPatch(live)) return live.status === "look" ? { ...live, status: "failed", error: live.notes?.[0] ?? null } : live;
  const i = itemOf(live);
  const done: Patch = { status: "done", error: null, done_at: new Date(deps.now()).toISOString() };
  if (alreadyThere(i, row.fix)) { await deps.saveDraft(row, live, row.fix); return done; }
  const moved = movedOn(i, row.before, row.fix);
  if (moved.length) return { status: "failed", error: `The ${moved.join(" and ").toLowerCase()} changed on eBay since this was checked, so it was left alone.` };
  const undo = row.undo ?? valuesOf(i, row.fix);
  if (!row.undo) await deps.saveUndo(row, undo);
  const r = await change(row, live, row.fix, deps);
  if ("error" in r) return { status: "failed", error: r.error, undo: null };
  if (!alreadyThere(itemOf(r.after), row.fix)) return { ...done, undo, notes: [...(row.notes ?? []), "eBay adjusted part of this. Have a look at the listing."] };
  return { ...done, undo };
}

/** Put back what was there before. Anything edited on eBay since stays as it is. */
export async function undoOne(row: FixRow, deps: CleanupDeps): Promise<Patch> {
  if (!row.undo || !row.fix) return { status: "done", error: "There's nothing saved to put back." };
  const live = await readLive(row, deps);
  if (isPatch(live)) return { status: "done", error: live.notes?.[0] ?? null };
  const i = itemOf(live);
  if (alreadyThere(i, row.undo)) return { status: "undone", error: null };
  const moved = new Set(movedOn(i, row.fix, row.undo));
  const back: Fix = { set: Object.fromEntries(Object.entries(row.undo.set).filter(([k]) => !moved.has(k))) };
  if (row.undo.title !== undefined && !moved.has("title")) back.title = row.undo.title;
  if (row.undo.category && !moved.has("category")) back.category = row.undo.category;
  if (back.title === undefined && !back.category && !Object.keys(back.set).length) return { status: "done", error: "It was edited on eBay since, so it was left alone." };
  const r = await change(row, live, back, deps);
  return "error" in r ? { status: "done", error: `Couldn't undo: ${r.error}` } : { status: "undone", error: null };
}

// ------------------------------------------------------------- the worker --

const LOCK_MS = 3 * 60_000;
const MAX_TRIES = 3;
const WORKING: Record<string, { from: FixRow["status"]; run: typeof readOne }> = {
  reading: { from: "to_read", run: readOne },
  sending: { from: "queued", run: sendOne },
  undoing: { from: "undo_queued", run: undoOne },
};

export function cleanupDeps(db: SupabaseClient, userId: string): CleanupDeps {
  return {
    getLive: (id) => getLiveItem(id),
    readTags: (photos) => readTags(userId, process.env.OPENAI_API_KEY ?? null, photos),
    defs: fetchAspectDefs,
    async findCategory(title, itemType, who) {
      const c = await chooseCategory({ title, itemType, department: who });
      return c.needsReview || !c.categoryId || !c.categoryPath ? null : { id: c.categoryId, path: c.categoryPath };
    },
    send: (item) => tradingItemCall("ReviseFixedPriceItem", item),
    async saveUndo(row, undo) {
      const { error } = await db.from("listing_fixes").update({ undo }).eq("user_id", userId).eq("draft_id", row.draft_id);
      if (error) throw new Error("Couldn't save the values for Undo, so nothing was sent.");
    },
    async listingNow(row) {
      const { data, error } = await db.from("drafts").select("ebay_listing_id").eq("id", row.draft_id).eq("user_id", userId).maybeSingle();
      if (error) throw new Error("The draft couldn't be read.");
      return (data?.ebay_listing_id as string | null | undefined) ?? null;
    },
    async saveDraft(row, live, changed) {
      invalidateListingsAround(userId);
      const { data } = await db.from("drafts").select("item_specifics").eq("id", row.draft_id).eq("user_id", userId).maybeSingle();
      const cur = data?.item_specifics && typeof data.item_specifics === "object" ? (data.item_specifics as Record<string, unknown>) : {};
      const one = (n: string) => aspect(live.specifics, n) || null;
      const names = Object.keys(changed.set);
      const from = (n: string) => { const k = Object.keys(live.specifics).find((x) => x.toLowerCase() === n.toLowerCase()); return k ? live.specifics[k] : null; };
      const aspects = applySet((cur.aspects && typeof cur.aspects === "object" ? cur.aspects : live.specifics) as Aspects, Object.fromEntries(names.map((n) => [n, from(n)])));
      const { error } = await db.from("drafts").update({
        ...(changed.title !== undefined ? { title: live.title } : {}),
        ...(changed.set.Brand !== undefined ? { brand: one("Brand") } : {}),
        ...(changed.set.Size !== undefined ? { size: one("Size") } : {}),
        item_specifics: { ...cur, ...(changed.category ? { categoryId: live.categoryId, categoryPath: live.categoryName } : {}), aspects },
      }).eq("id", row.draft_id).eq("user_id", userId);
      if (error) throw new Error("Listflow couldn't save its copy.");
      await markSynced(db, userId, row.draft_id, liveItemHash(live), live);
    },
    now: () => Date.now(),
  };
}

/** One claimed row, whatever happens: its new state is always written. */
export async function runRow(db: SupabaseClient, row: FixRow, deps: CleanupDeps): Promise<FixRow["status"]> {
  const w = WORKING[row.status];
  let patch: Patch;
  try {
    patch = { ...(await w.run(row, deps)), attempts: 0 };
  } catch (e) {
    if (e instanceof WaitError) {
      patch = { status: w.from, error: e.message, run_after: new Date(deps.now() + e.ms).toISOString(), attempts: Math.max(0, row.attempts - 1) };
      if (e.everyone) await db.from("listing_fixes").update({ run_after: patch.run_after, error: e.message }).eq("user_id", row.user_id).eq("status", "to_read");
    } else {
      console.error(JSON.stringify({ event: "listing_cleanup", step: row.status, draftId: row.draft_id, error: (e as Error).message }));
      const plain = row.status === "reading" ? "This one couldn't be read." : row.status === "sending" ? "This one didn't go through." : "Couldn't undo this one.";
      patch = row.attempts >= MAX_TRIES
        ? { status: row.status === "undoing" ? "done" : "failed", error: `${plain} ${(e as Error).message}` }
        : { status: w.from, run_after: new Date(deps.now() + 30_000).toISOString() };
    }
  }
  const { error } = await db.from("listing_fixes").update({ ...patch, locked_until: null, updated_at: new Date(deps.now()).toISOString() }).eq("user_id", row.user_id).eq("draft_id", row.draft_id).eq("status", row.status);
  if (error) console.error("listing_cleanup save:", error.message);
  return patch.status ?? row.status;
}

async function claim(db: SupabaseClient, from: FixRow["status"], to: FixRow["status"], limit: number, skipUsers: Set<string>): Promise<FixRow[]> {
  const now = new Date();
  let q = db.from("listing_fixes").select("*").eq("status", from).lte("run_after", now.toISOString());
  if (skipUsers.size) q = q.not("user_id", "in", `(${[...skipUsers].join(",")})`);
  const { data, error } = await q.order("run_after", { ascending: true }).order("created_at", { ascending: true }).limit(limit);
  if (error) { if (!tableMissing(error)) console.error("listing_cleanup claim:", error.message); return []; }
  const out: FixRow[] = [];
  for (const r of (data ?? []) as FixRow[]) {
    // Only one worker gets it: the update matches nothing once the status moved on.
    const { data: got } = await db.from("listing_fixes").update({ status: to, locked_until: new Date(now.getTime() + LOCK_MS).toISOString(), attempts: r.attempts + 1 })
      .eq("user_id", r.user_id).eq("draft_id", r.draft_id).eq("status", from).select("*");
    if (got?.length) out.push(got[0] as FixRow);
  }
  return out;
}

/** A batch being read on the server comes first. */
async function batchBusy(db: SupabaseClient): Promise<Set<string>> {
  const { data } = await db.from("listing_jobs").select("user_id").in("kind", ["group", "analyze"]).in("status", ["queued", "running"]).lte("run_after", new Date().toISOString()).limit(1000);
  return new Set((data ?? []).map((r) => r.user_id as string));
}

/** Time until the next row that is only waiting for its turn, or null. */
async function nextDueIn(db: SupabaseClient): Promise<number | null> {
  const { data } = await db.from("listing_fixes").select("run_after").in("status", ["to_read", "queued", "undo_queued"]).gt("run_after", new Date().toISOString()).order("run_after", { ascending: true }).limit(1);
  const at = Date.parse((data?.[0] as { run_after?: string } | undefined)?.run_after ?? "");
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

const READ_AT_ONCE = 4;
const SEND_AT_ONCE = 2;

/** Work until the time is up. `more` = something is still due, so start the next call. */
export async function runCleanup(db: SupabaseClient, budgetMs = 30_000): Promise<{ processed: number; more: boolean }> {
  const until = Date.now() + budgetMs;
  const nowIso = new Date().toISOString();
  // A call that was cut off: its rows go back in line (sending is safe to
  // repeat, it first looks whether eBay already has the change).
  for (const [status, w] of Object.entries(WORKING)) await db.from("listing_fixes").update({ status: w.from, locked_until: null }).eq("status", status).lt("locked_until", nowIso);
  let processed = 0, waited = false;
  const noEbay = new Set<string>();
  const conns = new Map<string, Awaited<ReturnType<typeof ebayConnectionForUser>>>();
  while (Date.now() < until) {
    let rows = await claim(db, "queued", "sending", SEND_AT_ONCE, noEbay);
    if (!rows.length) rows = await claim(db, "undo_queued", "undoing", SEND_AT_ONCE, noEbay);
    if (!rows.length) rows = await claim(db, "to_read", "reading", READ_AT_ONCE, new Set([...noEbay, ...(await batchBusy(db))]));
    if (!rows.length) {
      // A short wait (eBay or the AI asked to slow down) is waited out here.
      const ms = await nextDueIn(db);
      if (ms === null || ms > 70_000) return { processed, more: false };
      waited = true;
      await new Promise((ok) => setTimeout(ok, Math.min(ms + 200, Math.max(0, until - Date.now()))));
      continue;
    }
    await Promise.all(rows.map(async (row) => {
      if (!conns.has(row.user_id)) conns.set(row.user_id, await ebayConnectionForUser(db, row.user_id).catch(() => null));
      const conn = conns.get(row.user_id);
      const deps = cleanupDeps(db, row.user_id);
      if (!conn) {
        noEbay.add(row.user_id);
        await db.from("listing_fixes").update({ status: WORKING[row.status].from, locked_until: null, attempts: row.attempts - 1, run_after: new Date(Date.now() + 3_600_000).toISOString(), error: "eBay isn't connected." }).eq("user_id", row.user_id).eq("draft_id", row.draft_id);
        return;
      }
      await ebayContext.run(conn, () => runRow(db, row, deps));
      processed++;
    }));
  }
  return { processed, more: processed > 0 || waited };
}

/** Anything due right now, and nobody on it? (The hourly sync's safety net.) */
export async function cleanupDue(db: SupabaseClient): Promise<boolean> {
  const { count, error } = await db.from("listing_fixes").select("draft_id", { count: "exact", head: true }).in("status", ["to_read", "queued", "undo_queued", "reading", "sending", "undoing"]).lte("run_after", new Date().toISOString());
  return !error && (count ?? 0) > 0;
}

/** Start the worker and move on. Never throws. */
export async function startCleanup(origin: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const token = workerToken();
  if (!token) return;
  const base = (process.env.NEXT_PUBLIC_APP_URL || origin).replace(/\/$/, "");
  await fetchImpl(`${base}/api/cleanup/run`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2500) }).catch(() => null);
}
