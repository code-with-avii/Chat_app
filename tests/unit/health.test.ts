import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import mongoose from "mongoose";
import * as dbModule from "@/lib/db";
import * as redisModule from "@/lib/redis";
import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  const originalDb = mongoose.connection.db;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(mongoose.connection, "db", {
      value: originalDb,
      configurable: true,
    });
  });

  function mockMongoConnected() {
    vi.spyOn(dbModule, "connectToDatabase").mockResolvedValue(mongoose);
    Object.defineProperty(mongoose.connection, "db", {
      value: {
        admin: () => ({
          ping: vi.fn().mockResolvedValue({ ok: 1 }),
        }),
      },
      configurable: true,
    });
  }

  it("returns 200 ok with redis disabled when MongoDB is connected and REDIS_URL is unset", async () => {
    mockMongoConnected();
    vi.spyOn(redisModule, "getRedisClient").mockReturnValue(null);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toBe("connected");
    expect(body.redis).toBe("disabled");
    expect(typeof body.timestamp).toBe("string");
  });

  it("returns 200 ok with redis connected when both MongoDB and Redis ping succeed", async () => {
    mockMongoConnected();
    vi.spyOn(redisModule, "getRedisClient").mockReturnValue({
      status: "ready",
      connect: vi.fn(),
      ping: vi.fn().mockResolvedValue("PONG"),
    } as never);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toBe("connected");
    expect(body.redis).toBe("connected");
  });

  it("returns 503 error when Redis is configured but ping fails", async () => {
    mockMongoConnected();
    vi.spyOn(redisModule, "getRedisClient").mockReturnValue({
      status: "ready",
      connect: vi.fn(),
      ping: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    } as never);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.status).toBe("error");
    expect(body.database).toBe("connected");
    expect(body.redis).toBe("disconnected");
  });

  it("returns 503 error when MongoDB connection fails", async () => {
    vi.spyOn(dbModule, "connectToDatabase").mockRejectedValue(
      new Error("Mongo unreachable")
    );
    vi.spyOn(redisModule, "getRedisClient").mockReturnValue(null);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.status).toBe("error");
    expect(body.database).toBe("disconnected");
    expect(body.redis).toBe("disabled");
  });
});
