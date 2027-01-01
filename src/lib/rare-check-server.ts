// The separate "could this be rare?" AI look (rules in rare-check.ts).
// Runs next to the category fill and is never waited for more than a moment:
// late, failed or switched off (AI_RARE_CHECK=0) means no warning, nothing else.
import { visionModel } from "@/lib/ai-models";
import { openAIPost } from "@/lib/openai-request";
import { rareFacts, rareHintOf, RARE_PROMPT, type RareHint } from "@/lib/rare-check";

/** Waited past the rest of the read, at most. */
export const RARE_WAIT_MS = 2500;

type Asked = RareHint | null | undefined;
type ImagePart = { type: "image_url"; image_url: { url: string; detail: string } };

/** Starts the look. Never throws. undefined = no answer (failed or off), null = ordinary. */
export async function askRare(apiKey: string, vision: unknown, photo: ImagePart | null): Promise<Asked> {
  if (process.env.AI_RARE_CHECK?.trim() === "0" || !vision || typeof vision !== "object") return undefined;
  try {
    const data = (await openAIPost(apiKey, {
      model: visionModel(),
      max_tokens: 400,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: [{ type: "text", text: RARE_PROMPT + rareFacts(vision as Record<string, unknown>) }, ...(photo ? [photo] : [])] }],
    })) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content;
    return text ? rareHintOf(JSON.parse(text)) : undefined;
  } catch {
    return undefined;
  }
}

/** Adds the hint to the finished read, waiting at most `waitMs` for it. */
export async function withRare<T extends object>(read: T, asked: Promise<Asked>, timings: Record<string, number> = {}, waitMs = RARE_WAIT_MS): Promise<T & { rare?: RareHint }> {
  const t = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), waitMs); });
  const hint = await Promise.race([asked, late]);
  clearTimeout(timer);
  timings.rareWaitMs = Date.now() - t;
  // For App health: the low end it named, 0 = ordinary, -1 = no answer in time.
  timings.rare = hint ? hint.low : hint === null ? 0 : -1;
  return hint ? { ...read, rare: hint } : read;
}
