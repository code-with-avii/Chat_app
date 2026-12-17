import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { isValidCloudinaryUserUploadUrl } from "@/lib/cloudinary-url";
import {
  MemoryHttpRateLimiter,
  RedisHttpRateLimiter,
  getClientIp,
} from "@/lib/http-rate-limit";
import { createGracefulShutdown } from "@/server/shutdown";

describe("Cloudinary User Upload Folder Validation", () => {
  it("accepts valid Cloudinary URLs inside the sender upload folder", () => {
    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/v1700000000/chat_app_uploads/user-123/img.webp",
        "user-123",
        "demo-cloud"
      )
    ).toBe(true);

    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/chat_app_uploads/user-123/avatar.png",
        "user-123",
        "demo-cloud"
      )
    ).toBe(true);
  });

  it("rejects foreign user folders, prefix collisions, traversal, and untrusted hosts", () => {
    // Foreign user folder
    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/v1/chat_app_uploads/user-999/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    // Prefix collision (user-123 vs user-1234)
    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/v1/chat_app_uploads/user-1234/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    // Encoded traversal or nested path outside folder
    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/v1/chat_app_uploads/user-123/%2e%2e/user-999/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/demo-cloud/image/upload/v1/other/chat_app_uploads/user-123/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    // Wrong host / protocol / cloud name
    expect(
      isValidCloudinaryUserUploadUrl(
        "http://res.cloudinary.com/demo-cloud/image/upload/chat_app_uploads/user-123/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    expect(
      isValidCloudinaryUserUploadUrl(
        "https://evil.example.com/demo-cloud/image/upload/chat_app_uploads/user-123/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);

    expect(
      isValidCloudinaryUserUploadUrl(
        "https://res.cloudinary.com/other-cloud/image/upload/chat_app_uploads/user-123/img.jpg",
        "user-123",
        "demo-cloud"
      )
    ).toBe(false);
  });
});

describe("HTTP Rate Limiter & Endpoint Enforcement", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces sliding window limits and returns Retry-After in MemoryHttpRateLimiter", async () => {
    let now = 1_000_000;
    const limiter = new MemoryHttpRateLimiter(
      [{ limit: 2, windowMs: 60_000 }],
      { now: () => now }
    );

    const r1 = await limiter.check("user-1");
    const r2 = await limiter.check("user-1");
    const r3 = await limiter.check("user-1");

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBe(60);

    // Different key is unaffected
    expect((await limiter.check("user-2")).allowed).toBe(true);

    // Advance past 60s window
    now += 60_001;
    expect((await limiter.check("user-1")).allowed).toBe(true);
  });

  it("RedisHttpRateLimiter falls back to memory limiter if Redis throws", async () => {
    const failingRedis = {
      eval: vi.fn().mockRejectedValue(new Error("Redis unavailable")),
    };
    const fallback = new MemoryHttpRateLimiter([{ limit: 1, windowMs: 10_000 }]);
    const limiter = new RedisHttpRateLimiter(
      failingRedis,
      "test:http",
      [{ limit: 1, windowMs: 10_000 }],
      fallback
    );

    expect((await limiter.check("k1")).allowed).toBe(true);
    expect((await limiter.check("k1")).allowed).toBe(false);
  });

  it("rate limits OTP resend POST /api/auth/email-otp/send-verification-otp with 429", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth", () => ({
      auth: {
        handler: vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
      },
      closeAuthMongoClient: vi.fn(),
    }));
    vi.doMock("better-auth/next-js", () => ({
      toNextJsHandler: () => ({
        GET: vi.fn(async () => new Response("ok")),
        POST: vi.fn(async () => new Response(JSON.stringify({ status: true }), { status: 200 })),
      }),
    }));

    const { POST } = await import("@/app/api/auth/[...all]/route");

    const makeOtpReq = (ip: string, email: string) =>
      new NextRequest("http://localhost:3000/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify({ email, type: "sign-in" }),
      });

    // Email limiter allows 3/min for same email
    for (let i = 0; i < 3; i++) {
      const res = await POST(makeOtpReq(`10.0.0.${i + 1}`, "otp-user@example.com"));
      expect(res.status).toBe(200);
    }

    const blocked = await POST(makeOtpReq("10.0.0.99", "otp-user@example.com"));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);

    vi.doUnmock("@/lib/auth");
    vi.doUnmock("better-auth/next-js");
  });

  it("rate limits POST /api/invites and POST /api/conversations with 429", async () => {
    vi.resetModules();
    vi.doMock("@/lib/session", () => ({
      getSession: vi.fn(async () => ({
        user: { id: "rate-test-user", name: "Rate Tester", email: "rt@example.com" },
      })),
    }));
    vi.doMock("@/lib/db", () => ({
      connectToDatabase: vi.fn(async () => undefined),
    }));
    vi.doMock("@/lib/email", () => ({
      sendInviteEmail: vi.fn(async () => ({ success: true })),
      sendOtpEmail: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock("@/server/models/Invite", () => ({
      Invite: {
        create: vi.fn(async () => ({ _id: { toString: () => "inv-1" } })),
      },
    }));
    vi.doMock("@/server/services/invite.service", () => ({
      InviteError: class InviteError extends Error {
        status = 400;
        code = "INVALID_INPUT";
      },
      createInvite: vi.fn(async ({ value }: { value: string }) => ({
        inviteId: "inv-1",
        channel: "email",
        value,
        inviteLink: "http://localhost:3000/login?ref=mock",
        expiresAt: new Date().toISOString(),
      })),
      acceptPendingInvitesForUser: vi.fn(async () => ({
        acceptedCount: 0,
        conversationIds: [],
      })),
    }));
    vi.doMock("@/server/services/conversation.service", () => ({
      listConversations: vi.fn(async () => []),
      searchUsers: vi.fn(async () => []),
      getOrCreateDirect: vi.fn(async () => ({
        _id: { toString: () => "conv-1" },
        members: ["rate-test-user", "other-user"],
        isGroup: false,
        memberUsers: [],
        unreadCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        isNew: true,
      })),
      createGroupConversation: vi.fn(),
    }));

    const { POST: invitePost } = await import("@/app/api/invites/route");
    const { POST: convPost } = await import("@/app/api/conversations/route");

    // Invites: 5/min limit
    for (let i = 0; i < 5; i++) {
      const res = await invitePost(
        new NextRequest("http://localhost:3000/api/invites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel: "email", value: `friend${i}@example.com` }),
        })
      );
      expect(res.status).toBe(201);
    }

    const invite429 = await invitePost(
      new NextRequest("http://localhost:3000/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "email", value: "friend99@example.com" }),
      })
    );
    expect(invite429.status).toBe(429);
    expect(Number(invite429.headers.get("Retry-After"))).toBeGreaterThan(0);

    // Conversation creation: 20/min limit
    for (let i = 0; i < 20; i++) {
      const res = await convPost(
        new NextRequest("http://localhost:3000/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ otherId: `user-${i}` }),
        })
      );
      expect(res.status).toBe(201);
    }

    const conv429 = await convPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otherId: "user-overflow" }),
      })
    );
    expect(conv429.status).toBe(429);
    expect(Number(conv429.headers.get("Retry-After"))).toBeGreaterThan(0);

    vi.doUnmock("@/lib/session");
    vi.doUnmock("@/lib/db");
    vi.doUnmock("@/lib/email");
    vi.doUnmock("@/server/models/Invite");
    vi.doUnmock("@/server/services/invite.service");
    vi.doUnmock("@/server/services/conversation.service");
  });

  it("getClientIp extracts first forwarded IP cleanly", () => {
    const req = new NextRequest("http://localhost:3000/api/invites", {
      headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
    });
    expect(getClientIp(req)).toBe("203.0.113.10");
  });
});

describe("Graceful SIGTERM Shutdown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("closes Socket.IO, HTTP, database, and Redis once and exits 0", async () => {
    const ioClose = vi.fn((cb?: () => void) => cb?.());
    const ioDisconnect = vi.fn();
    const httpClose = vi.fn((cb?: (err?: Error) => void) => cb?.());
    const httpCloseIdle = vi.fn();
    const closeDatabase = vi.fn(async () => undefined);
    const closeRedis = vi.fn(async () => undefined);
    const exit = vi.fn();

    const shutdown = createGracefulShutdown({
      io: { close: ioClose, disconnectSockets: ioDisconnect } as never,
      httpServer: {
        close: httpClose,
        closeIdleConnections: httpCloseIdle,
      } as never,
      closeDatabase,
      closeRedis,
      exit,
      timeoutMs: 5000,
    });

    await shutdown("SIGTERM");
    // Second signal should be ignored idempotently
    await shutdown("SIGINT");

    expect(ioDisconnect).toHaveBeenCalledTimes(1);
    expect(ioClose).toHaveBeenCalledTimes(1);
    expect(httpCloseIdle).toHaveBeenCalledTimes(1);
    expect(httpClose).toHaveBeenCalledTimes(1);
    expect(closeDatabase).toHaveBeenCalledTimes(1);
    expect(closeRedis).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
