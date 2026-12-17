import {
  assertRedisConfiguredInProduction,
  getRedisClient,
} from "@/lib/redis";
import { logger } from "@/lib/logger";

export interface RateLimiter {
  tryConsume(key: string): Promise<boolean>;
}

export interface RateLimiterOptions {
  capacity?: number;
  refillIntervalMs?: number;
  keyPrefix?: string;
  now?: () => number;
}

export interface RedisEvalClient {
  eval(
    script: string,
    numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
}

interface TokenBucketState {
  tokens: number;
  lastRefill: number;
}

/**
 * In-memory token bucket rate limiter keyed by user/entity ID.
 * Defaults to max 5 burst tokens, refilling 1 token every 200ms.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, TokenBucketState>();
  private readonly capacity: number;
  private readonly refillIntervalMs: number;
  private readonly now: () => number;

  constructor(options?: RateLimiterOptions) {
    this.capacity = options?.capacity ?? 5;
    this.refillIntervalMs = options?.refillIntervalMs ?? 200;
    this.now = options?.now ?? Date.now;
  }

  async tryConsume(key: string): Promise<boolean> {
    const now = this.now();
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = { tokens: this.capacity, lastRefill: now };
      this.buckets.set(key, bucket);
    } else {
      const elapsed = now - bucket.lastRefill;
      const refillCount = Math.floor(elapsed / this.refillIntervalMs);
      if (refillCount > 0) {
        bucket.tokens = Math.min(this.capacity, bucket.tokens + refillCount);
        bucket.lastRefill = now;
      }
    }

    if (bucket.tokens > 0) {
      bucket.tokens--;
      return true;
    }

    return false;
  }
}

const CONSUME_TOKEN_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refillInterval = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttlSeconds = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'lastRefill')
local tokens = tonumber(data[1])
local lastRefill = tonumber(data[2])

if tokens == nil or lastRefill == nil then
  tokens = capacity
  lastRefill = now
else
  local elapsed = now - lastRefill
  if elapsed > 0 then
    local refillCount = math.floor(elapsed / refillInterval)
    if refillCount > 0 then
      tokens = math.min(capacity, tokens + refillCount)
      lastRefill = lastRefill + refillCount * refillInterval
    end
  end
end

if tokens > 0 then
  tokens = tokens - 1
  redis.call('HSET', key, 'tokens', tokens, 'lastRefill', lastRefill)
  redis.call('EXPIRE', key, ttlSeconds)
  return 1
end

redis.call('HSET', key, 'tokens', tokens, 'lastRefill', lastRefill)
redis.call('EXPIRE', key, ttlSeconds)
return 0
`;

/**
 * Redis-backed distributed token bucket rate limiter using an atomic Lua script.
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly capacity: number;
  private readonly refillIntervalMs: number;
  private readonly keyPrefix: string;
  private readonly now: () => number;
  private readonly ttlSeconds: number;
  private readonly fallback?: RateLimiter;

  constructor(
    private readonly redis: RedisEvalClient,
    options?: RateLimiterOptions & { fallback?: RateLimiter }
  ) {
    this.capacity = options?.capacity ?? 5;
    this.refillIntervalMs = options?.refillIntervalMs ?? 200;
    this.keyPrefix = options?.keyPrefix ?? "relay:ratelimit:msg";
    this.now = options?.now ?? Date.now;
    this.ttlSeconds = Math.ceil((this.capacity * this.refillIntervalMs) / 1000) + 60;
    this.fallback = options?.fallback;
  }

  async tryConsume(key: string): Promise<boolean> {
    try {
      const result = await this.redis.eval(
        CONSUME_TOKEN_LUA,
        1,
        `${this.keyPrefix}:${key}`,
        this.capacity,
        this.refillIntervalMs,
        this.now(),
        this.ttlSeconds
      );
      return Number(result) === 1;
    } catch (err) {
      logger.warn(
        { error: (err as Error).message },
        "Redis rate limiter failed; falling back to in-memory limiter"
      );
      if (this.fallback) {
        return this.fallback.tryConsume(key);
      }
      return true;
    }
  }
}

/**
 * Creates a RateLimiter backed by Redis when REDIS_URL is set, or MemoryRateLimiter otherwise.
 */
export function createRateLimiter(options?: RateLimiterOptions): RateLimiter {
  const memoryFallback = new MemoryRateLimiter(options);
  let cachedClient: object | null = null;
  let cachedRedisLimiter: RedisRateLimiter | null = null;

  return {
    async tryConsume(key: string): Promise<boolean> {
      assertRedisConfiguredInProduction("socket event rate limiter");
      const redis = getRedisClient();
      if (!redis) {
        return memoryFallback.tryConsume(key);
      }
      if (cachedClient !== redis || !cachedRedisLimiter) {
        cachedClient = redis;
        cachedRedisLimiter = new RedisRateLimiter(redis, {
          ...options,
          fallback: memoryFallback,
        });
      }
      return cachedRedisLimiter.tryConsume(key);
    },
  };
}
