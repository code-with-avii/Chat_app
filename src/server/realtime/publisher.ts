import "server-only";
import { Emitter } from "@socket.io/redis-emitter";
import type Redis from "ioredis";
import {
  assertRedisConfiguredInProduction,
  getRedisClient,
} from "@/lib/redis";
import { logger } from "@/lib/logger";
import type { ConversationWithMembers } from "@/server/services/conversation.service";
import type {
  ConversationPayload,
  ServerToClientEvents,
} from "@/types/socket-events";

export type ServerEventName = keyof ServerToClientEvents;
export type ServerEventParams<Ev extends ServerEventName> = Parameters<
  ServerToClientEvents[Ev]
>;

export interface RealtimeEventPublisher {
  publishToUsers<Ev extends ServerEventName>(
    userIds: string[],
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void>;
  publishToConversation<Ev extends ServerEventName>(
    conversationId: string,
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void>;
  joinUsersToRoom(userIds: string[], room: string): Promise<void>;
}

/**
 * Redis-backed publisher using @socket.io/redis-emitter so serverless HTTP routes
 * can broadcast events and join sockets into rooms on the standalone realtime service.
 */
export class RedisRealtimePublisher implements RealtimeEventPublisher {
  private readonly emitter: Emitter<ServerToClientEvents>;

  constructor(private readonly redis: Redis) {
    this.emitter = new Emitter<ServerToClientEvents>(redis);
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === "wait") {
      await this.redis.connect();
    }
  }

  async publishToUsers<Ev extends ServerEventName>(
    userIds: string[],
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void> {
    const rooms = Array.from(new Set(userIds.filter(Boolean))).map(
      (id) => `user:${id}`
    );
    if (rooms.length === 0) return;

    await this.ensureConnected();
    this.emitter.to(rooms).emit(event, ...args);
  }

  async publishToConversation<Ev extends ServerEventName>(
    conversationId: string,
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void> {
    if (!conversationId) return;

    await this.ensureConnected();
    this.emitter.to(`conv:${conversationId}`).emit(event, ...args);
  }

  async joinUsersToRoom(userIds: string[], room: string): Promise<void> {
    const rooms = Array.from(new Set(userIds.filter(Boolean))).map(
      (id) => `user:${id}`
    );
    if (rooms.length === 0 || !room) return;

    await this.ensureConnected();
    this.emitter.in(rooms).socketsJoin(room);
  }
}

export interface CapturedPublishedEvent {
  target: "users" | "conversation";
  rooms: string[];
  event: ServerEventName;
  args: unknown[];
}

export interface CapturedRoomJoin {
  userIds: string[];
  room: string;
}

/**
 * Deterministic in-memory fake publisher for Vitest tests (or local dev without Redis).
 */
export class FakeRealtimePublisher implements RealtimeEventPublisher {
  public readonly events: CapturedPublishedEvent[] = [];
  public readonly roomJoins: CapturedRoomJoin[] = [];

  async publishToUsers<Ev extends ServerEventName>(
    userIds: string[],
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void> {
    const cleanIds = Array.from(new Set(userIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    this.events.push({
      target: "users",
      rooms: cleanIds.map((id) => `user:${id}`),
      event,
      args,
    });
  }

  async publishToConversation<Ev extends ServerEventName>(
    conversationId: string,
    event: Ev,
    ...args: ServerEventParams<Ev>
  ): Promise<void> {
    if (!conversationId) return;
    this.events.push({
      target: "conversation",
      rooms: [`conv:${conversationId}`],
      event,
      args,
    });
  }

  async joinUsersToRoom(userIds: string[], room: string): Promise<void> {
    const cleanIds = Array.from(new Set(userIds.filter(Boolean)));
    if (cleanIds.length === 0 || !room) return;
    this.roomJoins.push({ userIds: cleanIds, room });
  }

  reset(): void {
    this.events.length = 0;
    this.roomJoins.length = 0;
  }
}

const noopPublisher = new FakeRealtimePublisher();
let testPublisherOverride: RealtimeEventPublisher | null = null;
let cachedRedisClient: object | null = null;
let cachedRedisPublisher: RedisRealtimePublisher | null = null;

export function setTestEventPublisher(
  publisher: RealtimeEventPublisher | null
): void {
  testPublisherOverride = publisher;
}

export function getEventPublisher(): RealtimeEventPublisher {
  if (testPublisherOverride) {
    return testPublisherOverride;
  }

  assertRedisConfiguredInProduction("realtime event publisher");

  const redis = getRedisClient();
  if (!redis) {
    if (process.env.NODE_ENV === "development") {
      logger.debug(
        "REDIS_URL unset in development; using no-op realtime event publisher"
      );
    }
    return noopPublisher;
  }

  if (cachedRedisClient !== redis || !cachedRedisPublisher) {
    cachedRedisClient = redis;
    cachedRedisPublisher = new RedisRealtimePublisher(redis);
  }

  return cachedRedisPublisher;
}

export async function publishToUsers<Ev extends ServerEventName>(
  userIds: string[],
  event: Ev,
  ...args: ServerEventParams<Ev>
): Promise<void> {
  await getEventPublisher().publishToUsers(userIds, event, ...args);
}

export async function publishToConversation<Ev extends ServerEventName>(
  conversationId: string,
  event: Ev,
  ...args: ServerEventParams<Ev>
): Promise<void> {
  await getEventPublisher().publishToConversation(conversationId, event, ...args);
}

export async function joinUsersToRoom(
  userIds: string[],
  room: string
): Promise<void> {
  await getEventPublisher().joinUsersToRoom(userIds, room);
}

export function serializeConversationPayload(
  conv: ConversationWithMembers
): ConversationPayload {
  return {
    _id: conv._id.toString(),
    members: conv.members,
    isGroup: conv.isGroup,
    name: conv.name,
    directKey: conv.directKey,
    lastMessage: conv.lastMessage
      ? {
          text: conv.lastMessage.text,
          imageUrl: conv.lastMessage.imageUrl,
          sender: conv.lastMessage.sender,
          createdAt: conv.lastMessage.createdAt.toISOString(),
        }
      : null,
    unreadCounts:
      conv.unreadCounts instanceof Map
        ? Object.fromEntries(conv.unreadCounts)
        : conv.unreadCounts || {},
    memberUsers: conv.memberUsers,
    unreadCount: 0,
    createdAt: conv.createdAt.toISOString(),
    updatedAt: conv.updatedAt.toISOString(),
  };
}
