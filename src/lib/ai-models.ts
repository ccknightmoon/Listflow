// Which OpenAI models Listflow uses. Default is unchanged (gpt-4o-mini).
// Set OPENAI_VISION_MODEL (e.g. "gpt-4o") in Vercel to try a stronger
// vision model; the benchmark page can compare models before switching.
export const DEFAULT_VISION_MODEL = "gpt-4o-mini";
export const DEFAULT_TEXT_MODEL = "gpt-4o-mini";

const SAFE = /^[a-z0-9][a-z0-9.\-:]{1,60}$/i;

export function visionModel(override?: string | null): string {
  const m = override || process.env.OPENAI_VISION_MODEL || DEFAULT_VISION_MODEL;
  return SAFE.test(m) ? m : DEFAULT_VISION_MODEL;
}

export function textModel(override?: string | null): string {
  const m = override || process.env.OPENAI_TEXT_MODEL || DEFAULT_TEXT_MODEL;
  return SAFE.test(m) ? m : DEFAULT_TEXT_MODEL;
}

/**
 * Stronger vision model used ONLY for hard items (Phase 1): set
 * AI_ESCALATION_MODEL (e.g. "gpt-4o") in Vercel to turn it on. Unset (the
 * default) = off. Ignored if it's the same as the normal model.
 */
export function escalationModel(env: Record<string, string | undefined> = process.env): string | null {
  const m = env.AI_ESCALATION_MODEL?.trim();
  if (!m || !SAFE.test(m)) return null;
  const normal = env.OPENAI_VISION_MODEL && SAFE.test(env.OPENAI_VISION_MODEL) ? env.OPENAI_VISION_MODEL : DEFAULT_VISION_MODEL;
  return m === normal ? null : m;
}

// ---------------------------------------------------------------- newer models --

/** gpt-5 family and o-series are reasoning models: no max_tokens / temperature. */
export function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o[1-9])/i.test(model.trim());
}

/**
 * Same request, adjusted for the model: reasoning models get
 * max_completion_tokens (with room for their hidden reasoning) and a low
 * reasoning effort instead of max_tokens/temperature. Other models (the
 * default gpt-4o-mini) are returned untouched.
 */
export function adaptBodyForModel<T extends Record<string, unknown>>(body: T): T {
  const model = typeof body.model === "string" ? body.model : "";
  if (!isReasoningModel(model)) return body;
  const out: Record<string, unknown> = { ...body };
  if (typeof out.max_tokens === "number") {
    out.max_completion_tokens = Math.max(4000, out.max_tokens * 4);
    delete out.max_tokens;
  }
  delete out.temperature;
  if (out.reasoning_effort === undefined) out.reasoning_effort = "low";
  return out as T;
}

/**
 * USD per 1M tokens (input, output). Checked Dec 1, 2026 against public
 * price lists; confirm on openai.com/api/pricing before deciding. Images
 * are billed as input tokens (already counted in the usage OpenAI returns).
 * A model not listed shows tokens but no dollar figure.
 */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, output: 0.4 },
  "gpt-5": { input: 1.25, output: 10 },
  "gpt-5-mini": { input: 0.25, output: 2 },
  "gpt-5-nano": { input: 0.05, output: 0.4 },
  "gpt-5.1": { input: 1.25, output: 10 },
};

/** Candidates the Benchmark page offers next to the current model. */
export const COMPARE_MODELS = ["gpt-4o-mini", "gpt-4.1-mini", "gpt-5-mini", "gpt-4o", "gpt-5.1"] as const;

export function priceFor(model: string): { input: number; output: number } | null {
  const m = model.trim().toLowerCase();
  if (MODEL_PRICES[m]) return MODEL_PRICES[m];
  // dated snapshots: "gpt-4o-mini-2024-07-18" -> "gpt-4o-mini"
  const base = Object.keys(MODEL_PRICES).sort((a, b) => b.length - a.length).find((k) => m.startsWith(`${k}-20`));
  return base ? MODEL_PRICES[base] : null;
}

/** Dollar cost of a list of calls; null if any model's price is unknown. */
export function costOf(calls: Array<{ model: string; promptTokens: number; completionTokens: number }>): number | null {
  let total = 0;
  for (const c of calls) {
    const p = priceFor(c.model);
    if (!p) return null;
    total += (c.promptTokens * p.input + c.completionTokens * p.output) / 1_000_000;
  }
  return Math.round(total * 1_000_000) / 1_000_000;
}
