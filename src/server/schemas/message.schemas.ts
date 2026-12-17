import { z } from "zod";

export const clientMessageIdSchema = z
  .string()
  .trim()
  .min(1, "clientMessageId cannot be empty")
  .max(128, "clientMessageId cannot exceed 128 characters");

export const resyncConversationCursorSchema = z.object({
  conversationId: z.string().trim().min(1, "conversationId is required"),
  lastMessageId: z.string().trim().min(1).optional(),
});

export const resyncMessagesPayloadSchema = z.object({
  conversations: z
    .array(resyncConversationCursorSchema)
    .min(1, "At least one conversation is required")
    .max(50, "Cannot resync more than 50 conversations at once"),
  limitPerConversation: z.number().int().min(1).max(100).optional(),
});

export const markDeliveredPayloadSchema = z.object({
  conversationId: z.string().min(1, "conversationId is required"),
  messageIds: z.array(z.string().min(1)).min(1).max(100).optional(),
});

export const markReadPayloadSchema = z.object({
  conversationId: z.string().min(1, "conversationId is required"),
  lastReadMessageId: z.string().trim().min(1).optional(),
});

export const editMessagePayloadSchema = z.object({
  conversationId: z.string().trim().min(1, "conversationId is required"),
  messageId: z.string().trim().min(1, "messageId is required"),
  text: z
    .string()
    .trim()
    .min(1, "Message text cannot be empty")
    .max(5000, "Message text is too long"),
});

export const deleteMessagePayloadSchema = z.object({
  conversationId: z.string().trim().min(1, "conversationId is required"),
  messageId: z.string().trim().min(1, "messageId is required"),
  scope: z.enum(["me", "everyone"]),
});

export const reactMessagePayloadSchema = z.object({
  conversationId: z.string().trim().min(1, "conversationId is required"),
  messageId: z.string().trim().min(1, "messageId is required"),
  emoji: z
    .string()
    .trim()
    .min(1, "Emoji is required")
    .max(16, "Invalid emoji")
    .refine((v) => !/\s/.test(v), "Emoji cannot contain whitespace"),
});

export type ResyncMessagesPayloadInput = z.infer<typeof resyncMessagesPayloadSchema>;
