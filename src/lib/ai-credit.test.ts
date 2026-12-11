import { describe, expect, it } from "vitest";
import { isOutOfCredit, looksOutOfCredit, OUT_OF_CREDIT_MESSAGE } from "./ai-credit";

describe("out of AI credit", () => {
  it("spots OpenAI's no-credit answer, not a normal rate limit", () => {
    expect(isOutOfCredit(429, undefined, "You have no credits remaining. Add credits to continue using the API")).toBe(true);
    expect(isOutOfCredit(429, "insufficient_quota", "")).toBe(true);
    expect(isOutOfCredit(429, "rate_limit_exceeded", "Rate limit reached for gpt-4o-mini")).toBe(false);
    expect(isOutOfCredit(500, undefined, "server error")).toBe(false);
  });
  it("recognises old and new job errors", () => {
    expect(looksOutOfCredit("OpenAI error 429: You have no credits remaining.")).toBe(true);
    expect(looksOutOfCredit(OUT_OF_CREDIT_MESSAGE)).toBe(true);
    expect(looksOutOfCredit("OpenAI error 429: Rate limit reached")).toBe(false);
  });
});
