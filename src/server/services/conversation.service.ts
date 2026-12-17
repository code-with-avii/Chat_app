import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { Conversation, type ILastMessageSnapshot } from "../models/Conversation";

// -------------------------------------------------------------
// Input Validation Schemas
// -------------------------------------------------------------
export const listConversationsSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
});

export const getOrCreateDirectSchema = z
  .object({
    userId: z.string().min(1, "User ID is required"),
    otherId: z.string().min(1).optional(),
    otherUserId: z.string().min(1).optional(),
  })
  .refine((data) => data.otherId || data.otherUserId, {
    message: "otherId or otherUserId is required",
  });

export const isMemberSchema = z.object({
  convId: z.string().min(1, "Conversation ID is required"),
  userId: z.string().min(1, "User ID is required"),
});

export const createGroupSchema = z.object({
  name: z.string().trim().min(1, "Group name is required").max(100),
  creatorId: z.string().min(1, "Creator ID is required"),
  memberIds: z
    .array(z.string().min(1))
    .min(1, "Group must contain at least 1 other member"),
});

export const searchUsersSchema = z.object({
  query: z.string().trim().min(1, "Query is required"),
  excludeId: z.string().min(1, "Exclude user ID is required"),
});

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  username?: string | null;
}

export interface ConversationWithMembers {
  _id: mongoose.Types.ObjectId;
  members: string[];
  isGroup: boolean;
  name?: string;
  directKey?: string;
  lastMessage?: ILastMessageSnapshot | null;
  unreadCounts?: Record<string, number> | Map<string, number>;
  lastReadMessageIds?: Record<string, string> | Map<string, string>;
  memberUsers: UserSummary[];
  unreadCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Creates deterministic direct conversation key
 */
function makeDirectKey(u1: string, u2: string): string {
  return [u1, u2].sort().join(":");
}

/**
 * Lists all conversations for a user joined with Better Auth user details in ONE aggregation query.
 * No N+1 queries.
 */
export async function listConversations(
  input: z.infer<typeof listConversationsSchema>
): Promise<ConversationWithMembers[]> {
  const { userId } = listConversationsSchema.parse(input);
  await connectToDatabase();

  const results = await Conversation.aggregate([
    {
      $match: {
        members: userId,
      },
    },
    {
      $sort: {
        updatedAt: -1,
      },
    },
    {
      $lookup: {
        from: "user",
        let: { memberIds: "$members" },
        pipeline: [
          {
            $match: {
              $expr: {
                $in: [
                  { $toString: "$_id" },
                  {
                    $map: {
                      input: "$$memberIds",
                      as: "m",
                      in: { $toString: "$$m" },
                    },
                  },
                ],
              },
            },
          },
          {
            $project: {
              _id: 1,
              id: { $toString: "$_id" },
              name: 1,
              email: 1,
              image: 1,
              username: 1,
            },
          },
        ],
        as: "memberUsers",
      },
    },
  ]).exec();

  return results.map((conv) => {
    const unreadMap = conv.unreadCounts || {};
    const unreadCount =
      unreadMap instanceof Map
        ? unreadMap.get(userId) || 0
        : unreadMap[userId] || 0;

    return {
      _id: conv._id,
      members: conv.members,
      isGroup: conv.isGroup,
      name: conv.name,
      directKey: conv.directKey,
      lastMessage: conv.lastMessage || null,
      unreadCounts: conv.unreadCounts,
      lastReadMessageIds: conv.lastReadMessageIds,
      memberUsers: conv.memberUsers || [],
      unreadCount,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
    };
  });
}

export type DirectConversationResult = ConversationWithMembers & { isNew: boolean };

/**
 * Finds or creates a 1-on-1 direct conversation with a unique sparse index guard.
 */
export async function getOrCreateDirect(
  input: z.infer<typeof getOrCreateDirectSchema>
): Promise<DirectConversationResult> {
  const parsed = getOrCreateDirectSchema.parse(input);
  const userId = parsed.userId;
  const otherId = (parsed.otherId || parsed.otherUserId)!;

  if (userId === otherId) {
    throw new Error("Cannot create a direct conversation with yourself");
  }

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database not connected");

  // Validate that the recipient exists, is not the sender, and has not blocked the sender
  interface RawUserDoc {
    _id: mongoose.Types.ObjectId | string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
    blockedUsers?: string[];
  }

  const recipient = await db.collection<RawUserDoc>("user").findOne({
    $or: [
      ...(mongoose.Types.ObjectId.isValid(otherId)
        ? [{ _id: new mongoose.Types.ObjectId(otherId) }]
        : []),
      { _id: otherId as any },
      { id: otherId },
    ],
  });

  if (!recipient) {
    throw new Error("Recipient does not exist");
  }

  if (
    Array.isArray(recipient.blockedUsers) &&
    recipient.blockedUsers.includes(userId)
  ) {
    throw new Error("User has blocked communication");
  }

  const directKey = makeDirectKey(userId, otherId);

  // Check if conversation already existed
  let conv = await Conversation.findOne({ directKey }).lean().exec();
  let isNew = false;

  if (!conv) {
    try {
      const result = await Conversation.findOneAndUpdate(
        { directKey },
        {
          $setOnInsert: {
            members: [userId, otherId],
            isGroup: false,
            directKey,
            unreadCounts: {
              [userId]: 0,
              [otherId]: 0,
            },
          },
        },
        {
          upsert: true,
          new: true,
          includeResultMetadata: true,
        }
      ).lean().exec();

      const lastError = (result as any)?.lastErrorObject;
      isNew = lastError ? !lastError.updatedExisting : true;
      conv = (result as any)?.value || (result as any);
    } catch (err: unknown) {
      // Handle MongoDB E11000 duplicate key error on simultaneous creates
      const mongoErr = err as { code?: number };
      if (mongoErr.code === 11000) {
        conv = await Conversation.findOne({ directKey }).lean().exec();
        isNew = false;
      } else {
        throw err;
      }
    }
  } else {
    isNew = false;
  }

  if (!conv) {
    throw new Error("Failed to find or create conversation");
  }

  // Fetch joined conversation representation
  const allConversations = await listConversations({ userId });
  const matched = allConversations.find(
    (c) => c._id.toString() === conv!._id.toString()
  );

  if (!matched) {
    const users = await db
      .collection<RawUserDoc>("user")
      .find({
        $or: [
          ...(mongoose.Types.ObjectId.isValid(userId)
            ? [{ _id: new mongoose.Types.ObjectId(userId) }]
            : []),
          { _id: userId as any },
          { id: userId },
          ...(mongoose.Types.ObjectId.isValid(otherId)
            ? [{ _id: new mongoose.Types.ObjectId(otherId) }]
            : []),
          { _id: otherId as any },
          { id: otherId },
        ],
      })
      .toArray();

    const unreadObj: Record<string, number> = {};
    if (conv.unreadCounts instanceof Map) {
      conv.unreadCounts.forEach((val, key) => {
        unreadObj[key] = val;
      });
    } else if (conv.unreadCounts && typeof conv.unreadCounts === "object") {
      Object.assign(unreadObj, conv.unreadCounts);
    }

    return {
      _id: conv._id as mongoose.Types.ObjectId,
      members: conv.members,
      isGroup: conv.isGroup,
      name: conv.name,
      directKey: conv.directKey,
      lastMessage: conv.lastMessage || null,
      unreadCounts: unreadObj,
      memberUsers: users.map((u) => ({
        id: u._id.toString(),
        name: u.name,
        email: u.email,
        image: u.image || null,
        username: u.username || null,
      })),
      unreadCount: 0,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      isNew,
    };
  }

  return {
    ...matched,
    isNew,
  };
}

/**
 * Creates a new group conversation with multiple members.
 */
export async function createGroupConversation(
  input: z.infer<typeof createGroupSchema>
): Promise<ConversationWithMembers> {
  const { name, creatorId, memberIds } = createGroupSchema.parse(input);
  await connectToDatabase();

  const uniqueMembers = Array.from(new Set([creatorId, ...memberIds]));
  if (uniqueMembers.length < 2) {
    throw new Error("Group conversation must have at least 2 members");
  }

  const unreadObj: Record<string, number> = {};
  for (const m of uniqueMembers) {
    unreadObj[m] = 0;
  }

  const conv = await Conversation.create({
    name,
    isGroup: true,
    members: uniqueMembers,
    unreadCounts: unreadObj,
  });

  const allConversations = await listConversations({ userId: creatorId });
  const matched = allConversations.find(
    (c) => c._id.toString() === conv._id.toString()
  );

  if (matched) return matched;

  const db = mongoose.connection.db;
  if (!db) throw new Error("Database not connected");

  interface RawUserDoc {
    _id: mongoose.Types.ObjectId | string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  }

  const users = await db
    .collection<RawUserDoc>("user")
    .find({
      $expr: {
        $in: [{ $toString: "$_id" }, uniqueMembers],
      },
    })
    .toArray();

  return {
    _id: conv._id as mongoose.Types.ObjectId,
    members: conv.members,
    isGroup: true,
    name: conv.name,
    directKey: undefined,
    lastMessage: null,
    unreadCounts: unreadObj,
    memberUsers: users.map((u) => ({
      id: u._id.toString(),
      name: u.name,
      email: u.email,
      image: u.image || null,
      username: u.username || null,
    })),
    unreadCount: 0,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
  };
}

/**
 * Checks whether a given user is a member of the conversation.
 */
export async function isMember(
  input: z.infer<typeof isMemberSchema>
): Promise<boolean> {
  const { convId, userId } = isMemberSchema.parse(input);
  await connectToDatabase();

  if (!mongoose.Types.ObjectId.isValid(convId)) {
    return false;
  }

  const exists = await Conversation.exists({
    _id: new mongoose.Types.ObjectId(convId),
    members: userId,
  });

  return !!exists;
}

/**
 * Searches users from the Better Auth `user` collection by name, username, or email.
 */
export async function searchUsers(
  input: z.infer<typeof searchUsersSchema>
): Promise<UserSummary[]> {
  const { query, excludeId } = searchUsersSchema.parse(input);
  await connectToDatabase();

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection not ready");
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, "i");

  interface RawUserDoc {
    _id: mongoose.Types.ObjectId | string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  }

  const users = await db
    .collection<RawUserDoc>("user")
    .find({
      $and: [
        {
          $expr: {
            $ne: [{ $toString: "$_id" }, excludeId],
          },
        },
        {
          $or: [{ name: regex }, { email: regex }, { username: regex }],
        },
      ],
    })
    .limit(20)
    .toArray();

  return users.map((u) => ({
    id: u._id.toString(),
    name: u.name,
    email: u.email,
    image: u.image || null,
    username: u.username || null,
  }));
}
