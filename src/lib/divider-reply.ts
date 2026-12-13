// Parsing the card-finding call's answer (/api/detect-item-dividers).
// Pure functions only -- tested in divider-reply.test.ts.

import { FINGERPRINT_ITEM_SCHEMA, parseFingerprints, type Fingerprint } from "@/lib/photo-fingerprint";

export const DIVIDER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["markers", "photos"],
  properties: {
    markers: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["index", "code"], properties: { index: { type: "integer" }, code: { type: "string" } } },
    },
    photos: { type: "array", items: FINGERPRINT_ITEM_SCHEMA },
  },
} as const;

/**
 * Pure: the model's text -> markers + fingerprints, or null when the text
 * isn't usable JSON (the caller asks again instead of failing the batch).
 * Out-of-range or malformed entries are dropped, never trusted. A marker
 * with an empty code is kept (Dec 13: a bag marker whose writing can't be
 * read still ends its item; the number is read again sharp or asked).
 */
export function parseDividerReply(raw: string, count: number): { markers: Array<{ index: number; code: string }>; fingerprints: Array<Fingerprint | null> } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
  } catch {
    return null;
  }
  const o = (parsed ?? {}) as { markers?: unknown; photos?: unknown };
  if (!Array.isArray(o.markers)) return null;
  const seen = new Set<number>();
  const markers = (o.markers as Array<{ index?: unknown; code?: unknown }>)
    .filter((m): m is { index: number; code: string } =>
      typeof m?.index === "number" && Number.isInteger(m.index) && m.index >= 0 && m.index < count && typeof m.code === "string")
    .filter((m) => (seen.has(m.index) ? false : (seen.add(m.index), true)))
    .map((m) => ({ index: m.index, code: m.code.trim() }));
  return { markers, fingerprints: parseFingerprints(o.photos, count) };
}

/** Pure: the "same item?" look's answer. Anything unclear = not sure. */
export function parseSameReply(raw: string): { same: boolean; sure: boolean } {
  try {
    const o = JSON.parse(raw.replace(/```json|```/g, "").trim()) as { same?: unknown; sure?: unknown };
    return { same: o.same === true, sure: o.sure === true && typeof o.same === "boolean" };
  } catch {
    return { same: false, sure: false };
  }
}
