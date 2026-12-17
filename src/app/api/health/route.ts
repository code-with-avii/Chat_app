import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { getRedisClient } from "@/lib/redis";

type DependencyStatus = "connected" | "disconnected";
type RedisHealthStatus = "connected" | "disconnected" | "disabled";

export const runtime = "nodejs";
export const maxDuration = 10;

async function withTimeout<T>(promise: Promise<T>, timeoutMs = 2000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health check timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function GET() {
  let databaseStatus: DependencyStatus = "disconnected";
  let redisStatus: RedisHealthStatus = "disabled";

  try {
    await withTimeout(connectToDatabase());
    const db = mongoose.connection.db;
    if (db) {
      await withTimeout(db.admin().ping());
      databaseStatus = "connected";
    }
  } catch {
    databaseStatus = "disconnected";
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      if (redis.status === "wait") {
        await withTimeout(redis.connect());
      }
      const pong = await withTimeout(redis.ping());
      redisStatus = pong === "PONG" ? "connected" : "disconnected";
    } catch {
      redisStatus = "disconnected";
    }
  }

  const isHealthy =
    databaseStatus === "connected" && redisStatus !== "disconnected";

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "error",
      database: databaseStatus,
      redis: redisStatus,
      timestamp: new Date().toISOString(),
    },
    {
      status: isHealthy ? 200 : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}
