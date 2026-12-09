import { Redis } from "@upstash/redis";

const redis = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN ? Redis.fromEnv() : null;
const mem = new Map<string, { n: number; exp: number }>();   // fallback for local dev only

/** true = allowed. Counts attempts per key inside a time window. */
export async function allow(key: string, limit: number, windowSec: number): Promise<boolean> {
  if (redis) {
    try { const n = await redis.incr(`rl:${key}`); if (n === 1) await redis.expire(`rl:${key}`, windowSec); return n <= limit; }
    catch { return true; }   // never lock everyone out because Redis is down
  }
  const now = Date.now(), e = mem.get(key);
  if (!e || e.exp < now) { mem.set(key, { n: 1, exp: now + windowSec * 1000 }); return true; }
  e.n++; return e.n <= limit;
}
