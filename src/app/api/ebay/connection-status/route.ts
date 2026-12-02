import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { missingExtraScopes, missingModernScopes, modernPromptActive } from "@/lib/ebay-oauth";

export const runtime = "nodejs";

// A single cheap Supabase row lookup (see requireEbayConnection -- no
// eBay API call at all), so it's safe to check on every batch-upload page
// load. Deliberately does NOT confirm the stored token still works (that
// would mean an actual eBay call) -- it only answers "has this account
// connected eBay at all," which is exactly the case batch-upload wants to
// warn about early: a seller who never connected (or disconnected) eBay
// discovering that after reviewing 30+ items, not before. A connected-but-
// expired token is still only caught at listing time, same as before.
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;

  const connection = await requireEbayConnection(auth);
  // missingPermissions: extra eBay permissions (markdown sales, promoted
  // listings, views, tracking) this connection doesn't have yet. Settings
  // offers "Reconnect eBay to unlock" for them; nothing else changes.
  return NextResponse.json({
    connected: !!connection,
    // eBay username of the connected account (Identity getUser / GetUser,
    // stored as ebay_connections.ebay_user_id). Shown under "Edit on eBay"
    // links: eBay 404s the edit page if the browser is signed in as someone else.
    ebayUsername: connection?.ebayUserId ?? null,
    missingPermissions: connection ? missingExtraScopes(connection.grantedScopes) : [],
    // eBay's 2027 switch: the new-API permissions, asked for automatically once
    // the migration is on (EBAY_API_MODE*). One tap: /api/ebay/connect?scopes=modern
    // (which also includes every permission above).
    missingModernPermissions: connection && modernPromptActive() ? missingModernScopes(connection.grantedScopes) : [],
  });
}
