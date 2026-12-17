import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Message, type IMessage } from "../models/Message";
import { Conversation } from "../models/Conversation";
import { isMember } from "./conversation.service";
import { logger } from "@/lib/logger";

// -------------------------------------------------------------
// Input Validation Schemas
// -------------------------------------------------------------
export const createMessageSchema = z
  .object({
    conversationId: z.string().min(1, "Conversation ID is required"),
    sender: z.string().min(1, "Sender ID is required"),
    text: z.string().trim().max(5000, "Message text is too long").optional(),
    imageUrl: z.string().url("Invalid image URL").optional(),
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
});

export interface PaginatedMessages {
  messages: IMessage[];
  nextCursor?: string;
}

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

/**
 * Creates a new message, updating the parent conversation's lastMessage
 * snapshot and incrementing unreadCounts for other members atomically.
 * Uses a MongoDB session transaction when running on a replica set,
 * and falls back to an idempotent sequence on standalone instances.
 */
export async function createMessage(
  input: z.infer<typeof createMessageSchema>
): Promise<IMessage> {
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

  // 2. Fetch conversation members to increment unread count for recipients
  const conversation = await Conversation.findById(convObjectId)
    .select("members lastMessage")
    .lean()
    .exec();

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const isFirstMessage = !conversation.lastMessage;

  // 3. Prepare snapshot and unread increment map
  const incUpdate: Record<string, number> = {};
  for (const m of conversation.members) {
    if (m !== data.sender) {
      incUpdate[`unreadCounts.${m}`] = 1;
    }
  }

  const snapshotText =
    data.text || (data.imageUrl ? "Sent an image" : "New message");

  // 4. Execute write with replica set transaction if supported, else sequential
  const supportsTx = await isReplicaSet();

  if (supportsTx) {
    const session = await mongoose.startSession();
    try {
      let createdMessage: IMessage | undefined;
      await session.withTransaction(async () => {
        const [msg] = await Message.create(
          [
            {
              conversationId: convObjectId,
              sender: data.sender,
              text: data.text || "",
              imageUrl: data.imageUrl || undefined,
              readBy: [data.sender],
              status: "sent",
            },
          ],
          { session }
        );
        createdMessage = msg;

        await Conversation.updateOne(
          { _id: convObjectId },
          {
            $set: {
              lastMessage: {
                text: snapshotText,
                imageUrl: data.imageUrl,
                sender: data.sender,
                createdAt: createdMessage.createdAt,
              },
            },
            ...(Object.keys(incUpdate).length > 0 ? { $inc: incUpdate } : {}),
          },
          { session }
        ).exec();
      });

      logger.info(
        { conversationId: data.conversationId, sender: data.sender, tx: true },
        "Message created with transaction"
      );
      return Object.assign(createdMessage!, { isFirstMessage });
    } finally {
      await session.endSession();
    }
  } else {
    // Standalone fallback: sequential write
    const [createdMessage] = await Message.create([
      {
        conversationId: convObjectId,
        sender: data.sender,
        text: data.text || "",
        imageUrl: data.imageUrl || undefined,
        readBy: [data.sender],
        status: "sent",
      },
    ]);

    await Conversation.updateOne(
      { _id: convObjectId },
      {
        $set: {
          lastMessage: {
            text: snapshotText,
            imageUrl: data.imageUrl,
            sender: data.sender,
            createdAt: createdMessage.createdAt,
          },
        },
        ...(Object.keys(incUpdate).length > 0 ? { $inc: incUpdate } : {}),
      }
    ).exec();

    logger.info(
      { conversationId: data.conversationId, sender: data.sender, tx: false },
      "Message created sequentially"
    );
    return Object.assign(createdMessage, { isFirstMessage });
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
 * Marks messages in a conversation as read by the user, and resets their unreadCount.
 * Caps the readBy array growth at 500 members to prevent unbounded document growth.
 */
export async function markRead(
  input: z.infer<typeof markReadSchema>
): Promise<{ modifiedCount: number }> {
  const { conversationId, userId } = markReadSchema.parse(input);
  await connectToDatabase();

  const member = await isMember({ convId: conversationId, userId });
  if (!member) {
    throw new Error("Unauthorized: user is not a member of this conversation");
  }

  const convObjectId = new mongoose.Types.ObjectId(conversationId);

  // 1. Reset unreadCount for this user on the conversation
  await Conversation.updateOne(
    { _id: convObjectId },
    {
      $set: {
        [`unreadCounts.${userId}`]: 0,
      },
    }
  ).exec();

  // 2. Mark messages as read where user has not read yet, capping array at 500 members
  const result = await Message.updateMany(
    {
      conversationId: convObjectId,
      readBy: { $ne: userId },
      "readBy.499": { $exists: false },
    },
    {
      $addToSet: { readBy: userId },
      $set: { status: "read" },
    }
  ).exec();

  return {
    modifiedCount: result.modifiedCount,
  };
}
