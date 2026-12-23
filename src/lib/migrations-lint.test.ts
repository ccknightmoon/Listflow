import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Guard for the "additive, idempotent migrations" rule (040 onward):
// every create uses IF NOT EXISTS, every create policy is preceded by a
// drop policy if exists, nothing destructive outside comments, and a
// rollback note is present.
const DIR = path.join(process.cwd(), "supabase-migrations");
const files = fs.readdirSync(DIR).filter((f) => /^\d{3}_/.test(f) && Number(f.slice(0, 3)) >= 40).sort();
// Reviewed exceptions that must drop something (each needs Sel's OK before
// it is applied): 079 relaxes the SKU unique rule so a SKU the seller
// confirmed "use anyway" can be on two items.
const REVIEWED_DROPS = new Set(["079_sku_live_ok.sql"]);
// Reviewed: nothing is changed when the migration runs. 081's one-minute alarm
// stamps its own row, and its weekly tidy trims pg_cron's own run log.
const REVIEWED_WRITES = new Set(["081_worker_wake.sql"]);
const code = (sql: string) => sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("new migrations are additive and re-runnable", () => {
  it("finds them", () => expect(files.length).toBeGreaterThanOrEqual(9));
  for (const f of files) {
    it(f, () => {
      const sql = fs.readFileSync(path.join(DIR, f), "utf8");
      const c = code(sql).toLowerCase();
      expect(sql.toLowerCase()).toContain("rollback");
      if (!REVIEWED_DROPS.has(f)) expect(c).not.toMatch(/\bdrop\s+(table|column|index|function|schema)\b/);
      if (!REVIEWED_WRITES.has(f)) expect(c).not.toMatch(/\btruncate\b|\bdelete\s+from\b|\bupdate\s+public\./);
      for (const m of c.matchAll(/create\s+(table|index)\s+(?!if not exists)/g)) throw new Error(`${f}: create ${m[1]} without IF NOT EXISTS`);
      for (const m of c.matchAll(/add\s+column\s+(?!if not exists)/g)) throw new Error(`${f}: add column without IF NOT EXISTS (${m.index})`);
      for (const m of c.matchAll(/create\s+policy\s+"([^"]+)"\s+on\s+([\w.]+)/g)) {
        expect(c.indexOf(`drop policy if exists "${m[1]}" on ${m[2]}`), `${f}: ${m[1]}`).toBeGreaterThanOrEqual(0);
        expect(c.indexOf(`drop policy if exists "${m[1]}" on ${m[2]}`)).toBeLessThan(m.index!);
      }
      expect(c).not.toMatch(/\bnot applied\b/); // that note belongs in a comment
      // Status stated up front: NOT APPLIED, or APPLIED (to live, after review -- e.g. 049).
      expect(sql).toMatch(/NOT APPLIED|\bAPPLIED to live\b/);
    });
  }
});
