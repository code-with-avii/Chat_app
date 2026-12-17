import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createServer, type Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { io as ioc, type Socket as ClientSocket } from "socket.io-client";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { registerSocket } from "@/server/sockets";
import { auth } from "@/lib/auth";
import { Conversation } from "@/server/models/Conversation";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SendAckResponse,
  PresenceUpdatePayload,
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
