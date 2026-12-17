import type { Server, Socket } from "socket.io";
import { connectToDatabase } from "@/lib/db";
import {
  assertRedisConfiguredInProduction,
  getRedisClient,
} from "@/lib/redis";
import { Conversation } from "@/server/models/Conversation";
import { logger } from "@/lib/logger";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "@/types/socket-events";

/**
 * PresenceStore abstraction allowing in-memory online tracking
 * with seamless swap capability for @socket.io/redis-adapter / Redis.
 */
export interface PresenceStore {
  addConnection(
    userId: string,
    socketId: string
  ): Promise<{ isFirst: boolean; onlineCount: number }>;
  removeConnection(
    userId: string,
    socketId: string
  ): Promise<{ isLast: boolean; onlineCount: number }>;
  getOnlineUserIds(): Promise<string[]>;
  isOnline(userId: string): Promise<boolean>;
}

/**
 * Minimal Redis client contract required by RedisPresenceStore.
 */
export interface RedisPresenceClient {
  eval(
    script: string,
    numkeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
  scard(key: string): Promise<number>;
}

export class MemoryPresenceStore implements PresenceStore {
  // Map of userId -> Set of active socket IDs (supports multi-tab)
  private userSockets = new Map<string, Set<string>>();

  async addConnection(
    userId: string,
    socketId: string
  ): Promise<{ isFirst: boolean; onlineCount: number }> {
    let sockets = this.userSockets.get(userId);
    const isFirst = !sockets || sockets.size === 0;

    if (!sockets) {
      sockets = new Set<string>();
      this.userSockets.set(userId, sockets);
    }

    sockets.add(socketId);
    return { isFirst, onlineCount: sockets.size };
  }

  async removeConnection(
    userId: string,
    socketId: string
  ): Promise<{ isLast: boolean; onlineCount: number }> {
    const sockets = this.userSockets.get(userId);
    if (!sockets) {
      return { isLast: true, onlineCount: 0 };
    }

    sockets.delete(socketId);
    const isLast = sockets.size === 0;

    if (isLast) {
      this.userSockets.delete(userId);
    }

    return { isLast, onlineCount: sockets.size };
  }

  async getOnlineUserIds(): Promise<string[]> {
    return Array.from(this.userSockets.keys());
  }

  async isOnline(userId: string): Promise<boolean> {
    const sockets = this.userSockets.get(userId);
    return !!sockets && sockets.size > 0;
  }
}

const ADD_CONNECTION_LUA = `
local userKey = KEYS[1]
local onlineKey = KEYS[2]
local socketId = ARGV[1]
local userId = ARGV[2]
local ttl = tonumber(ARGV[3])
local prevCount = redis.call('SCARD', userKey)
redis.call('SADD', userKey, socketId)
redis.call('EXPIRE', userKey, ttl)
redis.call('SADD', onlineKey, userId)
local newCount = redis.call('SCARD', userKey)
return { prevCount == 0 and 1 or 0, newCount }
`;

const REMOVE_CONNECTION_LUA = `
local userKey = KEYS[1]
local onlineKey = KEYS[2]
local socketId = ARGV[1]
local userId = ARGV[2]
redis.call('SREM', userKey, socketId)
local newCount = redis.call('SCARD', userKey)
if newCount == 0 then
  redis.call('DEL', userKey)
  redis.call('SREM', onlineKey, userId)
end
return { newCount == 0 and 1 or 0, newCount }
`;

/**
 * Redis-backed multi-instance PresenceStore using atomic Lua scripts.
 */
export class RedisPresenceStore implements PresenceStore {
  private readonly onlineKey: string;
  private readonly userKeyPrefix: string;
  private readonly ttlSeconds: number;

  constructor(
    private readonly redis: RedisPresenceClient,
    options?: { keyPrefix?: string; ttlSeconds?: number }
  ) {
    const prefix = options?.keyPrefix || "relay:presence";
    this.onlineKey = `${prefix}:online`;
    this.userKeyPrefix = `${prefix}:user`;
    this.ttlSeconds = options?.ttlSeconds ?? 86_400;
  }

  private userKey(userId: string): string {
    return `${this.userKeyPrefix}:${userId}`;
  }

  async addConnection(
    userId: string,
    socketId: string
  ): Promise<{ isFirst: boolean; onlineCount: number }> {
    const result = (await this.redis.eval(
      ADD_CONNECTION_LUA,
      2,
      this.userKey(userId),
      this.onlineKey,
      socketId,
      userId,
      this.ttlSeconds
    )) as [number | string, number | string];

    return {
      isFirst: Number(result[0]) === 1,
      onlineCount: Number(result[1]),
    };
  }

  async removeConnection(
    userId: string,
    socketId: string
  ): Promise<{ isLast: boolean; onlineCount: number }> {
    const result = (await this.redis.eval(
      REMOVE_CONNECTION_LUA,
      2,
      this.userKey(userId),
      this.onlineKey,
      socketId,
      userId
    )) as [number | string, number | string];

    return {
      isLast: Number(result[0]) === 1,
      onlineCount: Number(result[1]),
    };
  }

  async getOnlineUserIds(): Promise<string[]> {
    return this.redis.smembers(this.onlineKey);
  }

  async isOnline(userId: string): Promise<boolean> {
    const count = await this.redis.scard(this.userKey(userId));
    return count > 0;
  }
}

const memoryPresenceStore = new MemoryPresenceStore();
let cachedRedisClient: object | null = null;
let cachedRedisPresenceStore: RedisPresenceStore | null = null;

/**
 * Returns a RedisPresenceStore when REDIS_URL is configured, or falls back to MemoryPresenceStore.
 */
export function createPresenceStore(): PresenceStore {
  assertRedisConfiguredInProduction("presence tracking");
  const redis = getRedisClient();
  if (!redis) {
    return memoryPresenceStore;
  }
  if (cachedRedisClient !== redis || !cachedRedisPresenceStore) {
    cachedRedisClient = redis;
    cachedRedisPresenceStore = new RedisPresenceStore(redis);
  }
  return cachedRedisPresenceStore;
}

// Global presence store instance delegating dynamically based on REDIS_URL
export const presenceStore: PresenceStore = {
  addConnection: (userId, socketId) =>
    createPresenceStore().addConnection(userId, socketId),
  removeConnection: (userId, socketId) =>
    createPresenceStore().removeConnection(userId, socketId),
  getOnlineUserIds: () => createPresenceStore().getOnlineUserIds(),
  isOnline: (userId) => createPresenceStore().isOnline(userId),
};

/**
 * Retrieves the user IDs of all users who share at least one conversation with the given user.
 */
async function getContactUserIds(userId: string): Promise<string[]> {
  try {
    await connectToDatabase();
    const convs = await Conversation.find({ members: userId })
      .select("members")
      .lean()
      .exec();

    const contactSet = new Set<string>();
    for (const conv of convs) {
      for (const m of conv.members) {
        if (m !== userId) {
          contactSet.add(m);
        }
      }
    }
    return Array.from(contactSet);
  } catch (err) {
    logger.error(
      { userId, error: (err as Error).message },
      "Failed to fetch contact user IDs for presence"
    );
    return [];
  }
}

export function registerPresenceHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  const userId = socket.data.user.id;

  // On connection: register socket in presence store
  presenceStore
    .addConnection(userId, socket.id)
    .then(async ({ isFirst }) => {
      // Fetch user's direct contacts
      const contactIds = await getContactUserIds(userId);
      const allOnline = await presenceStore.getOnlineUserIds();
      const onlineSet = new Set(allOnline);

      // Send snapshot ONLY for users who share a conversation with this person
      const onlineContacts = contactIds.filter((id) => onlineSet.has(id));
      socket.emit("presence:snapshot", { onlineUserIds: onlineContacts });

      // Only broadcast to contacts if this is the user's first active tab/connection
      if (isFirst) {
        for (const contactId of contactIds) {
          io.to(`user:${contactId}`).emit("presence:update", {
            userId,
            status: "online",
          });
        }
      }
    })
    .catch((err: unknown) => {
      logger.error(
        { userId, error: (err as Error).message },
        "Failed to register socket presence"
      );
    });

  // On disconnect: deregister socket
  socket.on("disconnect", async () => {
    try {
      const { isLast } = await presenceStore.removeConnection(userId, socket.id);

      // Only broadcast offline to contacts if the user has closed all active tabs/connections
      if (isLast) {
        const contactIds = await getContactUserIds(userId);
        const lastSeen = new Date().toISOString();
        for (const contactId of contactIds) {
          io.to(`user:${contactId}`).emit("presence:update", {
            userId,
            status: "offline",
            lastSeen,
          });
        }
      }
    } catch (err: unknown) {
      logger.error(
        { userId, error: (err as Error).message },
        "Failed to deregister socket presence"
      );
    }
  });
}
