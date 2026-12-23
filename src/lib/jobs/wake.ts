// The database's one-minute alarm clock (migration 081). pg_cron looks every
// minute; only when work is due and nobody is on it does it call
// /api/jobs/wake, which starts the worker. So a batch goes on by itself when a
// worker died or a hand-off was dropped, with the app closed. Free: no call at
// all while there's nothing to do.
//
// The caller proves itself with a random token the database made for itself.
// It never leaves the database except in this call, and can only wake the
// worker.

export function looksLikeWakeToken(t: string | null): t is string {
  return !!t && /^[0-9a-f]{64}$/.test(t);
}

export interface WakeDeps {
  /** Asks the database whether this is its own token. */
  verify: (token: string) => Promise<boolean>;
  start: () => Promise<boolean>;
}

export async function handleWake(token: string | null, deps: WakeDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = { status: 401, body: { error: "Not authorized" } };
  if (!looksLikeWakeToken(token)) return denied;
  if (!(await deps.verify(token).catch(() => false))) return denied;
  return { status: 200, body: { started: await deps.start().catch(() => false) } };
}
