import { afterEach, describe, expect, it, vi } from "vitest";
import type Redis from "ioredis";
import {
  FakeRealtimePublisher,
  RedisRealtimePublisher,
  getEventPublisher,
  joinUsersToRoom,
  publishToConversation,
  publishToUsers,
  setTestEventPublisher,
} from "../publisher";

describe("realtime event publisher", () => {
  afterEach(() => {
    setTestEventPublisher(null);
    vi.unstubAllEnvs();
  });

  it("captures user, conversation, and room-join publications via FakeRealtimePublisher", async () => {
    const fake = new FakeRealtimePublisher();
    setTestEventPublisher(fake);

    await joinUsersToRoom(["u1", "u2", "u1"], "conv:c1");
    await publishToUsers(["u1", "u2"], "conversation:new", {
      _id: "c1",
      members: ["u1", "u2"],
      memberUsers: [],
      isGroup: false,
      lastMessage: null,
      unreadCounts: {},
      unreadCount: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await publishToConversation("c1", "conversation:updated", {
      conversationId: "c1",
      lastMessage: {
        text: "hello",
        sender: "u1",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });

    expect(fake.roomJoins).toEqual([
      { userIds: ["u1", "u2"], room: "conv:c1" },
    ]);
    expect(fake.events).toHaveLength(2);
    expect(fake.events[0]).toMatchObject({
      target: "users",
      rooms: ["user:u1", "user:u2"],
      event: "conversation:new",
    });
    expect(fake.events[1]).toMatchObject({
      target: "conversation",
      rooms: ["conv:c1"],
      event: "conversation:updated",
    });
  });

  it("publishes broadcast and remote-join payloads through @socket.io/redis-emitter", async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const connect = vi.fn().mockResolvedValue(undefined);
    const fakeRedis = {
      status: "ready",
      connect,
      publish,
    } as unknown as Redis;

    const publisher = new RedisRealtimePublisher(fakeRedis);

    await publisher.joinUsersToRoom(["u1", "u2"], "conv:c42");
    await publisher.publishToConversation("c42", "message:deleted", {
      conversationId: "c42",
      messageId: "m1",
      scope: "everyone",
    });
    await publisher.publishToUsers(["u1"], "conversation:updated", {
      conversationId: "c42",
      lastMessage: { text: "hi", sender: "u2", createdAt: "2026-01-01T00:00:00.000Z" },
    });

    expect(connect).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(3);

    // 1. REMOTE_JOIN emitted on socket.io-request#/#
    expect(publish.mock.calls[0]?.[0]).toBe("socket.io-request#/#");
    const joinPayload = JSON.parse(String(publish.mock.calls[0]?.[1]));
    expect(joinPayload).toMatchObject({
      type: 2,
      opts: { rooms: ["user:u1", "user:u2"] },
      rooms: ["conv:c42"],
    });

    // 2. Single-room conversation broadcast
    expect(publish.mock.calls[1]?.[0]).toBe("socket.io#/#conv:c42#");

    // 3. Single-room user broadcast
    expect(publish.mock.calls[2]?.[0]).toBe("socket.io#/#user:u1#");
  });

  it("fails fast in production runtime when REDIS_URL is unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REDIS_URL", "");
    vi.stubEnv("NEXT_PHASE", "");

    expect(() => getEventPublisher()).toThrow(
      /REDIS_URL is required in production/
    );
  });
});
