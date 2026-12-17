import type { Socket } from "socket.io";
import { z } from "zod";
import { isMember } from "@/server/services/conversation.service";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "@/types/socket-events";

export const typingPayloadSchema = z.object({
  conversationId: z.string().min(1, "conversationId is required"),
});

export function registerTypingHandlers(
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  const userId = socket.data.user.id;
  const username = socket.data.user.username || socket.data.user.name;

  socket.on("typing:start", async (rawPayload) => {
    try {
      const parseResult = typingPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) return;

      const { conversationId } = parseResult.data;

      const member = await isMember({ convId: conversationId, userId });
      if (!member) return;

      // Relay typing indicator to other users in the conversation room
      socket.to(`conv:${conversationId}`).emit("typing:start", {
        conversationId,
        userId,
        username,
      });
    } catch {
      // Ignored for transient relay event
    }
  });

  socket.on("typing:stop", async (rawPayload) => {
    try {
      const parseResult = typingPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) return;

      const { conversationId } = parseResult.data;

      const member = await isMember({ convId: conversationId, userId });
      if (!member) return;

      // Relay typing stop to other users in the conversation room
      socket.to(`conv:${conversationId}`).emit("typing:stop", {
        conversationId,
        userId,
      });
    } catch {
      // Ignored for transient relay event
    }
  });
}
