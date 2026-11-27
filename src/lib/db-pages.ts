// Read every row of a query, 1,000 at a time.
//
// Supabase (PostgREST) caps one response at 1,000 rows no matter what
// .limit() says. With a big imported store (1,248 listings) a plain
// "select all my drafts" silently stops at 1,000 -- harmless for a list,
// dangerous for anything that decides "unused" from it (photo cleanup).
// `make` must build a FRESH query each call (builders are single-use).
export const DB_PAGE = 1000;

type PageResult<T> = { data: T[] | null; error: { message: string; code?: string } | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Builder = any;

export async function selectAllRows<T = Record<string, unknown>>(
  make: () => Builder,
  opts: { pageSize?: number; maxRows?: number; orderBy?: string | null } = {},
): Promise<{ data: T[]; error: { message: string; code?: string } | null }> {
  const size = opts.pageSize ?? DB_PAGE;
  const max = opts.maxRows ?? 100_000;
  const out: T[] = [];
  for (let from = 0; from < max; from += size) {
    let q = make();
    // A stable order so pages never overlap or skip (test fakes may lack these).
    if (opts.orderBy !== null && typeof q?.order === "function") q = q.order(opts.orderBy ?? "id", { ascending: true });
    const ranged = typeof q?.range === "function";
    if (ranged) q = q.range(from, from + size - 1);
    const { data, error } = (await q) as PageResult<T>;
    if (error) return { data: out, error };
    const rows = data ?? [];
    out.push(...rows);
    if (!ranged || rows.length < size) break;
  }
  return { data: out, error: null };
}
