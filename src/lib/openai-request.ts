import { request } from "node:https";
import { AsyncLocalStorage } from "node:async_hooks";
import { adaptBodyForModel } from "@/lib/ai-models";

/** Token usage of every OpenAI call made inside collectOpenAIUsage() (benchmark cost per item). */
export interface UsageEntry { model: string; promptTokens: number; completionTokens: number }
const usageStore = new AsyncLocalStorage<UsageEntry[]>();

export async function collectOpenAIUsage<T>(fn: () => Promise<T>): Promise<{ result: T; usage: UsageEntry[] }> {
  const usage: UsageEntry[] = [];
  const result = await usageStore.run(usage, fn);
  return { result, usage };
}

interface OpenAIError extends Error {
  status?: number;
  isRateLimit?: boolean;
  /** From OpenAI's retry-after(-ms) headers on 429s. */
  retryAfterMs?: number;
}

// Without a timeout, a stalled connection to OpenAI hung indefinitely — and
// since analyze-batch processes items strictly sequentially, one hung call
// could stall an entire batch with no per-item recovery until the platform's
// own function timeout eventually killed the whole request.
const REQUEST_TIMEOUT_MS = 45_000;

export function openAIPost(apiKey: string, bodyIn: object): Promise<object> {
  // Newer reasoning models (gpt-5 family, o-series) take different limits; the default model passes through unchanged.
  const body = adaptBodyForModel(bodyIn as Record<string, unknown>);
  const sink = usageStore.getStore();
  return new Promise((resolve, reject) => {
    const bodyStr = JSON.stringify(body);

    const req = request(
      {
        hostname: "api.openai.com",
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "Content-Length": Buffer.byteLength(bodyStr),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              if (sink && parsed?.usage) sink.push({ model: String(parsed.model ?? (body as { model?: string }).model ?? ""), promptTokens: Number(parsed.usage.prompt_tokens) || 0, completionTokens: Number(parsed.usage.completion_tokens) || 0 });
              resolve(parsed);
            } else {
              const err: OpenAIError = new Error(
                `OpenAI error ${res.statusCode}: ${parsed?.error?.message ?? data.slice(0, 200)}`
              );
              err.status = res.statusCode;
              err.isRateLimit = res.statusCode === 429;
              const ms = Number(res.headers["retry-after-ms"]);
              const sec = Number(res.headers["retry-after"]);
              if (Number.isFinite(ms) && ms > 0) err.retryAfterMs = ms;
              else if (Number.isFinite(sec) && sec > 0) err.retryAfterMs = sec * 1000;
              reject(err);
            }
          } catch {
            reject(new Error(`Could not parse response: ${data.slice(0, 100)}`));
          }
        });
      }
    );

    req.on("error", reject);
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`OpenAI request timed out after ${REQUEST_TIMEOUT_MS / 1000}s`));
    });
    req.write(bodyStr);
    req.end();
  });
}
