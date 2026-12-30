import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { clearAnalyzeContext, CONTEXT_TTL_MS, loadAnalyzeContext } from "./analyze-context";
import { fastVisionModel, tagFinderOn } from "./analyze-core";
import { planDetail } from "./photo-plan";

describe("speed plan P1-3: faster AI path", () => {
  it("learned fixes + history load once per seller per minute", async () => {
    clearAnalyzeContext();
    const rules = vi.fn(async () => [{ field: "brand" as const, from: "a", to: "b" }]);
    const history = vi.fn(async () => null);
    const loaders = { rules, history } as never;
    const a = await loadAnalyzeContext({} as never, "u1", 1_000, loaders);
    await loadAnalyzeContext({} as never, "u1", 1_000 + CONTEXT_TTL_MS - 1, loaders);
    await loadAnalyzeContext({} as never, "u2", 1_000, loaders);
    expect(a.rules).toHaveLength(1);
    expect(rules).toHaveBeenCalledTimes(2); // u1 once, u2 once
    await loadAnalyzeContext({} as never, "u1", 1_000 + CONTEXT_TTL_MS + 1, loaders);
    expect(rules).toHaveBeenCalledTimes(3);
  });
  it("a failing loader means no rules / no history, never a failed analysis", async () => {
    clearAnalyzeContext();
    const ctx = await loadAnalyzeContext({} as never, "u3", 0, { rules: async () => { throw new Error("x"); }, history: async () => { throw new Error("y"); } } as never);
    expect(ctx).toEqual({ rules: [], history: null, titleHints: "", teeChart: null });
  });
  it("tag finder on by default (labels can be in any photo); AI_TAG_FINDER=0 skips it", () => {
    expect(tagFinderOn({})).toBe(true);
    expect(tagFinderOn({ AI_TAG_FINDER: "1" })).toBe(true);
    expect(tagFinderOn({ AI_TAG_FINDER: "0" })).toBe(false);
  });
  it("without a tag-finder answer: front + last shots at full detail", () => {
    const plan = planDetail(10, null);
    expect(plan.filter((d) => d === "high")).toHaveLength(6);
    expect([0, 1, 9, 8, 7].every((i) => plan[i] === "high")).toBe(true);
  });
  it("fast first-pass model only when AI_FAST_VISION_MODEL is set", () => {
    expect(fastVisionModel({})).toBeNull();
    expect(fastVisionModel({ AI_FAST_VISION_MODEL: "gpt-4.1-nano" })).toBe("gpt-4.1-nano");
    expect(fastVisionModel({ AI_FAST_VISION_MODEL: "bad model;" })).toBeNull();
  });
  it("analyze-batch loads usage, connection and context in parallel", () => {
    const src = readFileSync("src/app/api/analyze-batch/route.ts", "utf8");
    expect(src).toContain("const [usage, connection, ctx] = await Promise.all([");
    expect(src).not.toContain("await loadLearnedRules(");
  });
});
