import type { Server, Socket } from "socket.io";
import { z } from "zod";
import {
  createMessage,
  deleteMessage,
  editMessage,
  markDelivered,
  markRead,
  resyncMessages,
  toggleReaction,
} from "@/server/services/message.service";
import { isMember, listConversations } from "@/server/services/conversation.service";
import { logger } from "@/lib/logger";
import { isValidCloudinaryUserUploadUrl } from "@/lib/cloudinary-url";
import { createRateLimiter } from "@/server/sockets/rate-limiter";
import {
  clientMessageIdSchema,
  deleteMessagePayloadSchema,
  editMessagePayloadSchema,
  markDeliveredPayloadSchema,
  markReadPayloadSchema,
  reactMessagePayloadSchema,
  resyncMessagesPayloadSchema,
} from "@/server/schemas/message.schemas";
import type { IMessage } from "@/server/models/Message";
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
    clientMessageId: clientMessageIdSchema.optional(),
    conversationId: z.string().min(1, "conversationId is required"),
    text: z.string().trim().max(5000).optional(),
    imageUrl: z.string().url("Invalid image URL").optional(),
    replyToMessageId: z.string().trim().min(1).optional(),
  })
  .refine((data) => data.text || data.imageUrl, {
    message: "Message must contain text or an image",
  })
  .refine((data) => data.clientMessageId || data.tempId || data.clientId, {
    message: "clientMessageId, tempId, or clientId is required",
  });

export { markReadPayloadSchema, markDeliveredPayloadSchema };

function serializeMessagePayload(msg: IMessage): MessagePayload {
  const isDeletedForAll = !!msg.deletedForEveryoneAt;
  return {
    _id: msg._id.toString(),
    conversationId: msg.conversationId.toString(),
    sender: msg.sender,
    ...(msg.clientMessageId ? { clientMessageId: msg.clientMessageId } : {}),
    text: isDeletedForAll ? undefined : msg.text || undefined,
    imageUrl: isDeletedForAll ? undefined : msg.imageUrl || undefined,
    ...(msg.replyTo
      ? {
          replyTo: {
            messageId: msg.replyTo.messageId,
            sender: msg.replyTo.sender,
            ...(msg.replyTo.text ? { text: msg.replyTo.text } : {}),
            ...(msg.replyTo.imageUrl ? { imageUrl: msg.replyTo.imageUrl } : {}),
          },
        }
      : {}),
    reactions: isDeletedForAll
      ? []
      : (msg.reactions || []).map((r) => ({
          emoji: r.emoji,
          userIds: [...(r.userIds || [])],
        })),
    editedAt: msg.editedAt
      ? msg.editedAt instanceof Date
        ? msg.editedAt.toISOString()
        : String(msg.editedAt)
      : null,
    deletedForEveryoneAt: msg.deletedForEveryoneAt
      ? msg.deletedForEveryoneAt instanceof Date
        ? msg.deletedForEveryoneAt.toISOString()
        : String(msg.deletedForEveryoneAt)
      : null,
    deliveredTo: msg.deliveredTo || [],
    readBy: msg.readBy,
    status: msg.status,
    createdAt:
      msg.createdAt instanceof Date
        ? msg.createdAt.toISOString()
        : String(msg.createdAt),
    updatedAt:
      msg.updatedAt instanceof Date
        ? msg.updatedAt.toISOString()
        : String(msg.updatedAt),
  };
}

function isValidCloudinaryImageUrl(urlStr: string, userId: string): boolean {
  return isValidCloudinaryUserUploadUrl(urlStr, userId);
}

// Rate limiter keyed by userId (Redis-backed when REDIS_URL is set, in-memory fallback otherwise)
const messageRateLimiter = createRateLimiter({
  capacity: 5,
  refillIntervalMs: 200,
  keyPrefix: "relay:ratelimit:msg",
});

export function registerMessageHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  const userId = socket.data.user.id;

  // Handler: message:send
  socket.on("message:send", async (rawPayload, ack) => {
    try {
      // 1. Rate limiting check (keyed by userId)
      if (!(await messageRateLimiter.tryConsume(userId))) {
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

      const clientMsgId = (
        parseResult.data.clientMessageId ||
        parseResult.data.clientId ||
        parseResult.data.tempId
      )!;
      const { conversationId, text, imageUrl, replyToMessageId } = parseResult.data;

      // 3. Validate image URL origin and user folder if image is attached
      if (imageUrl && !isValidCloudinaryImageUrl(imageUrl, userId)) {
        const errorMsg = "Invalid image URL or unauthorized upload path";
        logger.warn({ userId, conversationId }, "Rejected message with unauthorized image URL");
        if (ack) {
          return ack({
            success: false,
            tempId: clientMsgId,
            clientMessageId: clientMsgId,
            error: errorMsg,
          });
        }
        return socket.emit("error", { message: errorMsg, code: "INVALID_MEDIA" });
      }

      // 4. Verify conversation membership
      const member = await isMember({ convId: conversationId, userId });
      if (!member) {
        const errorMsg = "Unauthorized: sender is not a member of this conversation";
        if (ack) {
          return ack({
            success: false,
            tempId: clientMsgId,
            clientMessageId: clientMsgId,
            error: errorMsg,
          });
        }
        return socket.emit("error", { message: errorMsg, code: "FORBIDDEN" });
      }

      // 5. Delegate to message service with pre-verified membership flag & idempotency key
      const created = await createMessage({
        conversationId,
        sender: userId,
        clientMessageId: clientMsgId,
        text,
        imageUrl,
        replyToMessageId,
        isPreVerifiedMember: true,
      });

      const messagePayload = serializeMessagePayload(created);

      if (!created.isDuplicate) {
        // 6. Broadcast to the conversation room
        io.to(`conv:${conversationId}`).emit("message:new", messagePayload);

        // 7. If this is the first message in the conversation, emit conversation:created to recipients
        if (created.isFirstMessage) {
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
      }

      // 9. Acknowledge back to sender with matched clientMessageId / tempId and persisted real id
      if (ack) {
        ack({
          success: true,
          tempId: clientMsgId,
          clientId: clientMsgId,
          clientMessageId: clientMsgId,
          message: messagePayload,
        });
      }
    } catch (err: unknown) {
      const error = err as { message?: string };
      const errorMsg = error.message || "Failed to process message";
      const fallbackClientId =
        rawPayload?.clientMessageId || rawPayload?.clientId || rawPayload?.tempId;
      logger.error({ userId, error: errorMsg }, "Error processing message:send");
      if (ack) {
        ack({
          success: false,
          tempId: fallbackClientId,
          clientMessageId: fallbackClientId,
          error: errorMsg,
        });
      } else {
        socket.emit("error", { message: errorMsg, code: "INTERNAL_ERROR" });
      }
    }
  });

  // Handler: message:delivered
  socket.on("message:delivered", async (rawPayload) => {
    try {
      const parseResult = markDeliveredPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) return;

      const { conversationId, messageIds } = parseResult.data;

      const member = await isMember({ convId: conversationId, userId });
      if (!member) return;

      const result = await markDelivered({ conversationId, userId, messageIds });
      if (result.deliveredMessageIds.length > 0) {
        io.to(`conv:${conversationId}`).emit("message:delivered", {
          conversationId,
          userId,
          messageIds: result.deliveredMessageIds,
        });
      }
    } catch (err: unknown) {
      const error = err as { message?: string };
      logger.error({ userId, error: error.message }, "Error in message:delivered handler");
    }
  });

  // Handler: message:read
  socket.on("message:read", async (rawPayload) => {
    try {
      const parseResult = markReadPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) return;

      const { conversationId, lastReadMessageId } = parseResult.data;

      const member = await isMember({ convId: conversationId, userId });
      if (!member) return;

      const readRes = await markRead({
        conversationId,
        userId,
        lastReadMessageId,
      });

      // Broadcast read receipt (including per-user group read state) to room
      io.to(`conv:${conversationId}`).emit("message:read", {
        conversationId,
        userId,
        lastReadMessageId: readRes.lastReadMessageId,
        isGroup: readRes.isGroup,
        allMembersRead: readRes.allMembersRead,
      });
    } catch (err: unknown) {
      const error = err as { message?: string };
      logger.error({ userId, error: error.message }, "Error in message:read handler");
    }
  });

  // Handler: messages:resync (client sends last seen message ID per active conversation on reconnect)
  socket.on("messages:resync", async (rawPayload, ack) => {
    try {
      const parseResult = resyncMessagesPayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) {
        const errorMsg =
          "Invalid resync payload: " + parseResult.error.issues[0]?.message;
        if (ack) {
          return ack({ success: false, error: errorMsg });
        }
        return socket.emit("error", { message: errorMsg, code: "VALIDATION_FAILED" });
      }

      const rawResults = await resyncMessages({
        userId,
        conversations: parseResult.data.conversations,
        limitPerConversation: parseResult.data.limitPerConversation,
      });

      const results = await Promise.all(
        rawResults.map(async (item) => {
          await socket.join(`conv:${item.conversationId}`);
          return {
            conversationId: item.conversationId,
            messages: item.messages.map(serializeMessagePayload),
            hasMore: item.hasMore,
          };
        })
      );

      if (ack) {
        ack({ success: true, results });
      } else {
        socket.emit("messages:resynced", { results });
      }
    } catch (err: unknown) {
      const error = err as { message?: string };
      const errorMsg = error.message || "Failed to resync messages";
      logger.error({ userId, error: errorMsg }, "Error in messages:resync handler");
      if (ack) {
        ack({ success: false, error: errorMsg });
      } else {
        socket.emit("error", { message: errorMsg, code: "INTERNAL_ERROR" });
      }
    }
  });

  // Handler: message:edit
  socket.on("message:edit", async (rawPayload, ack) => {
    try {
      const parseResult = editMessagePayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) {
        const errorMsg =
          "Invalid edit payload: " + parseResult.error.issues[0]?.message;
        if (ack) return ack({ success: false, error: errorMsg });
        return socket.emit("error", { message: errorMsg, code: "VALIDATION_FAILED" });
      }

      const { conversationId, messageId, text } = parseResult.data;
      const { message, isLatestMessage } = await editMessage({
        conversationId,
        messageId,
        userId,
        text,
      });

      const editedAtIso =
        message.editedAt instanceof Date
          ? message.editedAt.toISOString()
          : new Date().toISOString();
      const updatedAtIso =
        message.updatedAt instanceof Date
          ? message.updatedAt.toISOString()
          : new Date().toISOString();

      io.to(`conv:${conversationId}`).emit("message:edited", {
        conversationId,
        messageId,
        text: message.text || text,
        editedAt: editedAtIso,
        updatedAt: updatedAtIso,
      });

      if (isLatestMessage) {
        io.to(`conv:${conversationId}`).emit("conversation:updated", {
          conversationId,
          lastMessage: {
            text: message.text || text,
            imageUrl: message.imageUrl,
            sender: message.sender,
            createdAt: message.createdAt.toISOString(),
          },
        });
      }

      if (ack) ack({ success: true });
    } catch (err: unknown) {
      const errorMsg = (err as { message?: string }).message || "Failed to edit message";
      logger.error({ userId, error: errorMsg }, "Error in message:edit handler");
      if (ack) {
        ack({ success: false, error: errorMsg });
      } else {
        socket.emit("error", { message: errorMsg, code: "ACTION_FAILED" });
      }
    }
  });

  // Handler: message:delete
  socket.on("message:delete", async (rawPayload, ack) => {
    try {
      const parseResult = deleteMessagePayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) {
        const errorMsg =
          "Invalid delete payload: " + parseResult.error.issues[0]?.message;
        if (ack) return ack({ success: false, error: errorMsg });
        return socket.emit("error", { message: errorMsg, code: "VALIDATION_FAILED" });
      }

      const { conversationId, messageId, scope } = parseResult.data;
      const result = await deleteMessage({
        conversationId,
        messageId,
        userId,
        scope,
      });

      if (result.scope === "me") {
        // Emit only to the requesting user's sockets (multi-tab sync)
        io.to(`user:${userId}`).emit("message:deleted", {
          conversationId,
          messageId,
          scope: "me",
          deletedForEveryoneAt: null,
        });
      } else {
        io.to(`conv:${conversationId}`).emit("message:deleted", {
          conversationId,
          messageId,
          scope: "everyone",
          deletedForEveryoneAt: result.deletedForEveryoneAt
            ? result.deletedForEveryoneAt.toISOString()
            : new Date().toISOString(),
        });

        if (result.isLatestMessage) {
          io.to(`conv:${conversationId}`).emit("conversation:updated", {
            conversationId,
            lastMessage: {
              text: "This message was deleted",
              sender: userId,
              createdAt: new Date().toISOString(),
            },
          });
        }
      }

      if (ack) ack({ success: true });
    } catch (err: unknown) {
      const errorMsg = (err as { message?: string }).message || "Failed to delete message";
      logger.error({ userId, error: errorMsg }, "Error in message:delete handler");
      if (ack) {
        ack({ success: false, error: errorMsg });
      } else {
        socket.emit("error", { message: errorMsg, code: "ACTION_FAILED" });
      }
    }
  });

  // Handler: message:react
  socket.on("message:react", async (rawPayload, ack) => {
    try {
      const parseResult = reactMessagePayloadSchema.safeParse(rawPayload);
      if (!parseResult.success) {
        const errorMsg =
          "Invalid reaction payload: " + parseResult.error.issues[0]?.message;
        if (ack) return ack({ success: false, error: errorMsg });
        return socket.emit("error", { message: errorMsg, code: "VALIDATION_FAILED" });
      }

      const { conversationId, messageId, emoji } = parseResult.data;
      const result = await toggleReaction({
        conversationId,
        messageId,
        userId,
        emoji,
      });

      io.to(`conv:${conversationId}`).emit("message:reacted", {
        conversationId,
        messageId,
        reactions: result.reactions,
      });

      if (ack) ack({ success: true });
    } catch (err: unknown) {
      const errorMsg = (err as { message?: string }).message || "Failed to toggle reaction";
      logger.error({ userId, error: errorMsg }, "Error in message:react handler");
      if (ack) {
        ack({ success: false, error: errorMsg });
      } else {
        socket.emit("error", { message: errorMsg, code: "ACTION_FAILED" });
      }
    }
  });
}
