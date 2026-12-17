import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Conversation } from "@/server/models/Conversation";
import { Message } from "@/server/models/Message";
import {
  createMessage,
  getMessages,
  markRead,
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
});
