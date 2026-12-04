// One idle "keeper" chain at a time (Dec 4 hardening). Server only.
//
// While an auto-list waits out its 10-minute Undo, an idle worker invocation
// sleeps ~20 s and hands over to the next (worker.ts keepAliveMs/nextHop).
// Every kick (one per enqueue / publish-ready call -- one per item with
// auto-list) used to start its OWN idle chain, so a 30-item batch could keep
// ~30 chains sleeping in parallel for 15 minutes (~1,300 function runs of
// 20 s). Now an idle hop first takes (or renews) a short lock; anyone else
// just stops. Uses Upstash Redis when its env vars are set, else Postgres
// (migration 055: take_jobs_keeper, service role only). If neither answers it
// fails open (the old behaviour) so a listing is never stalled.
import { Redis } from "@upstash/redis";

export interface KeeperLock {
  /** Take the keeper slot for `token` (or renew it if already ours). */
  acquire(token: string, ttlMs: number): Promise<boolean>;
}

const KEY = "listflow:jobs:keeper";

export function redisKeeper(redis: Pick<Redis, "set" | "get">): KeeperLock {
  return {
    async acquire(token, ttlMs) {
      try {
        const got = await redis.set(KEY, token, { nx: true, px: ttlMs });
        if (got === "OK") return true;
        if ((await redis.get<string>(KEY)) === token) {
          await redis.set(KEY, token, { px: ttlMs });
          return true;
        }
        return false;
      } catch {
        return true; // Redis down: fail open (old behaviour), never stall a listing
      }
    },
  };
}

/** Postgres keeper (migration 055). A missing function (not migrated) fails open. */
export function pgKeeper(db: { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> }): KeeperLock {
  return {
    async acquire(token, ttlMs) {
      try {
        const { data, error } = await db.rpc("take_jobs_keeper", { p_token: token, p_ttl_ms: ttlMs });
        if (error) return true;
        return data === true;
      } catch {
        return true;
      }
    },
  };
}

let cached: KeeperLock | null | undefined;
/** The keeper lock, or null when Upstash isn't configured. */
export function keeperLock(env: Record<string, string | undefined> = process.env): KeeperLock | null {
  if (cached !== undefined && env === process.env) return cached;
  const url = env.UPSTASH_REDIS_REST_URL, token = env.UPSTASH_REDIS_REST_TOKEN;
  const lock = url && token ? redisKeeper(new Redis({ url, token })) : null;
  if (env === process.env) cached = lock;
  return lock;
}

/** Lock TTL: a bit more than one idle hop (~20 s) plus the hand-over. */
export const KEEPER_TTL_MS = 45_000;
