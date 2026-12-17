import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  MemoryPresenceStore,
  RedisPresenceStore,
  createPresenceStore,
  type RedisPresenceClient,
} from "@/server/sockets/handlers/presence";
import {
  MemoryRateLimiter,
  RedisRateLimiter,
  createRateLimiter,
  type RedisEvalClient,
} from "@/server/sockets/rate-limiter";
import { closeRedisClients } from "@/lib/redis";
import { attachRedisAdapter } from "@/server/sockets";
import type { Server as SocketIOServer } from "socket.io";

/**
 * Lightweight in-memory simulator for the Redis Lua scripts used by
 * RedisPresenceStore and RedisRateLimiter.
 */
class MockRedisClient implements RedisPresenceClient, RedisEvalClient {
  private sets = new Map<string, Set<string>>();
  private hashes = new Map<string, Map<string, string>>();
  private expirations = new Map<string, number>();

  private getOrCreateSet(key: string): Set<string> {
    let set = this.sets.get(key);
    if (!set) {
      set = new Set<string>();
      this.sets.set(key, set);
    }
    return set;
  }

  async smembers(key: string): Promise<string[]> {
    return Array.from(this.sets.get(key) ?? []);
  }

  async scard(key: string): Promise<number> {
    return this.sets.get(key)?.size ?? 0;
  }

  async eval(
    script: string,
    numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown> {
    const keys = args.slice(0, numkeys).map(String);
    const argv = args.slice(numkeys);

    // Presence: addConnection
    if (script.includes("SADD") && script.includes("EXPIRE")) {
      const [userKey, onlineKey] = keys;
      const socketId = String(argv[0]);
      const userId = String(argv[1]);
      const ttl = Number(argv[2]);

      const userSet = this.getOrCreateSet(userKey);
      const prevCount = userSet.size;
      userSet.add(socketId);
      this.expirations.set(userKey, ttl);

      this.getOrCreateSet(onlineKey).add(userId);
      return [prevCount === 0 ? 1 : 0, userSet.size];
    }

    // Presence: removeConnection
    if (script.includes("SREM")) {
      const [userKey, onlineKey] = keys;
      const socketId = String(argv[0]);
      const userId = String(argv[1]);

      const userSet = this.sets.get(userKey);
      userSet?.delete(socketId);
      const newCount = userSet?.size ?? 0;

      if (newCount === 0) {
        this.sets.delete(userKey);
        this.sets.get(onlineKey)?.delete(userId);
      }

      return [newCount === 0 ? 1 : 0, newCount];
    }

    // Rate limiter: token bucket
    if (script.includes("HMGET")) {
      const [key] = keys;
      const capacity = Number(argv[0]);
      const refillInterval = Number(argv[1]);
      const now = Number(argv[2]);
      const ttlSeconds = Number(argv[3]);

      let hash = this.hashes.get(key);
      let tokens: number;
      let lastRefill: number;

      if (!hash) {
        hash = new Map<string, string>();
        this.hashes.set(key, hash);
        tokens = capacity;
        lastRefill = now;
      } else {
        tokens = Number(hash.get("tokens"));
        lastRefill = Number(hash.get("lastRefill"));
        const elapsed = now - lastRefill;
        if (elapsed > 0) {
          const refillCount = Math.floor(elapsed / refillInterval);
          if (refillCount > 0) {
            tokens = Math.min(capacity, tokens + refillCount);
            lastRefill = lastRefill + refillCount * refillInterval;
          }
        }
      }

      let allowed = 0;
      if (tokens > 0) {
        tokens -= 1;
        allowed = 1;
      }

      hash.set("tokens", String(tokens));
      hash.set("lastRefill", String(lastRefill));
      this.expirations.set(key, ttlSeconds);
      return allowed;
    }

    throw new Error("Unsupported Lua script in MockRedisClient");
  }
}

describe("PresenceStore (Memory & Redis)", () => {
  const originalRedisUrl = process.env.REDIS_URL;

  beforeEach(() => {
    delete process.env.REDIS_URL;
  });

  afterEach(async () => {
    if (originalRedisUrl !== undefined) {
      process.env.REDIS_URL = originalRedisUrl;
    } else {
      delete process.env.REDIS_URL;
    }
    await closeRedisClients();
    vi.restoreAllMocks();
  });

  it("RedisPresenceStore tracks multi-tab connections and online status accurately", async () => {
    const mockRedis = new MockRedisClient();
    const store = new RedisPresenceStore(mockRedis);

    // First tab connects
    const tab1 = await store.addConnection("user-1", "sock-1");
    expect(tab1).toEqual({ isFirst: true, onlineCount: 1 });
    expect(await store.isOnline("user-1")).toBe(true);
    expect(await store.getOnlineUserIds()).toEqual(["user-1"]);

    // Second tab connects
    const tab2 = await store.addConnection("user-1", "sock-2");
    expect(tab2).toEqual({ isFirst: false, onlineCount: 2 });

    // Another user connects
    const other = await store.addConnection("user-2", "sock-3");
    expect(other).toEqual({ isFirst: true, onlineCount: 1 });
    expect(new Set(await store.getOnlineUserIds())).toEqual(
      new Set(["user-1", "user-2"])
    );

    // First tab disconnects -> user-1 still online
    const rem1 = await store.removeConnection("user-1", "sock-1");
    expect(rem1).toEqual({ isLast: false, onlineCount: 1 });
    expect(await store.isOnline("user-1")).toBe(true);

    // Last tab disconnects -> user-1 offline
    const rem2 = await store.removeConnection("user-1", "sock-2");
    expect(rem2).toEqual({ isLast: true, onlineCount: 0 });
    expect(await store.isOnline("user-1")).toBe(false);
    expect(await store.getOnlineUserIds()).toEqual(["user-2"]);
  });

  it("createPresenceStore falls back to MemoryPresenceStore when REDIS_URL is unset", () => {
    delete process.env.REDIS_URL;
    const store = createPresenceStore();
    expect(store).toBeInstanceOf(MemoryPresenceStore);
  });

  it("createPresenceStore returns RedisPresenceStore when REDIS_URL is set", () => {
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    const store = createPresenceStore();
    expect(store).toBeInstanceOf(RedisPresenceStore);
  });
});

describe("RateLimiter (Memory & Redis)", () => {
  const originalRedisUrl = process.env.REDIS_URL;

  beforeEach(() => {
    delete process.env.REDIS_URL;
  });

  afterEach(async () => {
    if (originalRedisUrl !== undefined) {
      process.env.REDIS_URL = originalRedisUrl;
    } else {
      delete process.env.REDIS_URL;
    }
    await closeRedisClients();
    vi.restoreAllMocks();
  });

  it("RedisRateLimiter enforces burst capacity and refills over time", async () => {
    let fakeNow = 1_000_000;
    const mockRedis = new MockRedisClient();
    const limiter = new RedisRateLimiter(mockRedis, {
      capacity: 5,
      refillIntervalMs: 200,
      now: () => fakeNow,
    });

    // Consume 5 burst tokens
    for (let i = 0; i < 5; i++) {
      expect(await limiter.tryConsume("user-a")).toBe(true);
    }
    // 6th immediate call is rejected
    expect(await limiter.tryConsume("user-a")).toBe(false);

    // Different user has independent bucket
    expect(await limiter.tryConsume("user-b")).toBe(true);

    // Advance 200ms -> 1 token refilled
    fakeNow += 200;
    expect(await limiter.tryConsume("user-a")).toBe(true);
    expect(await limiter.tryConsume("user-a")).toBe(false);

    // Advance 2000ms -> capped at capacity (5)
    fakeNow += 2000;
    for (let i = 0; i < 5; i++) {
      expect(await limiter.tryConsume("user-a")).toBe(true);
    }
    expect(await limiter.tryConsume("user-a")).toBe(false);
  });

  it("RedisRateLimiter falls back to MemoryRateLimiter when Redis eval errors", async () => {
    const failingRedis: RedisEvalClient = {
      eval: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    };
    const fallback = new MemoryRateLimiter({ capacity: 2, refillIntervalMs: 200 });
    const limiter = new RedisRateLimiter(failingRedis, { fallback });

    expect(await limiter.tryConsume("user-x")).toBe(true);
    expect(await limiter.tryConsume("user-x")).toBe(true);
    expect(await limiter.tryConsume("user-x")).toBe(false);
  });

  it("createRateLimiter uses in-memory limiter when REDIS_URL is unset", async () => {
    delete process.env.REDIS_URL;
    const limiter = createRateLimiter({ capacity: 2, refillIntervalMs: 200 });
    expect(await limiter.tryConsume("user-mem")).toBe(true);
    expect(await limiter.tryConsume("user-mem")).toBe(true);
    expect(await limiter.tryConsume("user-mem")).toBe(false);
  });
});

describe("attachRedisAdapter", () => {
  const originalRedisUrl = process.env.REDIS_URL;

  afterEach(async () => {
    if (originalRedisUrl !== undefined) {
      process.env.REDIS_URL = originalRedisUrl;
    } else {
      delete process.env.REDIS_URL;
    }
    await closeRedisClients();
  });

  it("returns false and keeps default adapter when REDIS_URL is unset", async () => {
    delete process.env.REDIS_URL;
    const adapterSpy = vi.fn();
    const fakeIo = { adapter: adapterSpy } as unknown as SocketIOServer;

    const attached = await attachRedisAdapter(fakeIo);
    expect(attached).toBe(false);
    expect(adapterSpy).not.toHaveBeenCalled();
  });

  it("attaches @socket.io/redis-adapter when pub/sub clients are returned", async () => {
    const adapterSpy = vi.fn();
    const fakeIo = { adapter: adapterSpy } as unknown as SocketIOServer;
    const fakePub = { on: vi.fn(), duplicate: vi.fn() };
    const fakeSub = { on: vi.fn() };

    const attached = await attachRedisAdapter(
      fakeIo,
      async () =>
        ({
          pubClient: fakePub,
          subClient: fakeSub,
        }) as unknown as Awaited<ReturnType<typeof import("@/lib/redis").createRedisPubSubClients>>
    );

    expect(attached).toBe(true);
    expect(adapterSpy).toHaveBeenCalledTimes(1);
  });
});
