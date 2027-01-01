// Notifications settings (Dec 11, 2026; Sel chose the advisor's "daily
// roundup" setup). Every alert type is Right away / In my roundup / Off.
// One or two roundup hours a day send everything waiting as ONE alert.
// Quiet hours hold right-away alerts until they end (sent then as one).
// A daily limit folds extras into the next roundup; nothing is dropped.
// Safety nets: a Best Offer that would expire before the next roundup goes
// right away; approvals always alert (off only after a warning).
// Stored in app_settings.speed_settings.notifications, ONLY as changes from
// the chosen style, so better defaults later reach sellers who never
// touched them. Pure: server side is notify-server.ts.

export type AlertType = "sale" | "ship" | "approvals" | "watcherOffers" | "offers" | "questions" | "reviews" | "returns" | "pace" | "weekly" | "didIt" | "vacation" | "storage" | "reviewReady";
export type Delivery = "now" | "roundup" | "off";
export type Preset = "recommended" | "needs_me" | "once_a_day" | "custom";

export const ALERT_TYPES: AlertType[] = ["reviewReady", "sale", "ship", "approvals", "watcherOffers", "offers", "questions", "reviews", "returns", "pace", "weekly", "didIt", "vacation", "storage"];

export const ALERT_LABELS: Record<AlertType, { title: string; help: string }> = {
  sale: { title: "Sale made", help: "Something sold." },
  ship: { title: "Items to ship", help: "Orders that must ship today. Only when something is due." },
  approvals: { title: "Waiting for your OK", help: "Automations that need your tap before they change anything." },
  watcherOffers: { title: "Offers ready to send", help: "People are watching your items and an offer is ready for your OK. Comes in the evening, when most people shop." },
  offers: { title: "Best Offer received", help: "A buyer made an offer. Offers expire, so these can come right away." },
  questions: { title: "Buyer question", help: "A buyer asked you something." },
  reviews: { title: "Buyer review to answer", help: "A review that asks something, mentions a problem, or is neutral or negative. Plain praise never alerts." },
  returns: { title: "Return opened", help: "A buyer opened a return." },
  pace: { title: "Listing pace", help: "Nothing listed for 3+ days." },
  weekly: { title: "Weekly summary", help: "Your week in one look (Mondays)." },
  didIt: { title: "What Listflow did", help: "Things automations did on their own." },
  vacation: { title: "Vacation ended", help: "Time away is over." },
  reviewReady: { title: "Items ready to review", help: "A batch you left finished on the server. Nothing is listed until you review it." },
  storage: { title: "Space or AI credit running out", help: "Photo storage or downloads close to the free limit, or the AI account out of credit. At most once a day each." },
};

export const PRESETS: Record<Exclude<Preset, "custom">, Record<AlertType, Delivery>> = {
  recommended: { sale: "roundup", ship: "roundup", approvals: "roundup", watcherOffers: "now", offers: "now", questions: "now", reviews: "now", returns: "now", pace: "roundup", weekly: "now", didIt: "off", vacation: "roundup", storage: "now", reviewReady: "now" },
  needs_me: { sale: "off", ship: "roundup", approvals: "roundup", watcherOffers: "now", offers: "now", questions: "now", reviews: "now", returns: "now", pace: "off", weekly: "off", didIt: "off", vacation: "roundup", storage: "now", reviewReady: "now" },
  once_a_day: { sale: "roundup", ship: "roundup", approvals: "roundup", watcherOffers: "roundup", offers: "roundup", questions: "roundup", reviews: "roundup", returns: "roundup", pace: "roundup", weekly: "roundup", didIt: "roundup", vacation: "roundup", storage: "roundup", reviewReady: "roundup" },
};

export const PRESET_LABELS: Record<Preset, { title: string; help: string }> = {
  recommended: { title: "Recommended", help: "Offers, questions, returns, reviews to answer and offers ready to send right away. The rest in your roundup." },
  needs_me: { title: "Only what needs me", help: "Just things you must act on." },
  once_a_day: { title: "Once a day", help: "Everything in your roundup (urgent offers still come early)." },
  custom: { title: "Custom", help: "Your own mix." },
};

export const DEFAULT_ROUNDUP_HOURS = [8];
export const DEFAULT_QUIET = { on: true, from: 21, to: 7 };
export const DEFAULT_DAILY_LIMIT = 8;
export const MAX_DAILY_LIMIT = 50;

/** What we store (only what differs from the style). */
export interface StoredNotifications {
  preset?: Preset;
  roundupHours?: number[];
  types?: Partial<Record<AlertType, Delivery>>;
  quiet?: { on: boolean; from: number; to: number };
  /** null = no limit. */
  dailyLimit?: number | null;
}

/** Resolved, every field filled. */
export interface NotificationPrefs {
  preset: Preset;
  roundupHours: number[];
  types: Record<AlertType, Delivery>;
  quiet: { on: boolean; from: number; to: number };
  dailyLimit: number | null;
}

const isHour = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 23;
const isDelivery = (v: unknown): v is Delivery => v === "now" || v === "roundup" || v === "off";
const isPreset = (v: unknown): v is Preset => v === "recommended" || v === "needs_me" || v === "once_a_day" || v === "custom";

function cleanHours(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const hs = [...new Set(v.filter(isHour))].sort((a, b) => a - b).slice(0, 2);
  return hs.length ? hs : null;
}

/** Fill everything in from the style; anything odd falls back to Recommended. */
export function resolveNotifications(raw: unknown): NotificationPrefs {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const preset: Preset = isPreset(o.preset) ? o.preset : "recommended";
  const base = PRESETS[preset === "custom" ? "recommended" : preset];
  const types = { ...base };
  const t = o.types && typeof o.types === "object" ? (o.types as Record<string, unknown>) : {};
  for (const k of ALERT_TYPES) if (isDelivery(t[k])) types[k] = t[k] as Delivery;
  // A seller who turned "Waiting for your OK" off before this alert had its own row doesn't want it either.
  if (t.approvals === "off" && !isDelivery(t.watcherOffers)) types.watcherOffers = "off";
  const q = o.quiet && typeof o.quiet === "object" ? (o.quiet as Record<string, unknown>) : null;
  const quiet = q && typeof q.on === "boolean" && isHour(q.from) && isHour(q.to) && q.from !== q.to
    ? { on: q.on, from: q.from, to: q.to }
    : { ...DEFAULT_QUIET };
  const lim = o.dailyLimit;
  const dailyLimit = lim === null ? null : typeof lim === "number" && Number.isInteger(lim) && lim >= 1 && lim <= MAX_DAILY_LIMIT ? lim : DEFAULT_DAILY_LIMIT;
  return { preset, roundupHours: cleanHours(o.roundupHours) ?? [...DEFAULT_ROUNDUP_HOURS], types, quiet, dailyLimit };
}

/** Back to the stored shape: only what differs from the style. */
export function storeNotifications(p: NotificationPrefs): StoredNotifications {
  const base = PRESETS[p.preset === "custom" ? "recommended" : p.preset];
  const out: StoredNotifications = { preset: p.preset };
  const types: Partial<Record<AlertType, Delivery>> = {};
  for (const k of ALERT_TYPES) if (p.types[k] !== base[k]) types[k] = p.types[k];
  if (Object.keys(types).length) out.types = types;
  if (p.roundupHours.join(",") !== DEFAULT_ROUNDUP_HOURS.join(",")) out.roundupHours = p.roundupHours;
  if (p.quiet.on !== DEFAULT_QUIET.on || p.quiet.from !== DEFAULT_QUIET.from || p.quiet.to !== DEFAULT_QUIET.to) out.quiet = p.quiet;
  if (p.dailyLimit !== DEFAULT_DAILY_LIMIT) out.dailyLimit = p.dailyLimit;
  return out;
}

/** Validates a PATCH body; returns the stored shape or an error. */
export function parseNotificationsPatch(v: unknown): { ok: true; value: StoredNotifications } | { ok: false; error: string } {
  if (!v || typeof v !== "object") return { ok: false, error: "Notifications must be an object." };
  const o = v as Record<string, unknown>;
  if (o.preset !== undefined && !isPreset(o.preset)) return { ok: false, error: "Unknown notification style." };
  if (o.roundupHours !== undefined && !cleanHours(o.roundupHours)) return { ok: false, error: "Pick 1 or 2 roundup times." };
  if (o.types !== undefined) {
    if (!o.types || typeof o.types !== "object") return { ok: false, error: "Alert choices must be an object." };
    for (const [k, d] of Object.entries(o.types as Record<string, unknown>)) {
      if (!(ALERT_TYPES as string[]).includes(k) || !isDelivery(d)) return { ok: false, error: `Bad choice for ${k}.` };
    }
  }
  if (o.dailyLimit !== undefined && o.dailyLimit !== null && !(typeof o.dailyLimit === "number" && Number.isInteger(o.dailyLimit) && o.dailyLimit >= 1 && o.dailyLimit <= MAX_DAILY_LIMIT)) {
    return { ok: false, error: `Daily limit is 1 to ${MAX_DAILY_LIMIT}, or no limit.` };
  }
  return { ok: true, value: storeNotifications(resolveNotifications(o)) };
}

/** Changing one alert from a style turns it into Custom (same choices kept). */
export function withType(p: NotificationPrefs, type: AlertType, d: Delivery): NotificationPrefs {
  const types = { ...p.types, [type]: d };
  const match = (Object.keys(PRESETS) as Array<keyof typeof PRESETS>).find((k) => ALERT_TYPES.every((t) => PRESETS[k][t] === types[t]));
  return { ...p, types, preset: match ?? "custom" };
}

export function withPreset(p: NotificationPrefs, preset: Exclude<Preset, "custom">): NotificationPrefs {
  return { ...p, preset, types: { ...PRESETS[preset] } };
}

export function inQuietHours(quiet: NotificationPrefs["quiet"], hour: number): boolean {
  if (!quiet.on) return false;
  return quiet.from < quiet.to ? hour >= quiet.from && hour < quiet.to : hour >= quiet.from || hour < quiet.to;
}

/** Hours from `hour` (local) until the next roundup hour (0 = this hour). */
export function hoursToNextRoundup(roundupHours: number[], hour: number): number {
  return Math.min(...roundupHours.map((r) => (r - hour + 24) % 24));
}

export interface RouteOpts {
  /** Local hour now. */
  hour: number;
  /** Alerts already sent right away today (local day). */
  sentToday: number;
  /** For offers: hours until it expires. */
  expiresInHours?: number | null;
}

export type Route = "now" | "queue" | "drop";

/**
 * Where an alert goes: sent now, queued (for the roundup or the end of quiet
 * hours, whichever comes first, see flushDue), or dropped (seller turned it off).
 */
export function routeAlert(p: NotificationPrefs, type: AlertType, o: RouteOpts): Route {
  let d = p.types[type];
  // Safety net: an offer that would expire before the next roundup comes now.
  if (type === "offers" && d === "roundup" && o.expiresInHours != null && o.expiresInHours <= hoursToNextRoundup(p.roundupHours, o.hour) + 1) d = "now";
  if (d === "off") return "drop";
  if (d === "roundup") return "queue";
  if (inQuietHours(p.quiet, o.hour)) return "queue";
  if (p.dailyLimit != null && o.sentToday >= p.dailyLimit) return "queue";
  return "now";
}

export interface QueuedAlert { type: AlertType; title: string; body: string; url: string; createdAt: string; viaRoundup: boolean }

/**
 * Send the queue now? At a roundup hour everything goes. When quiet hours
 * end, alerts that were held only by quiet hours / the limit go (as one).
 */
export function flushDue(p: NotificationPrefs, hour: number, queued: QueuedAlert[], lastFlushHourKey: string | null, hourKey: string): { flush: QueuedAlert[]; roundup: boolean } {
  if (!queued.length || lastFlushHourKey === hourKey) return { flush: [], roundup: false };
  if (p.roundupHours.includes(hour)) return { flush: queued, roundup: true };
  if (!inQuietHours(p.quiet, hour)) {
    const held = queued.filter((q) => !q.viaRoundup);
    if (held.length) return { flush: held, roundup: false };
  }
  return { flush: [], roundup: false };
}

const PLURAL: Record<AlertType, [string, string]> = {
  sale: ["sale", "sales"],
  ship: ["to ship", "to ship"],
  approvals: ["OK waiting", "OKs waiting"],
  watcherOffers: ["batch of offers to send", "batches of offers to send"],
  offers: ["offer", "offers"],
  questions: ["question", "questions"],
  reviews: ["review to answer", "reviews to answer"],
  returns: ["return", "returns"],
  pace: ["listing nudge", "listing nudges"],
  weekly: ["weekly summary", "weekly summaries"],
  didIt: ["thing done", "things done"],
  vacation: ["vacation notice", "vacation notices"],
  storage: ["space warning", "space warnings"],
  reviewReady: ["batch to review", "batches to review"],
};

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;

/** One combined alert. "Ship" counts its own number (the alert body says how many). */
export function combinedMessage(items: QueuedAlert[], opts: { roundup: boolean; hour: number; shipCount?: number }): { title: string; body: string; url: string } {
  if (items.length === 1 && !opts.roundup) return { title: items[0].title, body: items[0].body, url: items[0].url };
  const counts = new Map<AlertType, number>();
  for (const i of items) counts.set(i.type, (counts.get(i.type) ?? 0) + 1);
  const parts: string[] = [];
  for (const t of ALERT_TYPES) {
    let n = counts.get(t) ?? 0;
    if (t === "ship" && n) n = Math.max(1, opts.shipCount ?? 1);
    if (!n) continue;
    parts.push(`${n} ${PLURAL[t][n === 1 ? 0 : 1]}`);
  }
  const title = opts.roundup ? `Your ${hourLabel(opts.hour)} to-do` : "While you were away";
  return { title, body: parts.join(" · "), url: "/todo" };
}

/** Approvals expiry: until the next roundup + 3 hours, at least 23 hours. */
export function approvalExpiryHours(p: NotificationPrefs, hour: number): number {
  if (p.types.approvals !== "roundup") return 23;
  return Math.max(23, hoursToNextRoundup(p.roundupHours, hour) + 3);
}

export { hourLabel };
