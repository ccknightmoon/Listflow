// Measurements read from tape-measure photos, with a confidence per value.
// The vision step (vision-prompt.ts) reports for each measurement the number
// where the tape meets the garment's edge, a 0–1 confidence and which photo
// it read it from. This file decides what to trust:
//   * only measurements that belong to the garment (no inseam on a tee),
//   * the number must be plausible for that measurement (pit to pit 12–36",
//     a flat waist doubled, …),
//   * confidence below MIN_CONFIDENCE → the field is left BLANK and flagged
//     ("measure it and type it in"), never a guess.
// Filled values go into the internal measurement fields whatever the
// "Measurements: see photos" setting says; that setting only changes the
// description text (store-intro.ts).
import { measurementsFrom, parseMeasurement, MEASUREMENT_ORDER, type Measurement } from "@/lib/item-specifics";

export const MIN_CONFIDENCE = 0.6;
/** A value the model itself marked "approx" counts as less sure. */
const APPROX_PENALTY = 0.15;

const LABEL: Record<Measurement["key"], string> = {
  pitToPit: "Pit to pit", length: "Length", sleeve: "Sleeve", shoulder: "Shoulder to shoulder", waist: "Waist",
  inseam: "Inseam", rise: "Rise", legOpening: "Leg opening", hip: "Hip",
};

/** Plausible inches for an adult garment laid flat (waist = FULL waist). */
const RANGE: Record<Measurement["key"], [number, number]> = {
  pitToPit: [12, 36], length: [16, 44], sleeve: [5, 38], shoulder: [12, 30],
  waist: [22, 60], inseam: [1.5, 38], rise: [6, 18], legOpening: [5, 14], hip: [28, 70],
};

export interface MeasurementFlag {
  key: Measurement["key"];
  /** What the photo seemed to say (kept for the hint, never filled in). */
  read: number | null;
  confidence: number;
  reason: string;
}

export interface TapeResult {
  /** A tape measure was seen in at least one photo. */
  tapeDetected: boolean;
  tapePhotos: number[];
  /** Trusted values (go into the fields). */
  measurements: Measurement[];
  /** Per filled measurement, 0–1. */
  confidence: Partial<Record<Measurement["key"], number>>;
  /** Left blank on purpose. */
  flags: MeasurementFlag[];
  /** Lowest confidence among filled values (null = nothing filled). */
  overall: number | null;
}

type Vision = Record<string, unknown>;
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const conf = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n > 1 ? n / 100 : n)); // accepts 0.8 or 80
};

/**
 * Read the vision answer's measurements + confidences into trusted values and flags.
 * `allowedKeys` empty = garment kind unknown (no eBay category yet, or an
 * accessory): every key is read, without the garment plausibility ranges.
 */
export function readTapeMeasurements(v: Vision, allowedKeys: Set<string>): TapeResult {
  const rangeCheck = allowedKeys.size > 0;
  const nested = obj(v.measurements);
  const confs = obj(v.measurementConfidence);
  const tapePhotos = (Array.isArray(v.tapePhotos) ? v.tapePhotos : []).filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0);
  const tapeSeen = tapePhotos.length > 0 || v.tapeVisible === true || v.tapeVisible === "true";
  // Answers from before the tape fields existed don't say either way.
  const tapeKnown = Array.isArray(v.tapePhotos) || v.tapeVisible !== undefined;
  const measurements: Measurement[] = [];
  const confidence: TapeResult["confidence"] = {};
  const flags: MeasurementFlag[] = [];

  for (const key of MEASUREMENT_ORDER) {
    if (allowedKeys.size && !allowedKeys.has(key)) continue;
    const raw = nested[key] ?? (key === "pitToPit" || key === "length" || key === "waist" || key === "inseam" ? v[key] : undefined);
    const parsed = parseMeasurement(raw);
    if (!parsed) continue;
    const given = conf(confs[key]);
    let c = given;
    // Older answers (no confidence field): a plain number counts as fairly sure, "approx" as unsure.
    if (c === null) c = parsed.approx ? 0.5 : 0.75;
    else if (parsed.approx) c = Math.max(0, c - APPROX_PENALTY);
    c = Math.round(c * 100) / 100;
    const [lo, hi] = RANGE[key];
    let inches = parsed.inches;
    // A flat waist the model forgot to double (e.g. 16" on a 32" waist).
    if (rangeCheck && key === "waist" && inches >= lo / 2 && inches < lo) {
      flags.push({ key, read: inches, confidence: c, reason: `${LABEL[key]}: the tape shows ${inches}" — that looks like half the waist (laid flat). Check and type the full waist.` });
      continue;
    }
    if (rangeCheck && (inches < lo || inches > hi)) {
      flags.push({ key, read: inches, confidence: c, reason: `${LABEL[key]}: ${inches}" isn't a normal ${LABEL[key].toLowerCase()} — measure it and type it in.` });
      continue;
    }
    if (tapeKnown && !tapeSeen && c < 0.9) {
      // No tape photo at all: a number can only be a guess.
      flags.push({ key, read: inches, confidence: Math.min(c, 0.4), reason: `${LABEL[key]}: no tape-measure photo — measure it and type it in.` });
      continue;
    }
    if (c < MIN_CONFIDENCE) {
      flags.push({ key, read: inches, confidence: c, reason: `${LABEL[key]}: the tape was hard to read (${Math.round(c * 100)}% sure) — left blank, measure it and type it in.` });
      continue;
    }
    inches = Math.round(inches * 4) / 4; // quarter inch, like a tape
    // "approx" when the model said so, or rated it only fairly sure (0.6–0.8).
    measurements.push({ key, inches, approx: parsed.approx || (given !== null && c < 0.8) });
    confidence[key] = c;
  }
  const values = Object.values(confidence) as number[];
  return { tapeDetected: tapeSeen, tapePhotos, measurements, confidence, flags, overall: values.length ? Math.min(...values) : null };
}

/** Issue lines for the review card (low-confidence values left blank). */
export function measurementFlagIssues(r: TapeResult): string[] {
  return r.flags.map((f) => f.reason);
}

/** Old path, unchanged: every readable value (used where no garment kind is known). */
export function allVisionMeasurements(v: Vision): Measurement[] {
  const nested = obj(v.measurements);
  return measurementsFrom({ pitToPit: nested.pitToPit ?? v.pitToPit, length: nested.length ?? v.length, waist: nested.waist ?? v.waist, inseam: nested.inseam ?? v.inseam, rise: nested.rise, sleeve: nested.sleeve, shoulder: nested.shoulder, legOpening: nested.legOpening });
}
