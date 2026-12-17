import type { Server, Socket } from "socket.io";
import { z } from "zod";
import {
  createMessage,
  markRead,
} from "@/server/services/message.service";
import { isMember, listConversations } from "@/server/services/conversation.service";
import { logger } from "@/lib/logger";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
  MessagePayload,
  ConversationPayload,
} from "@/types/socket-events";

export const sendMessagePayloadSchema = z
  .object({
    tempId: z.string().optional(),
    clientId: z.string().optional(),
    conversationId: z.string().min(1, "conversationId is required"),
    text: z.string().trim().max(5000).optional(),
    imageUrl: z.string().url("Invalid image URL").optional(),
  })
  .refine((data) => data.text || data.imageUrl, {
    message: "Message must contain text or an image",
  })
  .refine((data) => data.tempId || data.clientId, {
    message: "tempId or clientId is required",
  });

export const markReadPayloadSchema = z.object({
  conversationId: z.string().min(1, "conversationId is required"),
});

/**
 * Validates that an imageUrl belongs strictly to our configured Cloudinary account
 * and resides within the authenticated user's dedicated upload folder.
 */
function isValidCloudinaryImageUrl(urlStr: string, userId: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname !== "res.cloudinary.com") return false;

    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    if (cloudName) {
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments[0] !== cloudName) return false;
    }

    const folderPrefix = `chat_app_uploads/${userId}`;
    if (!parsed.pathname.includes(folderPrefix)) return false;

    return true;
  } catch {
    return false;
  }
}

/**
 * Token bucket rate limiter.
 * Max 5 burst tokens, refills 1 token every 200ms.
 */
class SocketRateLimiter {
  private tokens: number;
  private lastRefill: number;
  private readonly capacity = 5;
  private readonly refillInterval = 200; // ms

  constructor() {
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
  }

  tryConsume(): boolean {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const refillCount = Math.floor(elapsed / this.refillInterval);

    if (refillCount > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + refillCount);
      this.lastRefill = now;
    }

    if (this.tokens > 0) {
      this.tokens--;
      return true;
    }

    return false;
  }
}

// Rate limiters keyed by userId (survives socket reconnections)
const userRateLimiters = new Map<string, SocketRateLimiter>();

function getUserRateLimiter(userId: string): SocketRateLimiter {
  let limiter = userRateLimiters.get(userId);
  if (!limiter) {
    limiter = new SocketRateLimiter();
    userRateLimiters.set(userId, limiter);
  }
  return limiter;
}

export function registerMessageHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  const userId = socket.data.user.id;
  const rateLimiter = getUserRateLimiter(userId);

  // Handler: message:send
  socket.on("message:send", async (rawPayload, ack) => {
    try {
      // 1. Rate limiting check (keyed by userId)
      if (!rateLimiter.tryConsume()) {
        const errorMsg = "Rate limit exceeded. Please wait a moment.";
        logger.warn({ userId, code: "RATE_LIMITED" }, "Message rate limit exceeded");
        if (ack) {
          return ack({ success: false, tempId: rawPayload?.tempId, error: errorMsg });
        }
        return socket.emit("error", { message: errorMsg, code: "RATE_LIMITED" });
      }

      // 2. Validate payload schema
      const parseResult = sendMessagePayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) {
        const errorMsg = "Invalid message payload: " + parseResult.error.issues[0]?.message;
        if (ack) {
          return ack({ success: false, tempId: rawPayload?.tempId, error: errorMsg });
        }
        return socket.emit("error", { message: errorMsg, code: "VALIDATION_FAILED" });
      }

      const clientMsgId = (parseResult.data.clientId || parseResult.data.tempId)!;
      const { conversationId, text, imageUrl } = parseResult.data;

      // 3. Validate image URL origin and user folder if image is attached
      if (imageUrl && !isValidCloudinaryImageUrl(imageUrl, userId)) {
        const errorMsg = "Invalid image URL or unauthorized upload path";
        logger.warn({ userId, conversationId }, "Rejected message with unauthorized image URL");
        if (ack) {
          return ack({ success: false, tempId: clientMsgId, error: errorMsg });
        }
        return socket.emit("error", { message: errorMsg, code: "INVALID_MEDIA" });
      }

      // 4. Verify conversation membership
      const member = await isMember({ convId: conversationId, userId });
      if (!member) {
        const errorMsg = "Unauthorized: sender is not a member of this conversation";
        if (ack) {
          return ack({ success: false, tempId: clientMsgId, error: errorMsg });
        }
        return socket.emit("error", { message: errorMsg, code: "FORBIDDEN" });
      }

      // 5. Delegate to message service with pre-verified membership flag
      const created = await createMessage({
        conversationId,
        sender: userId,
        text,
        imageUrl,
        isPreVerifiedMember: true,
      });

      const messagePayload: MessagePayload = {
        _id: created._id.toString(),
        conversationId: created.conversationId.toString(),
        sender: created.sender,
        text: created.text || undefined,
        imageUrl: created.imageUrl || undefined,
        readBy: created.readBy,
        status: created.status,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };

      // 6. Broadcast to the conversation room
      io.to(`conv:${conversationId}`).emit("message:new", messagePayload);

      // 7. If this is the first message in the conversation, emit conversation:created to recipients
      if ((created as unknown as { isFirstMessage?: boolean }).isFirstMessage) {
        try {
          const userConvs = await listConversations({ userId });
          const matched = userConvs.find((c) => c._id.toString() === conversationId);
          if (matched) {
            const convPayload: ConversationPayload = {
              _id: matched._id.toString(),
              members: matched.members,
              isGroup: matched.isGroup,
              name: matched.name,
              directKey: matched.directKey,
              lastMessage: {
                text: messagePayload.text,
                imageUrl: messagePayload.imageUrl,
                sender: messagePayload.sender,
                createdAt: messagePayload.createdAt,
              },
              unreadCounts:
                matched.unreadCounts instanceof Map
                  ? Object.fromEntries(matched.unreadCounts)
                  : matched.unreadCounts || {},
              memberUsers: matched.memberUsers,
              unreadCount: 1,
              createdAt: matched.createdAt.toISOString(),
              updatedAt: matched.updatedAt.toISOString(),
            };

            for (const memberId of matched.members) {
              if (memberId !== userId) {
                io.to(`user:${memberId}`).emit("conversation:created", convPayload);
                io.to(`user:${memberId}`).emit("conversation:new", convPayload);
              }
            }
          }
        } catch (convErr) {
          logger.error({ error: (convErr as Error).message }, "Error broadcasting conversation:created for first message");
        }
      }

      // 8. Broadcast conversation update snapshot
      io.to(`conv:${conversationId}`).emit("conversation:updated", {
        conversationId,
        lastMessage: {
          text: messagePayload.text,
          imageUrl: messagePayload.imageUrl,
          sender: messagePayload.sender,
          createdAt: messagePayload.createdAt,
        },
      });

      logger.info(
        { userId, conversationId, messageId: messagePayload._id },
        "Message sent and broadcast successfully"
      );

      // 9. Acknowledge back to sender with matched clientId / tempId and persisted real id
      if (ack) {
        ack({
          success: true,
          tempId: clientMsgId,
          clientId: clientMsgId,
          message: messagePayload,
        });
      }
    } catch (err: unknown) {
      const error = err as { message?: string };
      const errorMsg = error.message || "Failed to process message";
      logger.error({ userId, error: errorMsg }, "Error processing message:send");
      if (ack) {
        ack({ success: false, tempId: rawPayload?.tempId, error: errorMsg });
      } else {
        socket.emit("error", { message: errorMsg, code: "INTERNAL_ERROR" });
      }
    }
  });

  // Handler: message:read
  socket.on("message:read", async (rawPayload) => {
    try {
      const parseResult = markReadPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) return;

      const { conversationId } = parseResult.data;

      const member = await isMember({ convId: conversationId, userId });
      if (!member) return;

      await markRead({ conversationId, userId });

      // Broadcast read receipt to room
      socket.to(`conv:${conversationId}`).emit("message:read", {
        conversationId,
        userId,
      });
    } catch (err: unknown) {
      const error = err as { message?: string };
      logger.error({ userId, error: error.message }, "Error in message:read handler");
    }
  });
}
