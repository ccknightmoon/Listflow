// OpenAI says "no credits remaining" (429 insufficient_quota). That is not a
// rate limit: waiting and retrying can't fix it, only adding credit can.
// Dec 11, 2026: a batch sat spinning for 9 items because of this.

export const OUT_OF_CREDIT_MESSAGE =
  "The AI account (OpenAI) is out of credit. Add credit in OpenAI billing, then tap Retry. Your photos are saved.";

/** Where credit is added (the app's own OpenAI account). */
export const OPENAI_BILLING_URL = "https://platform.openai.com/settings/organization/billing/overview";

/** The open batch page tries one waiting item this often (free while there's no credit). */
export const CREDIT_PROBE_MS = 60_000;

/** A server job that is waiting for credit (tries again by itself). */
export const OUT_OF_CREDIT_WAITING =
  "Waiting for AI credit: OpenAI is out of credit. Add credit in OpenAI billing and this finishes by itself (checked every 15 minutes).";

export function isOutOfCredit(status: number | undefined, code: unknown, message: string): boolean {
  if (code === "insufficient_quota" || code === "billing_hard_limit_reached") return true;
  if (status !== 429 && status !== 402 && status !== 403) return false;
  return /no credits remaining|insufficient[_ ]quota|exceeded your current quota|billing hard limit|add credits/i.test(message);
}

/** Any error text (server or client) that means "out of credit". */
export function looksOutOfCredit(text: string | null | undefined): boolean {
  return !!text && (text.includes("out of credit") || text.includes("Waiting for AI credit") || /no credits remaining|insufficient_quota|exceeded your current quota/i.test(text));
}
