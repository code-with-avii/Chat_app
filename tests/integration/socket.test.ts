import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createServer, type Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { io as ioc, type Socket as ClientSocket } from "socket.io-client";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { registerSocket } from "@/server/sockets";
import { auth } from "@/lib/auth";
import { Conversation } from "@/server/models/Conversation";
import { Message } from "@/server/models/Message";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SendAckResponse,
  PresenceUpdatePayload,
  ResyncAckResponse,
  MessageDeliveredPayload,
  MessageReadPayload,
  MessageActionAck,
  MessageEditedEvent,
  MessageDeletedEvent,
  MessageReactedEvent,
} from "@/types/socket-events";

let mongod: MongoMemoryServer;
let httpServer: HttpServer;
let ioServer: SocketIOServer;
let serverPort: number;

const userA = new mongoose.Types.ObjectId().toString();
const userB = new mongoose.Types.ObjectId().toString();
const userC = new mongoose.Types.ObjectId().toString();

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1" },
  });
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);
  await Message.syncIndexes();

  // Set up mock auth.api.getSession to authenticate test users based on test header
  vi.spyOn(auth.api, "getSession").mockImplementation(async (opts: unknown) => {
    const headers = (opts as { headers?: { get?: (name: string) => string | null } })?.headers;
    const cookie = headers?.get?.("cookie") || "";
    if (cookie.includes("user=userA")) {
      return {
        user: { id: userA, name: "Alice", email: "alice@example.com" },
        session: { id: "sess-a", userId: userA, expiresAt: new Date(Date.now() + 3600000) },
      } as unknown as ReturnType<typeof auth.api.getSession>;
    }
    if (cookie.includes("user=userB")) {
      return {
        user: { id: userB, name: "Bob", email: "bob@example.com" },
        session: { id: "sess-b", userId: userB, expiresAt: new Date(Date.now() + 3600000) },
      } as unknown as ReturnType<typeof auth.api.getSession>;
    }
    if (cookie.includes("user=userC")) {
      return {
        user: { id: userC, name: "Charlie", email: "charlie@example.com" },
        session: { id: "sess-c", userId: userC, expiresAt: new Date(Date.now() + 3600000) },
      } as unknown as ReturnType<typeof auth.api.getSession>;
    }
    return null;
  });

  // Create HTTP & Socket.IO server on dynamic port
  httpServer = createServer();
  ioServer = new SocketIOServer(httpServer, {
    path: "/api/socket/io",
    addTrailingSlash: false,
    cors: { origin: "*" },
  });

  registerSocket(ioServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, () => {
      const address = httpServer.address();
      if (address && typeof address === "object") {
        serverPort = address.port;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  if (ioServer) ioServer.close();
  if (httpServer) httpServer.close();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  if (mongoose.connection.db) {
    const collections = await mongoose.connection.db.collections();
    for (const col of collections) {
      await col.deleteMany({});
    }
  }
});

function createClient(cookieHeader?: string): ClientSocket<ServerToClientEvents, ClientToServerEvents> {
  return ioc(`http://localhost:${serverPort}`, {
    path: "/api/socket/io",
    autoConnect: false,
    transports: ["websocket"],
    extraHeaders: cookieHeader ? { Cookie: cookieHeader } : {},
  });
}

describe("Socket.IO Server Integration Tests", () => {
  it("rejects unauthenticated connections during handshake", async () => {
    const unauthClient = createClient(); // No cookie

    const errorPromise = new Promise<Error>((resolve) => {
      unauthClient.on("connect_error", (err) => {
        resolve(err);
      });
    });

    unauthClient.connect();
    const error = await errorPromise;

    expect(error.message).toContain("Unauthorized");
    unauthClient.disconnect();
  });

  it("prevents non-members from sending messages to a conversation", async () => {
    // Create conversation between userA and userB
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });

    // userC connects (not a member of conv)
    const clientC = createClient("user=userC");

    await new Promise<void>((resolve) => {
      clientC.on("connect", () => resolve());
      clientC.connect();
    });

    const ackResponse = await new Promise<SendAckResponse>((resolve) => {
      clientC.emit(
        "message:send",
        {
          tempId: "temp-c1",
          conversationId: conv._id.toString(),
          text: "Malicious message",
        },
        (res) => resolve(res)
      );
    });

    expect(ackResponse.success).toBe(false);
    if (!ackResponse.success) {
      expect(ackResponse.error).toMatch(/not a member/i);
    }

    clientC.disconnect();
  });

  it("handles message:send with ack to sender and broadcast to room", async () => {
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });
    const convId = conv._id.toString();

    // Connect userA and userB
    const clientA = createClient("user=userA");
    const clientB = createClient("user=userB");

    await Promise.all([
      new Promise<void>((res) => {
        clientA.on("connect", () => res());
        clientA.connect();
      }),
      new Promise<void>((res) => {
        clientB.on("connect", () => res());
        clientB.connect();
      }),
    ]);

    // Give server a short tick to finish joining conversation rooms from listConversations
    await new Promise((r) => setTimeout(r, 150));

    // User B listens for broadcast message:new
    const messageNewPromise = new Promise<Parameters<ServerToClientEvents["message:new"]>[0]>((resolve) => {
      clientB.on("message:new", (msg) => {
        resolve(msg);
      });
    });

    // User A emits message:send with ack
    const ackPromise = new Promise<SendAckResponse>((resolve) => {
      clientA.emit(
        "message:send",
        {
          tempId: "temp-ack-1",
          conversationId: convId,
          text: "Hello from Alice to Bob!",
        },
        (res) => resolve(res)
      );
    });

    const [ackResult, broadcastMsg] = await Promise.all([
      ackPromise,
      messageNewPromise,
    ]);

    // Check Sender Ack
    expect(ackResult.success).toBe(true);
    if (ackResult.success) {
      expect(ackResult.tempId).toBe("temp-ack-1");
      expect(ackResult.message.text).toBe("Hello from Alice to Bob!");
      expect(ackResult.message.sender).toBe(userA);
    }

    // Check Recipient Broadcast
    expect(broadcastMsg).toBeDefined();
    expect(broadcastMsg.text).toBe("Hello from Alice to Bob!");
    expect(broadcastMsg.sender).toBe(userA);
    expect(broadcastMsg.conversationId).toBe(convId);

    clientA.disconnect();
    clientB.disconnect();
  });

  it("tracks multi-tab presence accurately: online on first connect, offline on last disconnect", async () => {
    // Create shared conversation between userA and userB so they are contacts
    await Conversation.create({
      members: [userA, userB],
      unreadCounts: { [userA]: 0, [userB]: 0 },
    });

    // Bob listens to presence events
    const clientB = createClient("user=userB");
    await new Promise<void>((res) => {
      clientB.on("connect", () => res());
      clientB.connect();
    });

    const presenceEvents: PresenceUpdatePayload[] = [];
    clientB.on("presence:update", (evt) => {
      if (evt.userId === userA) {
        presenceEvents.push(evt);
      }
    });

    // 1. User A connects Tab 1 -> Should emit presence:update { userId: userA, status: 'online' }
    const tab1 = createClient("user=userA");
    await new Promise<void>((res) => {
      tab1.on("connect", () => res());
      tab1.connect();
    });

    // Allow presence event to propagate
    await new Promise((r) => setTimeout(r, 100));
    expect(presenceEvents.length).toBe(1);
    expect(presenceEvents[0]).toEqual({ userId: userA, status: "online" });

    // 2. User A connects Tab 2 -> Should NOT emit a second 'online' event
    const tab2 = createClient("user=userA");
    await new Promise<void>((res) => {
      tab2.on("connect", () => res());
      tab2.connect();
    });

    await new Promise((r) => setTimeout(r, 100));
    expect(presenceEvents.length).toBe(1); // Still 1

    // 3. User A closes Tab 1 -> Should NOT emit 'offline' because Tab 2 is still connected
    tab1.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(presenceEvents.length).toBe(1); // Still 1

    // 4. User A closes Tab 2 (last connection) -> Should emit presence:update { userId: userA, status: 'offline' }
    tab2.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(presenceEvents.length).toBe(2);
    expect(presenceEvents[1].userId).toBe(userA);
    expect(presenceEvents[1].status).toBe("offline");

    clientB.disconnect();
  });

  it("deduplicates retried message:send payloads sharing the same clientMessageId", async () => {
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });
    const convId = conv._id.toString();

    const clientA = createClient("user=userA");
    const clientB = createClient("user=userB");

    await Promise.all([
      new Promise<void>((res) => {
        clientA.on("connect", () => res());
        clientA.connect();
      }),
      new Promise<void>((res) => {
        clientB.on("connect", () => res());
        clientB.connect();
      }),
    ]);

    await new Promise((r) => setTimeout(r, 150));

    const receivedByB: string[] = [];
    clientB.on("message:new", (msg) => {
      receivedByB.push(msg._id);
    });

    const clientMessageId = "cli-integration-dedupe-1";

    const ack1 = await new Promise<SendAckResponse>((resolve) => {
      clientA.emit(
        "message:send",
        {
          clientMessageId,
          conversationId: convId,
          text: "No duplicates on retry",
        },
        (res) => resolve(res)
      );
    });

    const ack2 = await new Promise<SendAckResponse>((resolve) => {
      clientA.emit(
        "message:send",
        {
          clientMessageId,
          conversationId: convId,
          text: "No duplicates on retry",
        },
        (res) => resolve(res)
      );
    });

    await new Promise((r) => setTimeout(r, 100));

    expect(ack1.success).toBe(true);
    expect(ack2.success).toBe(true);
    if (ack1.success && ack2.success) {
      expect(ack1.message._id).toBe(ack2.message._id);
      expect(ack2.clientMessageId).toBe(clientMessageId);
    }

    expect(receivedByB).toHaveLength(1);
    const dbCount = await Message.countDocuments({ conversationId: conv._id });
    expect(dbCount).toBe(1);

    clientA.disconnect();
    clientB.disconnect();
  });

  it("resyncs missed messages on reconnect using last seen message ID per conversation", async () => {
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });
    const convId = conv._id.toString();

    const initialMsg = await Message.create({
      conversationId: conv._id,
      sender: userA,
      text: "Before disconnect",
      status: "sent",
    });

    // User B connects, sees initialMsg, then disconnects
    const clientB = createClient("user=userB");
    await new Promise<void>((res) => {
      clientB.on("connect", () => res());
      clientB.connect();
    });
    clientB.disconnect();

    // While B is offline, A sends two new messages
    const missed1 = await Message.create({
      conversationId: conv._id,
      sender: userA,
      text: "Missed 1",
      status: "sent",
    });
    const missed2 = await Message.create({
      conversationId: conv._id,
      sender: userA,
      text: "Missed 2",
      status: "sent",
    });

    // User B reconnects and sends messages:resync with lastMessageId
    await new Promise<void>((res) => {
      clientB.on("connect", () => res());
      clientB.connect();
    });

    const resyncRes = await new Promise<ResyncAckResponse>((resolve) => {
      clientB.emit(
        "messages:resync",
        {
          conversations: [
            {
              conversationId: convId,
              lastMessageId: initialMsg._id.toString(),
            },
          ],
        },
        (res) => resolve(res)
      );
    });

    expect(resyncRes.success).toBe(true);
    if (resyncRes.success) {
      expect(resyncRes.results).toHaveLength(1);
      expect(resyncRes.results[0].conversationId).toBe(convId);
      expect(resyncRes.results[0].messages.map((m) => m._id)).toEqual([
        missed1._id.toString(),
        missed2._id.toString(),
      ]);
    }

    clientB.disconnect();
  });

  it("emits message:delivered on connect/ack and tracks per-user group message:read state", async () => {
    const groupConv = await Conversation.create({
      members: [userA, userB, userC],
      isGroup: true,
      name: "Project Group",
      unreadCounts: { [userA]: 0, [userB]: 1, [userC]: 1 },
    });
    const convId = groupConv._id.toString();

    const offlineMsg = await Message.create({
      conversationId: groupConv._id,
      sender: userA,
      text: "Sent while B was offline",
      deliveredTo: [userA],
      readBy: [userA],
      status: "sent",
    });

    const clientA = createClient("user=userA");
    await new Promise<void>((res) => {
      clientA.on("connect", () => res());
      clientA.connect();
    });
    await new Promise((r) => setTimeout(r, 100));

    const deliveredPromise = new Promise<MessageDeliveredPayload>((resolve) => {
      clientA.on("message:delivered", (payload) => {
        if (payload.userId === userB) resolve(payload);
      });
    });

    // B connects -> server automatically marks offlineMsg delivered to B
    const clientB = createClient("user=userB");
    await new Promise<void>((res) => {
      clientB.on("connect", () => res());
      clientB.connect();
    });

    const deliveredEvt = await deliveredPromise;
    expect(deliveredEvt.conversationId).toBe(convId);
    expect(deliveredEvt.messageIds).toContain(offlineMsg._id.toString());

    const readEvents: MessageReadPayload[] = [];
    clientA.on("message:read", (payload) => {
      if (payload.conversationId === convId) {
        readEvents.push(payload);
      }
    });

    // B reads -> allMembersRead should be false (C has not read yet)
    clientB.emit("message:read", {
      conversationId: convId,
      lastReadMessageId: offlineMsg._id.toString(),
    });
    await new Promise((r) => setTimeout(r, 120));

    expect(readEvents.length).toBeGreaterThanOrEqual(1);
    const readByB = readEvents.find((e) => e.userId === userB);
    expect(readByB?.isGroup).toBe(true);
    expect(readByB?.allMembersRead).toBe(false);

    // C connects and reads -> allMembersRead becomes true
    const clientC = createClient("user=userC");
    await new Promise<void>((res) => {
      clientC.on("connect", () => res());
      clientC.connect();
    });
    await new Promise((r) => setTimeout(r, 100));

    clientC.emit("message:read", {
      conversationId: convId,
      lastReadMessageId: offlineMsg._id.toString(),
    });
    await new Promise((r) => setTimeout(r, 120));

    const readByC = readEvents.find((e) => e.userId === userC);
    expect(readByC?.isGroup).toBe(true);
    expect(readByC?.allMembersRead).toBe(true);

    clientA.disconnect();
    clientB.disconnect();
    clientC.disconnect();
  });

  it("handles replyTo, message:react, message:edit, and message:delete socket actions", async () => {
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });
    const convId = conv._id.toString();

    const clientA = createClient("user=userA");
    const clientB = createClient("user=userB");

    await Promise.all([
      new Promise<void>((res) => {
        clientA.on("connect", () => res());
        clientA.connect();
      }),
      new Promise<void>((res) => {
        clientB.on("connect", () => res());
        clientB.connect();
      }),
    ]);

    await new Promise((r) => setTimeout(r, 150));

    // Wait slightly so userA has tokens if needed
    const origAck = await new Promise<SendAckResponse>((resolve) => {
      clientA.emit(
        "message:send",
        {
          clientMessageId: "cli-act-1",
          conversationId: convId,
          text: "Original message",
        },
        (res) => resolve(res)
      );
    });
    expect(origAck.success).toBe(true);
    if (!origAck.success) return;
    const origId = origAck.message._id;

    // Reply from B -> A
    const replyAck = await new Promise<SendAckResponse>((resolve) => {
      clientB.emit(
        "message:send",
        {
          clientMessageId: "cli-act-2",
          conversationId: convId,
          text: "Replying to A",
          replyToMessageId: origId,
        },
        (res) => resolve(res)
      );
    });
    expect(replyAck.success).toBe(true);
    if (replyAck.success) {
      expect(replyAck.message.replyTo?.messageId).toBe(origId);
      expect(replyAck.message.replyTo?.text).toBe("Original message");
    }

    // Reaction from B
    const reactBroadcast = new Promise<MessageReactedEvent>((resolve) => {
      clientA.on("message:reacted", (evt) => resolve(evt));
    });
    const reactAck = await new Promise<MessageActionAck>((resolve) => {
      clientB.emit(
        "message:react",
        { conversationId: convId, messageId: origId, emoji: "🔥" },
        (res) => resolve(res)
      );
    });
    expect(reactAck.success).toBe(true);
    const reactedEvt = await reactBroadcast;
    expect(reactedEvt.reactions).toEqual([{ emoji: "🔥", userIds: [userB] }]);

    // Unauthorized edit by B fails
    const badEditAck = await new Promise<MessageActionAck>((resolve) => {
      clientB.emit(
        "message:edit",
        { conversationId: convId, messageId: origId, text: "Hacked" },
        (res) => resolve(res)
      );
    });
    expect(badEditAck.success).toBe(false);

    // Authorized edit by A broadcasts to B
    const editBroadcast = new Promise<MessageEditedEvent>((resolve) => {
      clientB.on("message:edited", (evt) => resolve(evt));
    });
    const goodEditAck = await new Promise<MessageActionAck>((resolve) => {
      clientA.emit(
        "message:edit",
        { conversationId: convId, messageId: origId, text: "Edited by A" },
        (res) => resolve(res)
      );
    });
    expect(goodEditAck.success).toBe(true);
    const editedEvt = await editBroadcast;
    expect(editedEvt.text).toBe("Edited by A");

    // Delete for everyone by A broadcasts to B
    const deleteBroadcast = new Promise<MessageDeletedEvent>((resolve) => {
      clientB.on("message:deleted", (evt) => resolve(evt));
    });
    const delAck = await new Promise<MessageActionAck>((resolve) => {
      clientA.emit(
        "message:delete",
        { conversationId: convId, messageId: origId, scope: "everyone" },
        (res) => resolve(res)
      );
    });
    expect(delAck.success).toBe(true);
    const deletedEvt = await deleteBroadcast;
    expect(deletedEvt.scope).toBe("everyone");
    expect(deletedEvt.messageId).toBe(origId);

    clientA.disconnect();
    clientB.disconnect();
  });

  it("rejects message:send with Cloudinary image outside the sender's upload folder", async () => {
    const origCloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = "relay-test-cloud";

    try {
      const conv = await Conversation.create({
        members: [userA, userB],
        isGroup: false,
      });
      const convId = conv._id.toString();

      const clientA = createClient("user=userA");
      await new Promise<void>((res) => {
        clientA.on("connect", () => res());
        clientA.connect();
      });

      // Wait briefly to ensure rate limiter has tokens
      await new Promise((r) => setTimeout(r, 1100));

      // Attempt to reference userB's upload folder
      const foreignAck = await new Promise<SendAckResponse>((resolve) => {
        clientA.emit(
          "message:send",
          {
            clientMessageId: "cli-img-foreign-1",
            conversationId: convId,
            imageUrl: `https://res.cloudinary.com/relay-test-cloud/image/upload/v1/chat_app_uploads/${userB}/stolen.jpg`,
          },
          (res) => resolve(res)
        );
      });
      expect(foreignAck.success).toBe(false);
      if (!foreignAck.success) {
        expect(foreignAck.error).toMatch(/unauthorized upload path/i);
      }

      // Attempt prefix collision (${userA}99)
      const prefixAck = await new Promise<SendAckResponse>((resolve) => {
        clientA.emit(
          "message:send",
          {
            clientMessageId: "cli-img-prefix-1",
            conversationId: convId,
            imageUrl: `https://res.cloudinary.com/relay-test-cloud/image/upload/v1/chat_app_uploads/${userA}99/spoof.jpg`,
          },
          (res) => resolve(res)
        );
      });
      expect(prefixAck.success).toBe(false);

      // Sender's own upload folder succeeds
      const ownAck = await new Promise<SendAckResponse>((resolve) => {
        clientA.emit(
          "message:send",
          {
            clientMessageId: "cli-img-own-1",
            conversationId: convId,
            imageUrl: `https://res.cloudinary.com/relay-test-cloud/image/upload/v1/chat_app_uploads/${userA}/photo.jpg`,
          },
          (res) => resolve(res)
        );
      });
      expect(ownAck.success).toBe(true);

      clientA.disconnect();
    } finally {
      if (origCloudName === undefined) {
        delete process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
      } else {
        process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = origCloudName;
      }
    }
  });

  it("triggers per-socket rate limit when message burst capacity is exceeded", async () => {
    const conv = await Conversation.create({
      members: [userA, userB],
      isGroup: false,
    });
    const convId = conv._id.toString();

    const clientA = createClient("user=userA");
    await new Promise<void>((res) => {
      clientA.on("connect", () => res());
      clientA.connect();
    });

    // Wait briefly so userA's token bucket has refilled from prior tests
    await new Promise((r) => setTimeout(r, 1100));

    // Rate limiter capacity is 5 tokens.
    // Send 7 messages immediately in burst without waiting.
    const responses: SendAckResponse[] = [];
    for (let i = 0; i < 7; i++) {
      const ack = await new Promise<SendAckResponse>((resolve) => {
        clientA.emit(
          "message:send",
          {
            tempId: `rate-${i}`,
            conversationId: convId,
            text: `Burst message ${i}`,
          },
          (res) => resolve(res)
        );
      });
      responses.push(ack);
    }

    // First 5 messages should succeed
    const successful = responses.slice(0, 5).filter((r) => r.success);
    expect(successful.length).toBe(5);

    // 6th and 7th messages should trigger rate limit failure
    const rateLimited = responses.slice(5).filter((r) => !r.success);
    expect(rateLimited.length).toBeGreaterThanOrEqual(1);
    if (!rateLimited[0].success) {
      expect(rateLimited[0].error).toMatch(/rate limit/i);
    }

    clientA.disconnect();
  });
});
