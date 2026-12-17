import "server-only";
import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import {
  Message,
  type IMessage,
  type IMessageReaction,
  type IMessageReplySnapshot,
} from "../models/Message";
import { Conversation } from "../models/Conversation";
import { isMember } from "./conversation.service";
import { logger } from "@/lib/logger";
import {
  clientMessageIdSchema,
  deleteMessagePayloadSchema,
  editMessagePayloadSchema,
  reactMessagePayloadSchema,
  resyncConversationCursorSchema,
} from "../schemas/message.schemas";

// -------------------------------------------------------------
// Input Validation Schemas
// -------------------------------------------------------------
export const createMessageSchema = z
  .object({
    conversationId: z.string().min(1, "Conversation ID is required"),
    sender: z.string().min(1, "Sender ID is required"),
    clientMessageId: clientMessageIdSchema.optional(),
    text: z.string().trim().max(5000, "Message text is too long").optional(),
    imageUrl: z.string().url("Invalid image URL").optional(),
    replyToMessageId: z.string().trim().min(1).optional(),
    isPreVerifiedMember: z.boolean().optional(),
  })
  .refine((data) => data.text || data.imageUrl, {
    message: "Message must contain either text or an image",
  });

export const getMessagesSchema = z.object({
  conversationId: z.string().min(1, "Conversation ID is required"),
  userId: z.string().min(1, "User ID is required"),
  cursor: z.string().optional(), // Message _id string cursor
  limit: z.number().int().min(1).max(100).default(30),
});

export const markReadSchema = z.object({
  conversationId: z.string().min(1, "Conversation ID is required"),
  userId: z.string().min(1, "User ID is required"),
  lastReadMessageId: z.string().trim().min(1).optional(),
});

export const markDeliveredSchema = z.object({
  conversationId: z.string().min(1, "Conversation ID is required"),
  userId: z.string().min(1, "User ID is required"),
  messageIds: z.array(z.string().min(1)).min(1).max(100).optional(),
});

export const editMessageSchema = editMessagePayloadSchema.extend({
  userId: z.string().min(1, "User ID is required"),
});

export const deleteMessageSchema = deleteMessagePayloadSchema.extend({
  userId: z.string().min(1, "User ID is required"),
});

export const toggleReactionSchema = reactMessagePayloadSchema.extend({
  userId: z.string().min(1, "User ID is required"),
});

export const resyncMessagesSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
  conversations: z
    .array(resyncConversationCursorSchema)
    .min(1, "At least one conversation is required")
    .max(50, "Cannot resync more than 50 conversations at once"),
  limitPerConversation: z.number().int().min(1).max(100).default(50),
});

export interface PaginatedMessages {
  messages: IMessage[];
  nextCursor?: string;
}

export interface ResyncConversationResult {
  conversationId: string;
  messages: IMessage[];
  hasMore: boolean;
}

export type CreatedMessageResult = IMessage & {
  isFirstMessage?: boolean;
  isDuplicate?: boolean;
};

/**
 * Detects whether the current MongoDB connection is part of a Replica Set
 * or sharded cluster that supports multi-document transactions.
 */
async function isReplicaSet(): Promise<boolean> {
  try {
    const client = mongoose.connection.getClient() as unknown as {
      topology?: { description?: { type?: string } };
    };
    const topologyType = client?.topology?.description?.type;
    if (topologyType === "ReplicaSetWithPrimary" || topologyType === "Sharded") {
      return true;
    }
    const db = mongoose.connection.db;
    if (!db) return false;
    const isMaster = await db.admin().command({ isMaster: 1 });
    return Boolean(isMaster?.setName || isMaster?.hosts);
  } catch {
    return false;
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const mongoErr = err as { code?: number; cause?: { code?: number } };
  return mongoErr.code === 11000 || mongoErr.cause?.code === 11000;
}

async function findExistingByClientMessageId(
  conversationId: mongoose.Types.ObjectId,
  sender: string,
  clientMessageId?: string
): Promise<IMessage | null> {
  if (!clientMessageId) return null;
  return Message.findOne({
    conversationId,
    sender,
    clientMessageId,
  }).exec();
}

/**
 * Creates a new message, updating the parent conversation's lastMessage
 * snapshot and incrementing unreadCounts for other members atomically.
 * Deduplicates retries via (conversationId, sender, clientMessageId).
 */
export async function createMessage(
  input: z.infer<typeof createMessageSchema>
): Promise<CreatedMessageResult> {
  const data = createMessageSchema.parse(input);
  await connectToDatabase();

  const convObjectId = new mongoose.Types.ObjectId(data.conversationId);

  // 1. Verify sender membership (skip if caller already verified)
  if (!data.isPreVerifiedMember) {
    const member = await isMember({
      convId: data.conversationId,
      userId: data.sender,
    });

    if (!member) {
      throw new Error("Sender is not a member of this conversation");
    }
  }

  // 2. Fast-path idempotency check for retries using clientMessageId
  const existing = await findExistingByClientMessageId(
    convObjectId,
    data.sender,
    data.clientMessageId
  );
  if (existing) {
    logger.info(
      { conversationId: data.conversationId, sender: data.sender, deduplicated: true },
      "Returned existing message for duplicate clientMessageId"
    );
    return Object.assign(existing, { isFirstMessage: false, isDuplicate: true });
  }

  // 3. Fetch conversation members to increment unread count for recipients
  const conversation = await Conversation.findById(convObjectId)
    .select("members lastMessage")
    .lean()
    .exec();

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const isFirstMessage = !conversation.lastMessage;

  // 4. Prepare snapshot and unread increment map
  const incUpdate: Record<string, number> = {};
  for (const m of conversation.members) {
    if (m !== data.sender) {
      incUpdate[`unreadCounts.${m}`] = 1;
    }
  }

  const snapshotText =
    data.text || (data.imageUrl ? "Sent an image" : "New message");

  // Resolve reply-to snapshot server-side so client cannot forge quoted sender/text
  let replyToSnapshot: IMessageReplySnapshot | null = null;
  if (data.replyToMessageId) {
    if (!mongoose.Types.ObjectId.isValid(data.replyToMessageId)) {
      throw new Error("Invalid reply target message ID");
    }
    const replyTarget = await Message.findOne({
      _id: new mongoose.Types.ObjectId(data.replyToMessageId),
      conversationId: convObjectId,
    })
      .select("_id sender text imageUrl deletedForEveryoneAt deletedFor")
      .lean()
      .exec();

    if (
      !replyTarget ||
      (replyTarget.deletedFor || []).includes(data.sender)
    ) {
      throw new Error("Reply target message not found");
    }

    replyToSnapshot = {
      messageId: replyTarget._id.toString(),
      sender: replyTarget.sender,
      ...(replyTarget.deletedForEveryoneAt
        ? { text: "This message was deleted" }
        : {
            ...(replyTarget.text
              ? { text: replyTarget.text.slice(0, 200) }
              : {}),
            ...(replyTarget.imageUrl ? { imageUrl: replyTarget.imageUrl } : {}),
          }),
    };
  }

  const messageDocPayload = {
    conversationId: convObjectId,
    sender: data.sender,
    ...(data.clientMessageId ? { clientMessageId: data.clientMessageId } : {}),
    text: data.text || "",
    imageUrl: data.imageUrl || undefined,
    ...(replyToSnapshot ? { replyTo: replyToSnapshot } : {}),
    deliveredTo: [data.sender],
    readBy: [data.sender],
    status: "sent" as const,
  };

  const persistMessageAndUpdateConversation = async (
    session?: mongoose.ClientSession
  ): Promise<IMessage> => {
    const [msg] = await Message.create(
      [messageDocPayload],
      session ? { session } : undefined
    );

    await Conversation.updateOne(
      { _id: convObjectId },
      {
        $set: {
          lastMessage: {
            text: snapshotText,
            imageUrl: data.imageUrl,
            sender: data.sender,
            createdAt: msg.createdAt,
          },
        },
        ...(Object.keys(incUpdate).length > 0 ? { $inc: incUpdate } : {}),
      },
      session ? { session } : undefined
    ).exec();

    return msg;
  };

  // 5. Execute write with replica set transaction if supported, else sequential
  const supportsTx = await isReplicaSet();

  try {
    if (supportsTx) {
      const session = await mongoose.startSession();
      try {
        let createdMessage: IMessage | undefined;
        await session.withTransaction(async () => {
          createdMessage = await persistMessageAndUpdateConversation(session);
        });

        logger.info(
          { conversationId: data.conversationId, sender: data.sender, tx: true },
          "Message created with transaction"
        );
        return Object.assign(createdMessage!, { isFirstMessage, isDuplicate: false });
      } finally {
        await session.endSession();
      }
    }

    const createdMessage = await persistMessageAndUpdateConversation();
    logger.info(
      { conversationId: data.conversationId, sender: data.sender, tx: false },
      "Message created sequentially"
    );
    return Object.assign(createdMessage, { isFirstMessage, isDuplicate: false });
  } catch (err) {
    // Race-safe fallback if a concurrent retry inserted the same clientMessageId
    if (data.clientMessageId && isDuplicateKeyError(err)) {
      const racedExisting = await findExistingByClientMessageId(
        convObjectId,
        data.sender,
        data.clientMessageId
      );
      if (racedExisting) {
        logger.info(
          { conversationId: data.conversationId, sender: data.sender, deduplicated: true },
          "Deduplicated concurrent retry on unique clientMessageId index"
        );
        return Object.assign(racedExisting, { isFirstMessage: false, isDuplicate: true });
      }
    }
    throw err;
  }
}

/**
 * Repairs a conversation's lastMessage snapshot and unread counts
 * from the actual messages collection. Useful for data consistency checks.
 */
export async function repairConversation(conversationId: string): Promise<void> {
  await connectToDatabase();
  const convObjectId = new mongoose.Types.ObjectId(conversationId);
  const conv = await Conversation.findById(convObjectId).lean().exec();
  if (!conv) return;

  const latestMessage = await Message.findOne({ conversationId: convObjectId })
    .sort({ _id: -1 })
    .lean()
    .exec();

  const unreadCounts: Record<string, number> = {};
  for (const member of conv.members) {
    const unread = await Message.countDocuments({
      conversationId: convObjectId,
      sender: { $ne: member },
      readBy: { $ne: member },
    });
    unreadCounts[member] = unread;
  }

  await Conversation.updateOne(
    { _id: convObjectId },
    {
      $set: {
        ...(latestMessage
          ? {
              lastMessage: {
                text:
                  latestMessage.text ||
                  (latestMessage.imageUrl ? "Sent an image" : "New message"),
                imageUrl: latestMessage.imageUrl,
                sender: latestMessage.sender,
                createdAt: latestMessage.createdAt,
              },
            }
          : { lastMessage: null }),
        unreadCounts,
      },
    }
  ).exec();

  logger.info({ conversationId }, "Repaired conversation snapshot & unread counts");
}

/**
 * Retrieves messages for a conversation with cursor pagination (newest to oldest).
 * Matches the compound index { conversationId: 1, _id: -1 } exactly.
 */
export async function getMessages(
  input: z.infer<typeof getMessagesSchema>
): Promise<PaginatedMessages> {
  const { conversationId, userId, cursor, limit } = getMessagesSchema.parse(input);
  await connectToDatabase();

  // Membership check
  const member = await isMember({ convId: conversationId, userId });
  if (!member) {
    throw new Error("Unauthorized to access conversation messages");
  }

  const convObjectId = new mongoose.Types.ObjectId(conversationId);
  const query: Record<string, unknown> = {
    conversationId: convObjectId,
    deletedFor: { $ne: userId },
  };

  if (cursor && mongoose.Types.ObjectId.isValid(cursor)) {
    query._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  }

  // Fetch limit + 1 to detect if next page exists
  // Query uses exact compound index: { conversationId: 1, _id: -1 }
  const messages = await Message.find(query)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean<IMessage[]>()
    .exec();

  let nextCursor: string | undefined = undefined;
  if (messages.length > limit) {
    messages.pop(); // Discard the extra probe item
    const lastItem = messages[messages.length - 1];
    if (lastItem) {
      nextCursor = lastItem._id.toString();
    }
  }

  messages.reverse(); // Return in chronological order (oldest to newest)

  return {
    messages,
    nextCursor,
  };
}

/**
 * Marks messages in a conversation as delivered to a recipient user.
 * Upgrades message status from "sent" -> "delivered" without downgrading "read".
 */
export async function markDelivered(
  input: z.input<typeof markDeliveredSchema>
): Promise<{ modifiedCount: number; deliveredMessageIds: string[] }> {
  const { conversationId, userId, messageIds } = markDeliveredSchema.parse(input);
  await connectToDatabase();

  const member = await isMember({ convId: conversationId, userId });
  if (!member) {
    throw new Error("Unauthorized: user is not a member of this conversation");
  }

  const convObjectId = new mongoose.Types.ObjectId(conversationId);
  const query: Record<string, unknown> = {
    conversationId: convObjectId,
    sender: { $ne: userId },
    deliveredTo: { $ne: userId },
    "deliveredTo.499": { $exists: false },
  };

  if (messageIds && messageIds.length > 0) {
    const validIds = messageIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (validIds.length === 0) {
      return { modifiedCount: 0, deliveredMessageIds: [] };
    }
    query._id = { $in: validIds };
  }

  const pending = await Message.find(query).select("_id").lean().exec();
  if (pending.length === 0) {
    return { modifiedCount: 0, deliveredMessageIds: [] };
  }

  const targetIds = pending.map((m) => m._id);

  const addResult = await Message.updateMany(
    { _id: { $in: targetIds } },
    { $addToSet: { deliveredTo: userId } }
  ).exec();

  // Only upgrade messages still at "sent" so already-read messages stay "read"
  await Message.updateMany(
    { _id: { $in: targetIds }, status: "sent" },
    { $set: { status: "delivered" } }
  ).exec();

  return {
    modifiedCount: addResult.modifiedCount,
    deliveredMessageIds: targetIds.map((id) => id.toString()),
  };
}

/**
 * Marks all pending undelivered messages across all conversations for a user upon connect.
 */
export async function markDeliveredForUser(userId: string): Promise<
  Array<{ conversationId: string; deliveredMessageIds: string[] }>
> {
  if (!userId) return [];
  await connectToDatabase();

  const conversations = await Conversation.find({ members: userId })
    .select("_id")
    .lean()
    .exec();

  const results = await Promise.all(
    conversations.map(async (conv) => {
      const convId = conv._id.toString();
      const res = await markDelivered({ conversationId: convId, userId });
      return res.deliveredMessageIds.length > 0
        ? {
            conversationId: convId,
            deliveredMessageIds: res.deliveredMessageIds,
          }
        : null;
    })
  );

  return results.filter(
    (r): r is { conversationId: string; deliveredMessageIds: string[] } =>
      r !== null
  );
}

export interface MarkReadResult {
  modifiedCount: number;
  lastReadMessageId?: string;
  isGroup: boolean;
  allMembersRead: boolean;
}

/**
 * Marks messages in a conversation as read by the user, updates per-member lastReadMessageIds,
 * and resets their unreadCount. For group conversations, promotes message status to "read"
 * only once all group members appear in readBy, preserving per-user read state.
 */
export async function markRead(
  input: z.input<typeof markReadSchema>
): Promise<MarkReadResult> {
  const { conversationId, userId, lastReadMessageId } = markReadSchema.parse(input);
  await connectToDatabase();

  if (!mongoose.Types.ObjectId.isValid(conversationId)) {
    throw new Error("Unauthorized: user is not a member of this conversation");
  }

  const convObjectId = new mongoose.Types.ObjectId(conversationId);
  const conv = await Conversation.findOne({
    _id: convObjectId,
    members: userId,
  })
    .select("members isGroup")
    .lean()
    .exec();

  if (!conv) {
    throw new Error("Unauthorized: user is not a member of this conversation");
  }

  const hasValidWatermark =
    !!lastReadMessageId && mongoose.Types.ObjectId.isValid(lastReadMessageId);

  let effectiveLastReadId = hasValidWatermark ? lastReadMessageId : undefined;
  if (!effectiveLastReadId) {
    const latestMsg = await Message.findOne({ conversationId: convObjectId })
      .sort({ _id: -1 })
      .select("_id")
      .lean()
      .exec();
    if (latestMsg) {
      effectiveLastReadId = latestMsg._id.toString();
    }
  }

  // 1. Reset unreadCount and record per-member lastReadMessageId on the conversation
  await Conversation.updateOne(
    { _id: convObjectId },
    {
      $set: {
        [`unreadCounts.${userId}`]: 0,
        ...(effectiveLastReadId
          ? { [`lastReadMessageIds.${userId}`]: effectiveLastReadId }
          : {}),
      },
    }
  ).exec();

  // 2. Add userId to readBy & deliveredTo (bounded at 500 entries)
  const msgFilter: Record<string, unknown> = {
    conversationId: convObjectId,
    readBy: { $ne: userId },
    "readBy.499": { $exists: false },
  };
  if (hasValidWatermark) {
    msgFilter._id = { $lte: new mongoose.Types.ObjectId(lastReadMessageId!) };
  }

  const result = await Message.updateMany(msgFilter, {
    $addToSet: { readBy: userId, deliveredTo: userId },
  }).exec();

  const statusScopeFilter: Record<string, unknown> = {
    conversationId: convObjectId,
    ...(hasValidWatermark
      ? { _id: { $lte: new mongoose.Types.ObjectId(lastReadMessageId!) } }
      : {}),
  };

  let allMembersRead = false;

  if (!conv.isGroup) {
    // 1-on-1 direct chat: recipient reading marks messages as "read"
    await Message.updateMany(
      {
        ...statusScopeFilter,
        readBy: userId,
        status: { $ne: "read" },
      },
      { $set: { status: "read" } }
    ).exec();
    allMembersRead = true;
  } else {
    // Group chat: at least promote "sent" -> "delivered" for reader,
    // and only promote to "read" when every group member is in readBy.
    await Message.updateMany(
      {
        ...statusScopeFilter,
        readBy: userId,
        status: "sent",
      },
      { $set: { status: "delivered" } }
    ).exec();

    if (conv.members.length <= 500) {
      await Message.updateMany(
        {
          ...statusScopeFilter,
          readBy: { $all: conv.members },
          status: { $ne: "read" },
        },
        { $set: { status: "read" } }
      ).exec();
    }

    if (effectiveLastReadId) {
      const targetMsg = await Message.findById(effectiveLastReadId)
        .select("readBy")
        .lean()
        .exec();
      if (targetMsg) {
        const readSet = new Set(targetMsg.readBy || []);
        allMembersRead = conv.members.every((m) => readSet.has(m));
      }
    }
  }

  return {
    modifiedCount: result.modifiedCount,
    lastReadMessageId: effectiveLastReadId,
    isGroup: !!conv.isGroup,
    allMembersRead,
  };
}

/**
 * Fetches missed messages per conversation after a given lastMessageId cursor
 * for socket reconnect resync. Non-member or invalid conversation IDs are safely skipped.
 */
export async function resyncMessages(
  input: z.input<typeof resyncMessagesSchema>
): Promise<ResyncConversationResult[]> {
  const { userId, conversations, limitPerConversation } =
    resyncMessagesSchema.parse(input);
  await connectToDatabase();

  // Deduplicate valid conversation IDs and verify membership in ONE query (eliminates N+1)
  const uniqueEntries = new Map<string, string | undefined>();
  for (const entry of conversations) {
    if (
      mongoose.Types.ObjectId.isValid(entry.conversationId) &&
      !uniqueEntries.has(entry.conversationId)
    ) {
      uniqueEntries.set(entry.conversationId, entry.lastMessageId);
    }
  }

  if (uniqueEntries.size === 0) {
    return [];
  }

  const candidateObjectIds = Array.from(uniqueEntries.keys()).map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const authorizedConvs = await Conversation.find({
    _id: { $in: candidateObjectIds },
    members: userId,
  })
    .select("_id")
    .lean()
    .exec();

  const authorizedIds = authorizedConvs.map((c) => c._id.toString());

  const results = await Promise.all(
    authorizedIds.map(async (conversationId): Promise<ResyncConversationResult> => {
      const lastMessageId = uniqueEntries.get(conversationId);
      const convObjectId = new mongoose.Types.ObjectId(conversationId);
      const hasValidLastId =
        !!lastMessageId && mongoose.Types.ObjectId.isValid(lastMessageId);

      if (hasValidLastId) {
        const missed = await Message.find({
          conversationId: convObjectId,
          deletedFor: { $ne: userId },
          _id: { $gt: new mongoose.Types.ObjectId(lastMessageId) },
        })
          .sort({ _id: 1 })
          .limit(limitPerConversation + 1)
          .lean<IMessage[]>()
          .exec();

        const hasMore = missed.length > limitPerConversation;
        if (hasMore) {
          missed.pop();
        }

        return {
          conversationId,
          messages: missed,
          hasMore,
        };
      }

      const latest = await Message.find({
        conversationId: convObjectId,
        deletedFor: { $ne: userId },
      })
        .sort({ _id: -1 })
        .limit(limitPerConversation + 1)
        .lean<IMessage[]>()
        .exec();

      const hasMore = latest.length > limitPerConversation;
      if (hasMore) {
        latest.pop();
      }
      latest.reverse();

      return {
        conversationId,
        messages: latest,
        hasMore,
      };
    })
  );

  return results;
}

async function assertAuthorizedMessage(
  conversationId: string,
  messageId: string,
  userId: string
): Promise<{
  convObjectId: mongoose.Types.ObjectId;
  msgObjectId: mongoose.Types.ObjectId;
  message: IMessage;
}> {
  if (
    !mongoose.Types.ObjectId.isValid(conversationId) ||
    !mongoose.Types.ObjectId.isValid(messageId)
  ) {
    throw new Error("Invalid conversation or message ID");
  }

  const member = await isMember({ convId: conversationId, userId });
  if (!member) {
    throw new Error("Unauthorized: user is not a member of this conversation");
  }

  const convObjectId = new mongoose.Types.ObjectId(conversationId);
  const msgObjectId = new mongoose.Types.ObjectId(messageId);

  const message = await Message.findOne({
    _id: msgObjectId,
    conversationId: convObjectId,
  }).exec();

  if (!message) {
    throw new Error("Message not found");
  }

  return { convObjectId, msgObjectId, message };
}

async function isLatestConversationMessage(
  convObjectId: mongoose.Types.ObjectId,
  msgObjectId: mongoose.Types.ObjectId
): Promise<boolean> {
  const latest = await Message.findOne({ conversationId: convObjectId })
    .sort({ _id: -1 })
    .select("_id")
    .lean()
    .exec();
  return !!latest && latest._id.toString() === msgObjectId.toString();
}

/**
 * Edits an existing message's text. Only the original sender may edit,
 * and deleted messages cannot be edited.
 */
export async function editMessage(
  input: z.input<typeof editMessageSchema>
): Promise<{ message: IMessage; isLatestMessage: boolean }> {
  const data = editMessageSchema.parse(input);
  await connectToDatabase();

  const { convObjectId, msgObjectId, message } = await assertAuthorizedMessage(
    data.conversationId,
    data.messageId,
    data.userId
  );

  if (message.sender !== data.userId) {
    throw new Error("Forbidden: only the sender can edit this message");
  }

  if (
    message.deletedForEveryoneAt ||
    (message.deletedFor || []).includes(data.userId)
  ) {
    throw new Error("Cannot edit a deleted message");
  }

  const editedAt = new Date();
  const updated = await Message.findOneAndUpdate(
    { _id: msgObjectId, conversationId: convObjectId },
    { $set: { text: data.text, editedAt } },
    { returnDocument: "after" }
  ).exec();

  if (!updated) {
    throw new Error("Message not found");
  }

  const isLatestMessage = await isLatestConversationMessage(
    convObjectId,
    msgObjectId
  );
  if (isLatestMessage) {
    await Conversation.updateOne(
      { _id: convObjectId },
      { $set: { "lastMessage.text": data.text } }
    ).exec();
  }

  logger.info(
    { conversationId: data.conversationId, messageId: data.messageId, userId: data.userId },
    "Message edited"
  );

  return { message: updated, isLatestMessage };
}

export interface DeleteMessageResult {
  scope: "me" | "everyone";
  conversationId: string;
  messageId: string;
  deletedForEveryoneAt: Date | null;
  isLatestMessage: boolean;
}

/**
 * Deletes a message either for the requesting user only ("me") or for all members ("everyone").
 * Only the original sender can delete for everyone.
 */
export async function deleteMessage(
  input: z.input<typeof deleteMessageSchema>
): Promise<DeleteMessageResult> {
  const data = deleteMessageSchema.parse(input);
  await connectToDatabase();

  const { convObjectId, msgObjectId, message } = await assertAuthorizedMessage(
    data.conversationId,
    data.messageId,
    data.userId
  );

  if (data.scope === "me") {
    await Message.updateOne(
      { _id: msgObjectId, conversationId: convObjectId },
      { $addToSet: { deletedFor: data.userId } }
    ).exec();

    logger.info(
      { conversationId: data.conversationId, messageId: data.messageId, userId: data.userId, scope: "me" },
      "Message hidden for user"
    );

    return {
      scope: "me",
      conversationId: data.conversationId,
      messageId: data.messageId,
      deletedForEveryoneAt: null,
      isLatestMessage: false,
    };
  }

  if (message.sender !== data.userId) {
    throw new Error("Forbidden: only the sender can delete a message for everyone");
  }

  const deletedForEveryoneAt = new Date();
  await Message.updateOne(
    { _id: msgObjectId, conversationId: convObjectId },
    {
      $set: {
        deletedForEveryoneAt,
        text: "",
        reactions: [],
      },
      $unset: { imageUrl: 1 },
    }
  ).exec();

  const isLatestMessage = await isLatestConversationMessage(
    convObjectId,
    msgObjectId
  );
  if (isLatestMessage) {
    await Conversation.updateOne(
      { _id: convObjectId },
      {
        $set: { "lastMessage.text": "This message was deleted" },
        $unset: { "lastMessage.imageUrl": 1 },
      }
    ).exec();
  }

  logger.info(
    { conversationId: data.conversationId, messageId: data.messageId, userId: data.userId, scope: "everyone" },
    "Message deleted for everyone"
  );

  return {
    scope: "everyone",
    conversationId: data.conversationId,
    messageId: data.messageId,
    deletedForEveryoneAt,
    isLatestMessage,
  };
}

/**
 * Toggles an emoji reaction for the authenticated user on a message.
 */
export async function toggleReaction(
  input: z.input<typeof toggleReactionSchema>
): Promise<{
  conversationId: string;
  messageId: string;
  reactions: IMessageReaction[];
}> {
  const data = toggleReactionSchema.parse(input);
  await connectToDatabase();

  const { convObjectId, msgObjectId, message } = await assertAuthorizedMessage(
    data.conversationId,
    data.messageId,
    data.userId
  );

  if (
    message.deletedForEveryoneAt ||
    (message.deletedFor || []).includes(data.userId)
  ) {
    throw new Error("Cannot react to a deleted message");
  }

  const reactions: IMessageReaction[] = (message.reactions || []).map((r) => ({
    emoji: r.emoji,
    userIds: [...(r.userIds || [])],
  }));

  const existingIdx = reactions.findIndex((r) => r.emoji === data.emoji);
  if (existingIdx >= 0) {
    const entry = reactions[existingIdx];
    if (entry.userIds.includes(data.userId)) {
      entry.userIds = entry.userIds.filter((id) => id !== data.userId);
      if (entry.userIds.length === 0) {
        reactions.splice(existingIdx, 1);
      }
    } else {
      entry.userIds.push(data.userId);
    }
  } else {
    if (reactions.length >= 20) {
      throw new Error("Maximum distinct emoji reactions reached for this message");
    }
    reactions.push({ emoji: data.emoji, userIds: [data.userId] });
  }

  await Message.updateOne(
    { _id: msgObjectId, conversationId: convObjectId },
    { $set: { reactions } }
  ).exec();

  return {
    conversationId: data.conversationId,
    messageId: data.messageId,
    reactions,
  };
}
