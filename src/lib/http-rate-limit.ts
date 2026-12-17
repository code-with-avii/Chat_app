import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  assertRedisConfiguredInProduction,
  getRedisClient,
} from "@/lib/redis";
import { logger } from "@/lib/logger";

export interface HttpRateLimitRule {
  limit: number;
  windowMs: number;
}

export interface HttpRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  limit: number;
}

export interface HttpRateLimiter {
  check(key: string): Promise<HttpRateLimitResult>;
}

interface RedisZSetClient {
  eval(
    script: string,
    numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
}

/**
 * In-memory multi-window sliding rate limiter.
 */
export class MemoryHttpRateLimiter implements HttpRateLimiter {
  private readonly records = new Map<string, number[][]>();
  private readonly maxWindowMs: number;
  private readonly now: () => number;

  constructor(
    private readonly rules: HttpRateLimitRule[],
    options?: { now?: () => number }
  ) {
    this.maxWindowMs = Math.max(...rules.map((r) => r.windowMs));
    this.now = options?.now ?? Date.now;
  }

  async check(key: string): Promise<HttpRateLimitResult> {
    const now = this.now();
    let buckets = this.records.get(key);
    if (!buckets) {
      buckets = this.rules.map(() => []);
      this.records.set(key, buckets);
    }

    // Prune timestamps outside each rule's window first
    for (let i = 0; i < this.rules.length; i++) {
      const cutoff = now - this.rules[i].windowMs;
      buckets[i] = buckets[i].filter((ts) => ts > cutoff);
    }

    // Check if any rule is exceeded
    for (let i = 0; i < this.rules.length; i++) {
      const rule = this.rules[i];
      if (buckets[i].length >= rule.limit) {
        const oldest = buckets[i][0] ?? now;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((rule.windowMs - (now - oldest)) / 1000)
        );
        return {
          allowed: false,
          retryAfterSeconds,
          remaining: 0,
          limit: rule.limit,
        };
      }
    }

    // Record timestamp across all windows
    let minRemaining = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.rules.length; i++) {
      buckets[i].push(now);
      const remaining = Math.max(0, this.rules[i].limit - buckets[i].length);
      if (remaining < minRemaining) {
        minRemaining = remaining;
      }
    }

    // Opportunistic map cleanup if empty
    if (buckets.every((b) => b.length === 0)) {
      this.records.delete(key);
    } else if (this.records.size > 10_000) {
      const staleCutoff = now - this.maxWindowMs;
      for (const [k, b] of this.records.entries()) {
        if (b.every((arr) => arr.every((t) => t <= staleCutoff))) {
          this.records.delete(k);
        }
      }
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Number.isFinite(minRemaining) ? minRemaining : 0,
      limit: this.rules[0]?.limit ?? 0,
    };
  }
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

local cutoff = now - windowMs
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfter = math.ceil((windowMs - (now - oldestScore)) / 1000)
  if retryAfter < 1 then retryAfter = 1 end
  return { 0, retryAfter, 0 }
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs + 1000)
local remaining = limit - (count + 1)
if remaining < 0 then remaining = 0 end
return { 1, 0, remaining }
`;

/**
 * Redis-backed sliding-window HTTP rate limiter with automatic in-memory fallback.
 */
export class RedisHttpRateLimiter implements HttpRateLimiter {
  private readonly now: () => number;
  private seq = 0;

  constructor(
    private readonly redis: RedisZSetClient,
    private readonly keyPrefix: string,
    private readonly rules: HttpRateLimitRule[],
    private readonly fallback?: HttpRateLimiter,
    options?: { now?: () => number }
  ) {
    this.now = options?.now ?? Date.now;
  }

  async check(key: string): Promise<HttpRateLimitResult> {
    try {
      const now = this.now();
      let minRemaining = Number.POSITIVE_INFINITY;

      for (let i = 0; i < this.rules.length; i++) {
        const rule = this.rules[i];
        const redisKey = `${this.keyPrefix}:w${i}:${key}`;
        const member = `${now}-${++this.seq}-${Math.random().toString(36).slice(2, 8)}`;

        const res = (await this.redis.eval(
          SLIDING_WINDOW_LUA,
          1,
          redisKey,
          now,
          rule.windowMs,
          rule.limit,
          member
        )) as [number | string, number | string, number | string];

        const allowed = Number(res[0]) === 1;
        if (!allowed) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Number(res[1])),
            remaining: 0,
            limit: rule.limit,
          };
        }

        const rem = Number(res[2]);
        if (rem < minRemaining) {
          minRemaining = rem;
        }
      }

      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: Number.isFinite(minRemaining) ? minRemaining : 0,
        limit: this.rules[0]?.limit ?? 0,
      };
    } catch (err) {
      logger.warn(
        { keyPrefix: this.keyPrefix, error: (err as Error).message },
        "Redis HTTP rate limiter failed; falling back to in-memory limiter"
      );
      if (this.fallback) {
        return this.fallback.check(key);
      }
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: 0,
        limit: this.rules[0]?.limit ?? 0,
      };
    }
  }
}

/**
 * Creates a Redis-backed HTTP rate limiter when REDIS_URL is set,
 * falling back seamlessly to an in-memory sliding-window limiter otherwise.
 */
export function createHttpRateLimiter(
  keyPrefix: string,
  rules: HttpRateLimitRule[]
): HttpRateLimiter {
  const memoryFallback = new MemoryHttpRateLimiter(rules);
  let cachedClient: object | null = null;
  let cachedRedisLimiter: RedisHttpRateLimiter | null = null;

  return {
    async check(key: string): Promise<HttpRateLimitResult> {
      assertRedisConfiguredInProduction(`HTTP rate limiter (${keyPrefix})`);
      const redis = getRedisClient();
      if (!redis) {
        return memoryFallback.check(key);
      }
      if (cachedClient !== redis || !cachedRedisLimiter) {
        cachedClient = redis;
        cachedRedisLimiter = new RedisHttpRateLimiter(
          redis,
          keyPrefix,
          rules,
          memoryFallback
        );
      }
      return cachedRedisLimiter.check(key);
    },
  };
}

/**
 * Extracts client IP from forwarding headers for unauthenticated endpoints.
 */
export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

/**
 * Builds a standardized 429 Too Many Requests response with Retry-After header.
 */
export function rateLimitExceededResponse(
  result: HttpRateLimitResult,
  message = "Too many requests. Please try again later."
): NextResponse {
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSeconds),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
