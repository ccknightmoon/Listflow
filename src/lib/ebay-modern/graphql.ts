// eBay GraphQL client (Listing / Order / Offer APIs). Per eBay's guide:
// POST https://graphqlapi.ebay.com/graphql, Bearer user token,
// X-EBAY-C-MARKETPLACE-ID (required), Content-Type: application/json
// (required), inputs ONLY through variables (inline literals are refused),
// POST only, and a 200 can still carry errors (errors[].extensions = {code,
// domain, category: APPLICATION | BUSINESS | REQUEST, remedy, parameters}).
// Re-checked against "Using eBay GraphQL APIs" on 2026-12-01. Server only.
import { ebayHttps } from "@/lib/ebay-app-token";
import { getAccessToken } from "@/lib/ebay-oauth";

export const EBAY_GRAPHQL_HOST = "graphqlapi.ebay.com";
export const EBAY_GRAPHQL_PATH = "/graphql";

export type ModernErrorKind = "auth" | "scope" | "schema" | "rate" | "http" | "business";

export class ModernApiError extends Error {
  constructor(public kind: ModernErrorKind, message: string, public status = 0) {
    super(message);
    this.name = "ModernApiError";
  }
  /** The seller has to reconnect eBay (expired token or missing permission). */
  get reconnect(): boolean {
    return this.kind === "auth" || this.kind === "scope";
  }
}

interface GqlError { message?: string; extensions?: { code?: number; category?: string; domain?: string } }

/** Turns an HTTP status + GraphQL errors into one ModernApiError (or null when fine). */
export function classifyGraphqlFailure(status: number, errors: GqlError[] | undefined): ModernApiError | null {
  const msg = errors?.map((e) => e.message).filter(Boolean).join("; ") || `HTTP ${status}`;
  if (status === 401) return new ModernApiError("auth", msg, status);
  if (status === 403) return new ModernApiError("scope", msg, status);
  if (status === 429) return new ModernApiError("rate", msg, status);
  if (status >= 400) return new ModernApiError("http", msg, status);
  if (!errors?.length) return null;
  const text = msg.toLowerCase();
  if (/insufficient.*scope|scope|not authorized|forbidden|access denied/.test(text)) return new ModernApiError("scope", msg, status);
  if (/token|unauthori[sz]ed|authenticat/.test(text)) return new ModernApiError("auth", msg, status);
  if (/too many|rate limit|throttl/.test(text)) return new ModernApiError("rate", msg, status);
  if (errors.some((e) => e.extensions?.category === "BUSINESS")) return new ModernApiError("business", msg, status);
  // eBay's error categories: APPLICATION = their side failed (transient), REQUEST = ours.
  if (errors.some((e) => e.extensions?.category === "APPLICATION")) return new ModernApiError("http", msg, status);
  // Unknown field / validation errors: our query doesn't match eBay's schema.
  return new ModernApiError("schema", msg, status);
}

export async function ebayGraphql<T>(query: string, variables: Record<string, unknown>, opts: { marketplace?: string; token?: string } = {}): Promise<T> {
  const token = opts.token ?? (await getAccessToken());
  const body = JSON.stringify({ query, variables });
  const { status, body: raw } = await ebayHttps(
    {
      hostname: EBAY_GRAPHQL_HOST,
      path: EBAY_GRAPHQL_PATH,
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": opts.marketplace ?? "EBAY_US",
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    },
    body,
    20_000,
  );
  let parsed: { data?: T | null; errors?: GqlError[] } = {};
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    throw new ModernApiError(status >= 400 ? "http" : "schema", `eBay GraphQL returned non-JSON (HTTP ${status})`, status);
  }
  const failure = classifyGraphqlFailure(status, parsed.errors);
  // GraphQL can return partial data with errors; we only accept full answers.
  if (failure || parsed.data == null) throw failure ?? new ModernApiError("schema", "eBay GraphQL returned no data", status);
  return parsed.data;
}
