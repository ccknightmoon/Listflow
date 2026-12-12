import { describe, it, expect } from "vitest";
import { adaptBodyForModel, isReasoningModel, priceFor, costOf, visionModel, DEFAULT_VISION_MODEL, COMPARE_MODELS } from "./ai-models";
import { modelStats, compareModelStats, BENCH_FIELDS, type RunRow, type ItemScore } from "./benchmark";

const score = (itemId: string, matches: number, wrong = 0): ItemScore => ({
  itemId, categoryExact: true, categoryBranch: true, requiredComplete: true, ready: true, titleScore: 90, titleProblems: [], errors: [],
  // first `matches` bench fields right, next `wrong` wrong (10 fields in total)
  fields: Object.fromEntries(BENCH_FIELDS.map((f, i) => [f, i < matches ? "match" : i < matches + wrong ? "wrong" : "n/a"])) as ItemScore["fields"],
});

describe("model selection (default unchanged)", () => {
  it("default stays gpt-4o-mini; env/override picks another; junk falls back", () => {
    expect(DEFAULT_VISION_MODEL).toBe("gpt-4o-mini");
    const old = process.env.OPENAI_VISION_MODEL;
    delete process.env.OPENAI_VISION_MODEL;
    expect(visionModel()).toBe("gpt-4o-mini");
    expect(visionModel("gpt-5-mini")).toBe("gpt-5-mini");
    expect(visionModel("rm -rf /")).toBe("gpt-4o-mini");
    if (old !== undefined) process.env.OPENAI_VISION_MODEL = old;
    expect(COMPARE_MODELS[0]).toBe("gpt-4o-mini");
  });
  it("the current model's request is sent exactly as before", () => {
    const body = { model: "gpt-4o-mini", max_tokens: 2000, temperature: 0.4, messages: [] };
    expect(adaptBodyForModel(body)).toBe(body);
  });
  it("reasoning models get max_completion_tokens + low effort, no temperature", () => {
    expect(isReasoningModel("gpt-5-mini")).toBe(true);
    expect(isReasoningModel("o4-mini")).toBe(true);
    expect(isReasoningModel("gpt-4.1-mini")).toBe(false);
    expect(adaptBodyForModel({ model: "gpt-5-mini", max_tokens: 2000, temperature: 0.4, messages: [] })).toEqual({ model: "gpt-5-mini", max_completion_tokens: 8000, reasoning_effort: "low", messages: [] });
    expect(adaptBodyForModel({ model: "gpt-5.1", max_tokens: 100 })).toMatchObject({ max_completion_tokens: 4000 });
  });
});

describe("cost per item", () => {
  it("prices by model (dated snapshots too); unknown model = no dollar figure", () => {
    expect(priceFor("gpt-4o-mini-2024-07-18")).toEqual({ input: 0.15, output: 0.6 });
    expect(priceFor("mystery-model")).toBeNull();
    // 20k image-heavy input + 600 output on 4o-mini, plus a 2k/300 text pass
    expect(costOf([{ model: "gpt-4o-mini", promptTokens: 20000, completionTokens: 600 }, { model: "gpt-4o-mini", promptTokens: 2000, completionTokens: 300 }])).toBeCloseTo(0.00384, 6);
    expect(costOf([{ model: "mystery", promptTokens: 1, completionTokens: 1 }])).toBeNull();
  });
});

describe("side-by-side comparison", () => {
  const A: RunRow[] = [
    { itemId: "1", model: "gpt-4o-mini", ms: 9000, costUsd: 0.004, score: score("1", 6, 4) },
    { itemId: "2", model: "gpt-4o-mini", ms: 11000, costUsd: 0.006, score: score("2", 7, 3) },
    { itemId: "3", model: "gpt-4o-mini", error: "timeout" },
  ];
  const B: RunRow[] = [
    { itemId: "1", model: "gpt-5-mini", ms: 15000, costUsd: 0.003, score: score("1", 9, 1) },
    { itemId: "2", model: "gpt-5-mini", ms: 17000, costUsd: 0.003, score: score("2", 9, 1) },
    { itemId: "3", model: "gpt-5-mini", ms: 16000, costUsd: 0.003, score: score("3", 10, 0) },
  ];
  it("stats per model", () => {
    const s = modelStats("gpt-4o-mini", A);
    expect(s).toMatchObject({ items: 2, errors: 1, costPerItem: 0.005, costPer1000: 5, avgMs: 10000, p90Ms: 11000 });
    expect(s.report!.overallFieldAccuracy).toBe(65);
  });
  it("compares only items both models finished, with plain-English lines", () => {
    const c = compareModelStats(A, B, "gpt-4o-mini", "gpt-5-mini");
    expect(c.a.items).toBe(2);
    expect(c.b.items).toBe(2);
    expect(c.lines).toEqual([
      "Field accuracy: +25 points with gpt-5-mini.",
      "Exact category: +0 points.",
      "Title quality: 90 → 90.",
      "Cost per item: $0.0050 → $0.0030 (40% less).",
      "Time per item: 10.0s → 16.0s.",
    ]);
  });
});

import { adaptBodyForModel as adaptBody, isReasoningModel as isReasoning, reasoningEffort } from "./ai-models";
describe("gpt-6 models (gpt-4o-mini replacement)", () => {
  it("gets reasoning-model settings", () => {
    expect(isReasoning("gpt-6-luna")).toBe(true);
    expect(isReasoning("gpt-6.1-terra")).toBe(true);
    expect(isReasoning("gpt-4o-mini")).toBe(false);
    const out = adaptBody({ model: "gpt-6-luna", max_tokens: 1000, temperature: 0.2 }) as Record<string, unknown>;
    expect(out.max_tokens).toBeUndefined();
    expect(out.temperature).toBeUndefined();
    expect(out.max_completion_tokens).toBe(4000);
    expect(out.reasoning_effort).toBe("low");
  });
  it("effort comes from AI_REASONING_EFFORT when valid", () => {
    expect(reasoningEffort({ AI_REASONING_EFFORT: "none" })).toBe("none");
    expect(reasoningEffort({ AI_REASONING_EFFORT: "silly" })).toBe("low");
  });
});
