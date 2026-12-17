import "./src/lib/env";
import { createServer } from "node:http";
import next from "next";
import { Server as SocketIOServer } from "socket.io";
import { getAllowedOrigins } from "./src/lib/env";
import { connectToDatabase } from "./src/lib/db";
import { ensureDatabaseIndexes } from "./src/server/models/indexes";
import { attachRedisAdapter, registerSocket } from "./src/server/sockets";
import { createGracefulShutdown } from "./src/server/shutdown";
import { logger } from "./src/lib/logger";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

async function main() {
  try {
    await app.prepare();

    const httpServer = createServer((req, res) => {
      handle(req, res);
    });

    const allowedOrigins = new Set(getAllowedOrigins());
    const io = new SocketIOServer(httpServer, {
      path: "/api/socket/io",
      addTrailingSlash: false,
      cors: {
        origin: (origin, callback) => {
          if (!origin || allowedOrigins.has(origin)) {
            callback(null, true);
            return;
          }
          callback(new Error("CORS origin not allowed"));
        },
        methods: ["GET", "POST"],
        credentials: true,
      },
    });

    // Attach @socket.io/redis-adapter when REDIS_URL is configured, else in-memory
    await attachRedisAdapter(io);

    // Attach modular socket handlers and middleware
    registerSocket(io);

    httpServer.listen(port, "0.0.0.0", () => {
      logger.info({ port, hostname }, `Server ready on http://${hostname}:${port}`);
    });

    // Initiate MongoDB connection in background and ensure indexes
    connectToDatabase()
      .then(async () => {
        logger.info("Connected to MongoDB.");
        await ensureDatabaseIndexes();
        logger.info("Database indexes verified.");
      })
      .catch((err) => {
        logger.warn({ error: err.message }, "Could not connect to MongoDB");
      });

    // Graceful shutdown (SIGTERM & SIGINT)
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
    logger.error({ error: (err as Error).message }, "Fatal server startup error");
    process.exit(1);
  }
}

main();

