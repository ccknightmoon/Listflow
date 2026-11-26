// Voice notes (Phase 3): "pit to pit 22, length 28, small hole left cuff,
// 1990s" -> measurements + flaws + notes. Pure, no AI (the audio is
// transcribed by OpenAI; this turns the words into fields).

export interface VoiceFields {
  measurements: Array<{ name: string; value: string }>;
  flaws: string[];
  era: string | null;
  notes: string;
}

const MEASURES: Array<{ name: string; re: RegExp }> = [
  { name: "Pit to pit", re: /\b(?:pit\s*(?:to|2)\s*pit|p2p|chest)\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Length", re: /\blength\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Sleeve", re: /\bsleeves?\s*(?:is\s*|are\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Shoulder", re: /\bshoulders?\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Waist", re: /\bwaist\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Inseam", re: /\binseam\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
  { name: "Rise", re: /\brise\s*(?:is\s*)?(\d{1,2}(?:\.\d|\s*and\s*a\s*half|\s*1\/2)?)/i },
];
const FLAW_WORDS = /\b(hole|holes|stain|stains|stained|tear|torn|rip|ripped|fading|faded|pilling|snag|snags|crack|cracking|discolou?r(?:ation|ed)?|spot|spots|missing|broken|fray(?:ed|ing)?|wear|worn|odor|smell)\b/i;
const ERA = /\b(?:(?:19)?([5-9]0)'?s|(20[0-2]0)s|y2k)\b/i;

function cleanNum(v: string): string {
  return v.replace(/\s*and\s*a\s*half/i, ".5").replace(/\s*1\/2/, ".5").trim();
}

export function parseVoiceNote(text: string): VoiceFields {
  const t = (text ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
  const measurements: VoiceFields["measurements"] = [];
  for (const m of MEASURES) {
    const hit = t.match(m.re);
    if (hit) measurements.push({ name: m.name, value: `${cleanNum(hit[1])} in` });
  }
  const parts = t.split(/[,.;]|\band then\b/i).map((p) => p.trim()).filter(Boolean);
  const flaws = parts.filter((p) => FLAW_WORDS.test(p)).map((p) => p.replace(/^(and|also|there'?s|it has)\s+/i, ""));
  const eraHit = t.match(ERA);
  let era: string | null = null;
  if (eraHit) era = /y2k/i.test(eraHit[0]) ? "Y2K" : eraHit[2] ? `${eraHit[2]}s` : `${eraHit[1]}s`;
  const notes = parts.filter((p) => !FLAW_WORDS.test(p) && !MEASURES.some((m) => m.re.test(p)) && !ERA.test(p)).join(", ");
  return { measurements, flaws, era, notes };
}

/** Text to append to the description ("Measurements (taken flat): …"). */
export function measurementsText(m: VoiceFields["measurements"]): string {
  return m.length ? `Measurements (taken flat): ${m.map((x) => `${x.name} ${x.value}`).join(", ")}` : "";
}

export const MAX_AUDIO_BYTES = 4_000_000; // ~2 min of compressed speech; under Vercel's body limit
