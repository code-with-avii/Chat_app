import "server-only";
import Redis from "ioredis";
import { logger } from "@/lib/logger";
import { isNextBuildPhase } from "@/lib/env";

interface RedisCache {
  client: Redis | null;
  pubClient: Redis | null;
  subClient: Redis | null;
  url: string | null;
}

declare global {
  var _redisCache: RedisCache | undefined;
}

const cache: RedisCache = globalThis._redisCache ?? {
  client: null,
  pubClient: null,
  subClient: null,
  url: null,
};

globalThis._redisCache = cache;

/**
 * Returns the trimmed REDIS_URL if configured, or null otherwise.
 */
export function getRedisUrl(): string | null {
  const url = process.env.REDIS_URL?.trim();
  return url ? url : null;
}

/**
 * Returns true when REDIS_URL is set.
 */
export function isRedisConfigured(): boolean {
  return getRedisUrl() !== null;
}

/**
 * Fails fast in NODE_ENV=production runtime (outside Next build phase) if REDIS_URL is missing.
 */
export function assertRedisConfiguredInProduction(feature: string): void {
  if (
    process.env.NODE_ENV === "production" &&
    !isNextBuildPhase() &&
    !isRedisConfigured()
  ) {
    throw new Error(
      `REDIS_URL is required in production for ${feature}. Refusing to fall back to per-instance in-memory state.`
    );
  }
}

function createClientInstance(url: string, role: string): Redis {
  const client = new Redis(url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: true,
  });

  client.on("error", (err) => {
    logger.warn({ role, error: err.message }, "Redis client error");
  });

  return client;
}

/**
 * Returns a cached shared ioredis client when REDIS_URL is set, or null otherwise.
 */
export function getRedisClient(): Redis | null {
  const url = getRedisUrl();
  if (!url) {
    return null;
  }

  if (cache.client && cache.url === url) {
    return cache.client;
  }

  if (cache.client && cache.url !== url) {
    cache.client.disconnect();
    cache.client = null;
  }

  const client = createClientInstance(url, "shared");
  cache.client = client;
  cache.url = url;
  return client;
}

/**
 * Creates (or reuses) dedicated connected pub/sub Redis clients for @socket.io/redis-adapter.
 * Returns null when REDIS_URL is not configured.
 */
export async function createRedisPubSubClients(): Promise<{
  pubClient: Redis;
  subClient: Redis;
} | null> {
  const url = getRedisUrl();
  if (!url) {
    return null;
  }

  if (cache.pubClient && cache.subClient && cache.url === url) {
    return { pubClient: cache.pubClient, subClient: cache.subClient };
  }

  const pubClient = createClientInstance(url, "socket-pub");
  const subClient = pubClient.duplicate();

  subClient.on("error", (err) => {
    logger.warn({ role: "socket-sub", error: err.message }, "Redis client error");
  });

  await Promise.all([pubClient.connect(), subClient.connect()]);

  cache.pubClient = pubClient;
  cache.subClient = subClient;
  cache.url = url;

  return { pubClient, subClient };
}

/**
 * Gracefully closes all cached Redis connections.
 */
export async function closeRedisClients(): Promise<void> {
  const clients = [cache.subClient, cache.pubClient, cache.client].filter(
    (c): c is Redis => c !== null
  );

  cache.subClient = null;
  cache.pubClient = null;
  cache.client = null;
  cache.url = null;

  await Promise.all(
    clients.map(async (client) => {
      try {
        if (client.status !== "end") {
          await client.quit();
        }
      } catch {
        client.disconnect();
      }
    })
  );
}
