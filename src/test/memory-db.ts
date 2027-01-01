// In-memory stand-in for the Supabase client with real-ish semantics for the
// import tests: filters (eq/is/in/not-null/or on is.null + lt), order/range
// paging capped at 1,000 rows like PostgREST, insert/upsert/update/select,
// and UNIQUE indexes (code 23505) incl. ON CONFLICT DO NOTHING.
export type Row = Record<string, unknown>;
interface Unique { table: string; cols: string[]; name: string }

export function memoryDb(init: Record<string, Row[]> = {}, opts: { unique?: Unique[]; maxRows?: number; failOn?: (table: string, op: string, row?: Row) => { code?: string; message: string } | null } = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(init)) tables[k] = v.map((r) => ({ ...r }));
  const uniques = opts.unique ?? [];
  const maxRows = opts.maxRows ?? 1000;
  const log: Array<{ table: string; op: string; payload?: unknown }> = [];
  let seq = 0;

  const violates = (table: string, row: Row, except?: Row): Unique | null => {
    for (const u of uniques.filter((x) => x.table === table)) {
      if (u.cols.some((c) => row[c] == null)) continue; // NULLs are distinct
      const hit = (tables[table] ?? []).find((r) => r !== except && u.cols.every((c) => r[c] === row[c]));
      if (hit) return u;
    }
    return null;
  };

  function from(table: string) {
    tables[table] ??= [];
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
    let single: "one" | "maybe" | null = null;
    let returning = false;
    let range: [number, number] | null = null;
    let limit: number | null = null;
    let orderCol: string | null = null;
    let orderDesc = false;
    let selectCols: string | null = null;

    const run = () => {
      const err = opts.failOn?.(table, op, payload[0]);
      if (err) return { data: null, error: err };
      const t = tables[table];
      if (op === "insert" || op === "upsert") {
        const out: Row[] = [];
        for (const raw of payload) {
          const row = { id: raw.id ?? `id-${++seq}`, ...raw };
          const v = violates(table, row);
          if (v) {
            const target = upsertOpts.onConflict?.split(",").map((s) => s.trim()).join(",");
            if (op === "upsert" && target === v.cols.join(",") && upsertOpts.ignoreDuplicates) continue;
            return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${v.name}"` } };
          }
          t.push(row);
          out.push(row);
        }
        log.push({ table, op, payload });
        return { data: !returning ? null : single ? (out[0] ? project(out[0]) : null) : out.map(project), error: null };
      }
      let rows = t.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        for (const r of rows) {
          const next = { ...r, ...patch };
          const v = violates(table, next, r);
          if (v) return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${v.name}"` } };
        }
        rows.forEach((r) => Object.assign(r, patch));
        log.push({ table, op, payload: patch });
        const out = returning ? rows.map(project) : null;
        return { data: single && out ? out[0] ?? null : out, error: null };
      }
      if (op === "delete") {
        tables[table] = t.filter((r) => !rows.includes(r));
        log.push({ table, op });
        return { data: returning ? rows.map(project) : null, error: null };
      }
      if (orderCol) rows = [...rows].sort((a, b) => String(a[orderCol!]).localeCompare(String(b[orderCol!])) * (orderDesc ? -1 : 1));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      if (limit != null) rows = rows.slice(0, limit);
      rows = rows.slice(0, maxRows);
      const data = rows.map(project);
      if (single) return { data: data[0] ?? null, error: null };
      return { data, error: null };
    };
    const project = (r: Row): Row => {
      if (!selectCols) return { ...r };
      const m = selectCols.match(/^(\w+):(\w+)->>(\w+)$/);
      if (m) return { [m[1]]: (r[m[2]] as Row | undefined)?.[m[3]] ?? null };
      // "x:state->y" columns next to plain ones: added to the full row.
      const out: Row = { ...r };
      for (const c of selectCols.split(",")) {
        const j = c.trim().match(/^(\w+):(\w+)->>?(\w+)$/);
        if (j) out[j[1]] = (r[j[2]] as Row | undefined)?.[j[3]] ?? null;
      }
      return out;
    };
    const b: Record<string, unknown> = {
      select: (cols?: string) => { if (op === "select") selectCols = cols ?? null; else returning = true; return b; },
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), b),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), b),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), b),
      lt: (k: string, v: unknown) => (filters.push((r) => r[k] != null && String(r[k]) < String(v)), b),
      gt: (k: string, v: unknown) => (filters.push((r) => r[k] != null && String(r[k]) > String(v)), b),
      gte: (k: string, v: unknown) => (filters.push((r) => r[k] != null && String(r[k]) >= String(v)), b),
      lte: (k: string, v: unknown) => (filters.push((r) => r[k] != null && String(r[k]) <= String(v)), b),
      not: (k: string, _o: string, v: unknown) => (filters.push((r) => (r[k] ?? null) !== v), b),
      or: (expr: string) => {
        const parts = expr.split(/,(?=\w+\.)/);
        filters.push((r) => parts.some((p) => {
          const [col, oper, ...rest] = p.split(".");
          const val = rest.join(".").replace(/^"|"$/g, "");
          if (oper === "is") return (r[col] ?? null) === null;
          if (oper === "lt") return r[col] != null && String(r[col]) < val;
          return false;
        }));
        return b;
      },
      order: (c: string, o?: { ascending?: boolean }) => ((orderCol = c), (orderDesc = o?.ascending === false), b),
      range: (a: number, z: number) => ((range = [a, z]), b),
      limit: (n: number) => ((limit = n), b),
      insert: (rows: Row | Row[]) => ((op = "insert"), (payload = Array.isArray(rows) ? rows : [rows]), b),
      upsert: (rows: Row | Row[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) => ((op = "upsert"), (payload = Array.isArray(rows) ? rows : [rows]), (upsertOpts = o), b),
      update: (p: Row) => ((op = "update"), (patch = p), b),
      delete: () => ((op = "delete"), b),
      maybeSingle: () => ((single = "maybe"), Promise.resolve(run())),
      single: () => ((single = "one"), Promise.resolve(run())),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return { db: { from } as never, tables, log };
}
