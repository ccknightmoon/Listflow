import { describe, it, expect } from "vitest";
import { clearEbayDataFor, deleteEbayUserData, EBAY_DERIVED_TABLES } from "./ebay-account-deletion";

function fakeDb(conn: Array<{ user_id: string; ebay_user_id: string }> = []) {
  const calls: Array<{ table: string; op: string; values?: unknown; filter?: [string, unknown] }> = [];
  const db = {
    from(table: string) {
      const rec: { table: string; op: string; values?: unknown; filter?: [string, unknown] } = { table, op: "" };
      const q = {
        select() { rec.op = "select"; return q; },
        delete() { rec.op = "delete"; return q; },
        update(v: unknown) { rec.op = "update"; rec.values = v; return q; },
        in(_c: string, ids: string[]) { calls.push({ ...rec }); return Promise.resolve({ data: conn.filter((c) => ids.includes(c.ebay_user_id)), error: null }); },
        eq(c: string, v: unknown) { rec.filter = [c, v]; calls.push({ ...rec }); return Promise.resolve({ data: [], error: null }); },
      };
      return q;
    },
  };
  return { db: db as never, calls };
}

describe("Disconnect eBay", () => {
  it("deletes the connection + eBay-derived history for THIS seller only; keeps drafts and entered sale costs", async () => {
    const f = fakeDb();
    const r = await clearEbayDataFor(f.db, "u1");
    const deleted = f.calls.filter((c) => c.op === "delete").map((c) => c.table);
    expect(deleted).toEqual([...EBAY_DERIVED_TABLES, "ebay_connections"]);
    expect(deleted).not.toContain("drafts");
    expect(deleted).not.toContain("sale_costs");
    expect(f.calls.every((c) => c.op === "select" || c.filter?.[0] === "user_id" && c.filter?.[1] === "u1")).toBe(true);
    expect(f.calls.filter((c) => c.op === "update").every((c) => Object.values(c.values as object).every((v) => v === null))).toBe(true);
    expect(r.cleared).toContain("ebay_connections");
  });
  it("eBay's account-deletion notice still clears sale costs too", async () => {
    const f = fakeDb([{ user_id: "u9", ebay_user_id: "seller9" }]);
    await deleteEbayUserData(f.db, { username: "seller9" });
    expect(f.calls.filter((c) => c.op === "delete").map((c) => c.table)).toContain("sale_costs");
  });
});
