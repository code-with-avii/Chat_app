import type { Server as SocketIOServer } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import {
  assertRedisConfiguredInProduction,
  createRedisPubSubClients,
} from "@/lib/redis";
import { authSocketMiddleware } from "./middleware/auth";
import { registerPresenceHandlers } from "./handlers/presence";
import { registerMessageHandlers } from "./handlers/message";
import { registerTypingHandlers } from "./handlers/typing";
import { listConversations, isMember } from "@/server/services/conversation.service";
import { markDeliveredForUser } from "@/server/services/message.service";
import { logger } from "@/lib/logger";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "@/types/socket-events";

/**
 * Attaches @socket.io/redis-adapter when REDIS_URL is configured.
 * Falls back to the default in-memory adapter otherwise.
 */
export async function attachRedisAdapter(
  io: SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >,
  getPubSubClients: typeof createRedisPubSubClients = createRedisPubSubClients
): Promise<boolean> {
  assertRedisConfiguredInProduction("Socket.IO Redis adapter");
  try {
    const clients = await getPubSubClients();
    if (!clients) {
      return false;
    }

    io.adapter(createAdapter(clients.pubClient, clients.subClient));
    logger.info("Socket.IO Redis adapter attached");
    return true;
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      throw err;
    }
    logger.warn(
      { error: (err as Error).message },
      "Failed to attach Socket.IO Redis adapter; falling back to in-memory adapter"
    );
    return false;
  }
}

export function registerSocket(
  io: SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >
): void {
  // 1. Session authentication middleware
  io.use(authSocketMiddleware);

  // 2. Connection lifecycle
  io.on("connection", async (socket) => {
    const userId = socket.data.user.id;

    // 2. Register domain event handlers immediately so listeners are active
    registerPresenceHandlers(io, socket);
    registerMessageHandlers(io, socket);
    registerTypingHandlers(socket);

    // 3. Join dedicated user room and conversation rooms, and mark queued messages delivered
    try {
      await socket.join(`user:${userId}`);
      const userConversations = await listConversations({ userId });
      for (const conv of userConversations) {
        await socket.join(`conv:${conv._id.toString()}`);
      }

      const deliveries = await markDeliveredForUser(userId);
      for (const delivery of deliveries) {
        io.to(`conv:${delivery.conversationId}`).emit("message:delivered", {
          conversationId: delivery.conversationId,
          userId,
          messageIds: delivery.deliveredMessageIds,
        });
      }
    } catch (err) {
      logger.error({ userId, error: (err as Error).message }, "Failed to join conversation rooms for user");
    }

    // Dynamic runtime room joining for newly created conversations
    socket.on("conversation:join", async ({ conversationId }) => {
      try {
        const member = await isMember({ convId: conversationId, userId });
        if (member) {
          await socket.join(`conv:${conversationId}`);
        }
      } catch (err) {
        logger.error({ conversationId, userId, error: (err as Error).message }, "Error joining conversation");
      }
    });

    // 4. Cleanup on disconnect
    socket.on("disconnect", () => {
      socket.removeAllListeners();
    });
  });
}
