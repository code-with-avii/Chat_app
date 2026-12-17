import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Conversation } from "@/server/models/Conversation";
import { Message } from "@/server/models/Message";
import { ensureDatabaseIndexes } from "@/server/models/indexes";
import {
  createMessage,
  deleteMessage,
  editMessage,
  getMessages,
  markDelivered,
  markDeliveredForUser,
  markRead,
  resyncMessages,
  toggleReaction,
} from "@/server/services/message.service";
import { getOrCreateDirect } from "@/server/services/conversation.service";

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1" },
  });
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);
  await Message.syncIndexes();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  if (mongoose.connection.db) {
    const collections = await mongoose.connection.db.collections();
    for (const collection of collections) {
      await collection.deleteMany({});
    }
  }
});

describe("Core Services Unit Tests", () => {
  const userA = new mongoose.Types.ObjectId().toString();
  const userB = new mongoose.Types.ObjectId().toString();

  // Helper to seed users collection in mongodb-memory-server
  async function seedUsers() {
    const db = mongoose.connection.db;
    if (!db) return;
    await db.collection("user").insertMany([
      { _id: new mongoose.Types.ObjectId(userA) as unknown as mongoose.Types.ObjectId, name: "Alice", email: "alice@example.com" },
      { _id: new mongoose.Types.ObjectId(userB) as unknown as mongoose.Types.ObjectId, name: "Bob", email: "bob@example.com" },
    ]);
  }

  describe("createMessage", () => {
    it("atomically creates message, updates lastMessage snapshot, and increments unread count for recipient", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
        unreadCounts: {
          [userA]: 0,
          [userB]: 0,
        },
      });

      const message = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "Hello Bob!",
      });

      expect(message).toBeDefined();
      expect(message.text).toBe("Hello Bob!");
      expect(message.sender).toBe(userA);

      // Verify conversation atomic updates
      const updatedConv = await Conversation.findById(conv._id).lean();
      expect(updatedConv).toBeDefined();
      expect(updatedConv?.lastMessage?.text).toBe("Hello Bob!");
      expect(updatedConv?.lastMessage?.sender).toBe(userA);

      // Sender unread count remains 0, recipient unread count incremented to 1
      const unreads = (updatedConv?.unreadCounts as unknown as Record<string, number>) || {};
      expect(unreads[userA]).toBe(0);
      expect(unreads[userB]).toBe(1);
    });

    it("throws if sender is not a member of conversation", async () => {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const outsiderId = new mongoose.Types.ObjectId().toString();

      await expect(
        createMessage({
          conversationId: conv._id.toString(),
          sender: outsiderId,
          text: "I should not be able to send this",
        })
      ).rejects.toThrow(/Sender is not a member/);
    });

    it("deduplicates sequential and concurrent retries with the same clientMessageId", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
        unreadCounts: {
          [userA]: 0,
          [userB]: 0,
        },
      });
      const convId = conv._id.toString();
      const clientMessageId = "cli-retry-unique-1";

      // Concurrent retries with identical clientMessageId
      const [first, second] = await Promise.all([
        createMessage({
          conversationId: convId,
          sender: userA,
          clientMessageId,
          text: "Idempotent hello",
        }),
        createMessage({
          conversationId: convId,
          sender: userA,
          clientMessageId,
          text: "Idempotent hello",
        }),
      ]);

      // Sequential retry with identical clientMessageId
      const third = await createMessage({
        conversationId: convId,
        sender: userA,
        clientMessageId,
        text: "Idempotent hello",
      });

      expect(first._id.toString()).toBe(second._id.toString());
      expect(first._id.toString()).toBe(third._id.toString());
      expect(third.isDuplicate).toBe(true);

      const count = await Message.countDocuments({ conversationId: conv._id });
      expect(count).toBe(1);

      const updatedConv = await Conversation.findById(conv._id).lean();
      const unreads = (updatedConv?.unreadCounts as unknown as Record<string, number>) || {};
      expect(unreads[userB]).toBe(1);
    });
  });

  describe("getMessages cursor pagination", () => {
    it("paginates without gaps or duplicates and preserves chronological order", async () => {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });
      const convId = conv._id.toString();

      // Insert 7 sequential messages with controlled timestamps
      const createdIds: string[] = [];
      const baseTime = new Date("2026-11-22T10:00:00.000Z").getTime();

      for (let i = 0; i < 7; i++) {
        const msg = await Message.create({
          conversationId: conv._id,
          sender: i % 2 === 0 ? userA : userB,
          text: `Message ${i + 1}`,
          status: "sent",
          createdAt: new Date(baseTime + i * 1000),
        });
        createdIds.push(msg._id.toString());
      }

      // Page 1: limit 3 (should return newest 3 items: messages 5, 6, 7 in chronological order)
      const page1 = await getMessages({
        conversationId: convId,
        userId: userA,
        limit: 3,
      });

      expect(page1.messages.length).toBe(3);
      expect(page1.nextCursor).toBeDefined();
      const page1Ids = page1.messages.map((m) => m._id.toString());
      expect(page1Ids).toEqual([createdIds[4], createdIds[5], createdIds[6]]);

      // Page 2: limit 3 with cursor from page 1 (should return messages 2, 3, 4)
      const page2 = await getMessages({
        conversationId: convId,
        userId: userA,
        cursor: page1.nextCursor,
        limit: 3,
      });

      expect(page2.messages.length).toBe(3);
      expect(page2.nextCursor).toBeDefined();
      const page2Ids = page2.messages.map((m) => m._id.toString());
      expect(page2Ids).toEqual([createdIds[1], createdIds[2], createdIds[3]]);

      // Page 3: limit 3 with cursor from page 2 (should return oldest message 1)
      const page3 = await getMessages({
        conversationId: convId,
        userId: userA,
        cursor: page2.nextCursor,
        limit: 3,
      });

      expect(page3.messages.length).toBe(1);
      expect(page3.nextCursor).toBeUndefined(); // No more messages
      const page3Ids = page3.messages.map((m) => m._id.toString());
      expect(page3Ids).toEqual([createdIds[0]]);

      // Verify no gaps and no duplicate IDs across all pages
      const combined = [...page3Ids, ...page2Ids, ...page1Ids];
      expect(combined).toEqual(createdIds);
      expect(new Set(combined).size).toBe(7);
    });
  });

  describe("getOrCreateDirect", () => {
    it("is race-safe and returns identical conversation instance on concurrent creation", async () => {
      await seedUsers();

      // Trigger concurrent direct conversation creation from both sides simultaneously
      const [direct1, direct2] = await Promise.all([
        getOrCreateDirect({ userId: userA, otherId: userB }),
        getOrCreateDirect({ userId: userB, otherId: userA }),
      ]);

      expect(direct1._id.toString()).toBe(direct2._id.toString());
      expect(direct1.isGroup).toBe(false);

      // Verify in DB that only one record exists with the unique directKey
      const count = await Conversation.countDocuments({
        members: { $all: [userA, userB] },
      });
      expect(count).toBe(1);
    });
  });

  describe("markRead", () => {
    it("resets user unread count to 0 and updates message status to read", async () => {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
        unreadCounts: {
          [userA]: 4,
          [userB]: 0,
        },
      });
      const convId = conv._id.toString();

      await Message.create({
        conversationId: conv._id,
        sender: userB,
        text: "Unread message 1",
        readBy: [userB],
        status: "delivered",
      });

      await Message.create({
        conversationId: conv._id,
        sender: userB,
        text: "Unread message 2",
        readBy: [userB],
        status: "delivered",
      });

      const res = await markRead({
        conversationId: convId,
        userId: userA,
      });

      expect(res.modifiedCount).toBe(2);

      // Verify conversation unread count reset
      const updatedConv = await Conversation.findById(conv._id).lean();
      const unreads = (updatedConv?.unreadCounts as unknown as Record<string, number>) || {};
      expect(unreads[userA]).toBe(0);

      // Verify messages readBy now includes userA
      const messages = await Message.find({ conversationId: conv._id }).lean();
      for (const msg of messages) {
        expect(msg.readBy).toContain(userA);
        expect(msg.status).toBe("read");
      }
    });
  });

  describe("resyncMessages", () => {
    it("returns only missed messages after lastMessageId and skips unauthorized conversations", async () => {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });
      const outsider = new mongoose.Types.ObjectId().toString();
      const privateConv = await Conversation.create({
        members: [userB, outsider],
        isGroup: false,
      });

      const m1 = await Message.create({
        conversationId: conv._id,
        sender: userA,
        text: "First",
        status: "sent",
      });
      const m2 = await Message.create({
        conversationId: conv._id,
        sender: userB,
        text: "Second (missed)",
        status: "sent",
      });
      const m3 = await Message.create({
        conversationId: conv._id,
        sender: userB,
        text: "Third (missed)",
        status: "sent",
      });
      await Message.create({
        conversationId: privateConv._id,
        sender: outsider,
        text: "Secret",
        status: "sent",
      });

      const results = await resyncMessages({
        userId: userA,
        conversations: [
          { conversationId: conv._id.toString(), lastMessageId: m1._id.toString() },
          { conversationId: privateConv._id.toString() },
        ],
      });

      expect(results).toHaveLength(1);
      expect(results[0].conversationId).toBe(conv._id.toString());
      expect(results[0].hasMore).toBe(false);
      expect(results[0].messages.map((m) => m._id.toString())).toEqual([
        m2._id.toString(),
        m3._id.toString(),
      ]);
    });
  });

  describe("markDelivered and group markRead", () => {
    it("upgrades sent messages to delivered without downgrading already-read messages", async () => {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const sentMsg = await Message.create({
        conversationId: conv._id,
        sender: userA,
        text: "Still sent",
        deliveredTo: [userA],
        readBy: [userA],
        status: "sent",
      });

      const alreadyReadMsg = await Message.create({
        conversationId: conv._id,
        sender: userA,
        text: "Already read",
        deliveredTo: [userA],
        readBy: [userA, userB],
        status: "read",
      });

      const res = await markDelivered({
        conversationId: conv._id.toString(),
        userId: userB,
      });

      expect(res.modifiedCount).toBe(2);
      expect(new Set(res.deliveredMessageIds)).toEqual(
        new Set([sentMsg._id.toString(), alreadyReadMsg._id.toString()])
      );

      const refreshedSent = await Message.findById(sentMsg._id).lean();
      const refreshedRead = await Message.findById(alreadyReadMsg._id).lean();
      expect(refreshedSent?.status).toBe("delivered");
      expect(refreshedSent?.deliveredTo).toContain(userB);
      expect(refreshedRead?.status).toBe("read");

      // Also verify markDeliveredForUser on a second conversation
      const conv2 = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });
      const queuedMsg = await Message.create({
        conversationId: conv2._id,
        sender: userA,
        text: "Queued offline",
        deliveredTo: [userA],
        readBy: [userA],
        status: "sent",
      });

      const batchDeliveries = await markDeliveredForUser(userB);
      expect(batchDeliveries).toEqual([
        {
          conversationId: conv2._id.toString(),
          deliveredMessageIds: [queuedMsg._id.toString()],
        },
      ]);
    });

    it("tracks per-user read state in group chats until all members read", async () => {
      const userC = new mongoose.Types.ObjectId().toString();
      const groupConv = await Conversation.create({
        members: [userA, userB, userC],
        isGroup: true,
        name: "Trio",
        unreadCounts: { [userA]: 0, [userB]: 1, [userC]: 1 },
      });

      const msg = await Message.create({
        conversationId: groupConv._id,
        sender: userA,
        text: "Group update",
        deliveredTo: [userA],
        readBy: [userA],
        status: "sent",
      });

      // First recipient reads -> per-user readBy + lastReadMessageIds updated, status stays delivered
      const readB = await markRead({
        conversationId: groupConv._id.toString(),
        userId: userB,
        lastReadMessageId: msg._id.toString(),
      });

      expect(readB.isGroup).toBe(true);
      expect(readB.allMembersRead).toBe(false);

      const afterB = await Message.findById(msg._id).lean();
      expect(afterB?.readBy).toEqual(expect.arrayContaining([userA, userB]));
      expect(afterB?.status).toBe("delivered");

      const convAfterB = await Conversation.findById(groupConv._id).lean();
      expect(
        (convAfterB?.lastReadMessageIds as unknown as Record<string, string>)?.[
          userB
        ]
      ).toBe(msg._id.toString());

      // Second recipient reads -> now all members read, status promotes to "read"
      const readC = await markRead({
        conversationId: groupConv._id.toString(),
        userId: userC,
        lastReadMessageId: msg._id.toString(),
      });

      expect(readC.isGroup).toBe(true);
      expect(readC.allMembersRead).toBe(true);

      const afterC = await Message.findById(msg._id).lean();
      expect(afterC?.readBy).toEqual(
        expect.arrayContaining([userA, userB, userC])
      );
      expect(afterC?.status).toBe("read");
    });
  });

  describe("message actions (reply-to, edit, delete, reactions)", () => {
    it("creates reply-to snapshots server-side and rejects cross-conversation targets", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });
      const otherConv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const original = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "Original message to quote",
      });

      const reply = await createMessage({
        conversationId: conv._id.toString(),
        sender: userB,
        text: "Quoted reply",
        replyToMessageId: original._id.toString(),
      });

      expect(reply.replyTo?.messageId).toBe(original._id.toString());
      expect(reply.replyTo?.sender).toBe(userA);
      expect(reply.replyTo?.text).toBe("Original message to quote");

      await expect(
        createMessage({
          conversationId: otherConv._id.toString(),
          sender: userB,
          text: "Invalid cross-conv reply",
          replyToMessageId: original._id.toString(),
        })
      ).rejects.toThrow(/Reply target message not found/);
    });

    it("allows sender to edit text, updates lastMessage snapshot, and blocks non-senders", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const msg = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "Initial text",
      });

      await expect(
        editMessage({
          conversationId: conv._id.toString(),
          messageId: msg._id.toString(),
          userId: userB,
          text: "Tampered text",
        })
      ).rejects.toThrow(/only the sender/i);

      const edited = await editMessage({
        conversationId: conv._id.toString(),
        messageId: msg._id.toString(),
        userId: userA,
        text: "Updated text",
      });

      expect(edited.message.text).toBe("Updated text");
      expect(edited.message.editedAt).toBeInstanceOf(Date);
      expect(edited.isLatestMessage).toBe(true);

      const updatedConv = await Conversation.findById(conv._id).lean();
      expect(updatedConv?.lastMessage?.text).toBe("Updated text");
    });

    it("supports delete for me (scoped per user) and delete for everyone (sender only)", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const msg1 = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "Keep for B, hide for A",
      });
      const msg2 = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "Delete for everyone",
      });

      // Delete msg1 for userA only
      await deleteMessage({
        conversationId: conv._id.toString(),
        messageId: msg1._id.toString(),
        userId: userA,
        scope: "me",
      });

      const historyForA = await getMessages({
        conversationId: conv._id.toString(),
        userId: userA,
        limit: 10,
      });
      const historyForB = await getMessages({
        conversationId: conv._id.toString(),
        userId: userB,
        limit: 10,
      });
      expect(historyForA.messages.map((m) => m._id.toString())).toEqual([
        msg2._id.toString(),
      ]);
      expect(historyForB.messages.map((m) => m._id.toString())).toEqual([
        msg1._id.toString(),
        msg2._id.toString(),
      ]);

      // Non-sender cannot delete for everyone
      await expect(
        deleteMessage({
          conversationId: conv._id.toString(),
          messageId: msg2._id.toString(),
          userId: userB,
          scope: "everyone",
        })
      ).rejects.toThrow(/only the sender/i);

      // Sender deletes msg2 for everyone
      const delAll = await deleteMessage({
        conversationId: conv._id.toString(),
        messageId: msg2._id.toString(),
        userId: userA,
        scope: "everyone",
      });
      expect(delAll.deletedForEveryoneAt).toBeInstanceOf(Date);
      expect(delAll.isLatestMessage).toBe(true);

      const wiped = await Message.findById(msg2._id).lean();
      expect(wiped?.text).toBe("");
      expect(wiped?.deletedForEveryoneAt).toBeTruthy();

      const updatedConv = await Conversation.findById(conv._id).lean();
      expect(updatedConv?.lastMessage?.text).toBe("This message was deleted");

      // Cannot edit a deleted message
      await expect(
        editMessage({
          conversationId: conv._id.toString(),
          messageId: msg2._id.toString(),
          userId: userA,
          text: "Too late",
        })
      ).rejects.toThrow(/deleted/i);
    });

    it("toggles emoji reactions per user and removes empty reaction buckets", async () => {
      await seedUsers();
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });

      const msg = await createMessage({
        conversationId: conv._id.toString(),
        sender: userA,
        text: "React to this",
      });

      const r1 = await toggleReaction({
        conversationId: conv._id.toString(),
        messageId: msg._id.toString(),
        userId: userA,
        emoji: "👍",
      });
      expect(r1.reactions).toEqual([{ emoji: "👍", userIds: [userA] }]);

      const r2 = await toggleReaction({
        conversationId: conv._id.toString(),
        messageId: msg._id.toString(),
        userId: userB,
        emoji: "👍",
      });
      expect(r2.reactions).toEqual([{ emoji: "👍", userIds: [userA, userB] }]);

      // Toggle off for userA and userB
      await toggleReaction({
        conversationId: conv._id.toString(),
        messageId: msg._id.toString(),
        userId: userA,
        emoji: "👍",
      });
      const r4 = await toggleReaction({
        conversationId: conv._id.toString(),
        messageId: msg._id.toString(),
        userId: userB,
        emoji: "👍",
      });
      expect(r4.reactions).toEqual([]);
    });
  });

  describe("database indexes", () => {
    it("creates compound Message{conversationId,_id} and Conversation{members,updatedAt} indexes", async () => {
      await ensureDatabaseIndexes();

      const messageIndexes = await Message.collection.indexes();
      const conversationIndexes = await Conversation.collection.indexes();

      expect(
        messageIndexes.some(
          (idx) =>
            idx.key?.conversationId === 1 && idx.key?._id === -1
        )
      ).toBe(true);

      expect(
        messageIndexes.some(
          (idx) =>
            idx.key?.conversationId === 1 &&
            idx.key?.sender === 1 &&
            idx.key?.clientMessageId === 1 &&
            idx.unique === true
        )
      ).toBe(true);

      expect(
        conversationIndexes.some(
          (idx) =>
            idx.key?.members === 1 && idx.key?.updatedAt === -1
        )
      ).toBe(true);
    });
  });
});
