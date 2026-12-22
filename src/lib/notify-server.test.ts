import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const service = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase-service", () => ({ getServiceClient: () => { if (!service.client) throw new Error("no key"); return service.client; } }));
import { notify } from "./notify-server";
import { resolveNotifications } from "./notifications";

/** A notification_queue that accepts writes, or refuses them like RLS does. */
function fakeDb(refuse: boolean) {
  const rows: Record<string, unknown>[] = [];
  const db = { from: () => ({
    insert: (r: Record<string, unknown>) => {
      if (!refuse) rows.push(r);
      const res = refuse ? { data: null, error: { code: "42501", message: "new row violates row-level security policy" } } : { data: { id: 1 }, error: null };
      return { select: () => ({ maybeSingle: async () => res }) };
    },
  }) };
  return { db: db as unknown as SupabaseClient, rows };
}
const ctx = { prefs: resolveNotifications(null), timeZone: "America/New_York" };
afterEach(() => { service.client = null; });

describe("notify from a seller's own session", () => {
  it("saves a sale for the roundup although the seller can't write the queue", async () => {
    const seller = fakeDb(true), svc = fakeDb(false);
    service.client = svc.db;
    const send = vi.fn(async () => 1);
    const r = await notify(seller.db, "u1", "sale", { title: "Sold", body: "A tee", url: "/ship" }, { ctx, send, now: Date.parse("2026-12-21T15:42:30Z") });
    expect(r.route).toBe("queue");
    expect(svc.rows).toHaveLength(1);
    expect(svc.rows[0]).toMatchObject({ user_id: "u1", type: "sale", sent_at: null, via_roundup: true });
    expect(send).not.toHaveBeenCalled();
  });
  it("falls back to the given client without a service key", async () => {
    const own = fakeDb(false);
    await notify(own.db, "u1", "sale", { title: "Sold", body: "", url: "/ship" }, { ctx, send: async () => 1, now: Date.parse("2026-12-21T15:42:30Z") });
    expect(own.rows).toHaveLength(1);
  });
});
