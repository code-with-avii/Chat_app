import "../src/lib/env";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import mongoose from "mongoose";
import { Server as SocketIOServer } from "socket.io";
import { getAllowedOrigins, getServerEnv } from "../src/lib/env";
import { connectToDatabase } from "../src/lib/db";
import { getRedisClient, isRedisConfigured } from "../src/lib/redis";
import { ensureDatabaseIndexes } from "../src/server/models/indexes";
import { attachRedisAdapter, registerSocket } from "../src/server/sockets";
import { createGracefulShutdown } from "../src/server/shutdown";
import { logger } from "../src/lib/logger";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "../src/types/socket-events";

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
  });
  res.end(JSON.stringify(body));
}

async function handleHealthRequest(res: ServerResponse): Promise<void> {
  const checks: {
    mongodb: "up" | "down";
    redis: "up" | "down" | "disabled";
  } = {
    mongodb: "down",
    redis: isRedisConfigured() ? "down" : "disabled",
  };

  try {
    await connectToDatabase();
    const db = mongoose.connection.db;
    if (db) {
      await db.admin().ping();
      checks.mongodb = "up";
    }
  } catch (err) {
    logger.error(
      { error: err instanceof Error ? err.message : String(err) },
      "Realtime healthcheck: MongoDB failed"
    );
  }

  if (isRedisConfigured()) {
    try {
      const redis = getRedisClient();
      if (redis) {
        if (redis.status === "wait") {
          await redis.connect();
        }
        const pong = await redis.ping();
        if (pong === "PONG") {
          checks.redis = "up";
        }
      }
    } catch (err) {
      logger.error(
        { error: err instanceof Error ? err.message : String(err) },
        "Realtime healthcheck: Redis failed"
      );
    }
  }

  const healthy =
    checks.mongodb === "up" &&
    (checks.redis === "up" || checks.redis === "disabled");

  sendJson(res, healthy ? 200 : 503, {
    status: healthy ? "ok" : "degraded",
    service: "realtime",
    checks,
    uptimeSeconds: Math.floor(process.uptime()),
  });
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && (urlPath === "/health" || urlPath === "/api/health")) {
    await handleHealthRequest(res);
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

async function main() {
  try {
    const env = getServerEnv({
      requireDatabase: true,
      requireRedisInProduction: true,
      requireAuthSecret: true,
    });

    const port = process.env.REALTIME_PORT
      ? env.REALTIME_PORT
      : parseInt(process.env.PORT || String(env.REALTIME_PORT), 10);
    const hostname = env.HOSTNAME;
    const allowedOrigins = new Set(getAllowedOrigins());

    const httpServer = createServer((req, res) => {
      void handleHttpRequest(req, res);
    });

    const io = new SocketIOServer<
      ClientToServerEvents,
      ServerToClientEvents,
      InterServerEvents,
      SocketData
    >(httpServer, {
      path: "/api/socket/io",
      addTrailingSlash: false,
      cors: {
        origin: (origin, callback) => {
          if (!origin || allowedOrigins.has(origin)) {
            callback(null, true);
            return;
          }
          logger.warn({ origin }, "Blocked disallowed Socket.IO CORS origin");
          callback(new Error("CORS origin not allowed"));
        },
        methods: ["GET", "POST"],
        credentials: true,
      },
    });

    // Ensure MongoDB connection and indexes on realtime boot (never on HTTP request paths)
    await connectToDatabase();
    logger.info("Realtime service connected to MongoDB.");
    await ensureDatabaseIndexes();
    logger.info("MongoDB indexes verified.");

    // Attach @socket.io/redis-adapter (required in production)
    await attachRedisAdapter(io);

    // Attach modular socket handlers and handshake auth middleware
    registerSocket(io);

    httpServer.listen(port, hostname, () => {
      logger.info(
        { port, hostname, allowedOrigins: Array.from(allowedOrigins) },
        `Realtime Socket.IO server listening on http://${hostname}:${port}`
      );
    });

    const handleShutdown = createGracefulShutdown({
      httpServer,
      io,
    });

    process.on("SIGTERM", () => {
      void handleShutdown("SIGTERM");
    });
    process.on("SIGINT", () => {
      void handleShutdown("SIGINT");
    });
  } catch (err) {
    logger.error(
      { error: err instanceof Error ? err.message : String(err) },
      "Fatal realtime server startup error"
    );
    process.exit(1);
  }
}

main();
