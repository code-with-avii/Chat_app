import "./src/lib/env";
import { createServer } from "node:http";
import next from "next";
import { Server as SocketIOServer } from "socket.io";
import { connectToDatabase } from "./src/lib/db";
import { registerSocket } from "./src/server/sockets";
import { logger } from "./src/lib/logger";

declare global {
  var io: SocketIOServer | undefined;
}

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

    const io = new SocketIOServer(httpServer, {
      path: "/api/socket/io",
      addTrailingSlash: false,
      cors: {
        origin: process.env.NEXT_PUBLIC_APP_URL || `http://${hostname}:${port}`,
        methods: ["GET", "POST"],
        credentials: true,
      },
    });

    // Expose io on globalThis for Next.js route handlers
    globalThis.io = io;

    // Attach modular socket handlers and middleware
    registerSocket(io);

    httpServer.listen(port, "0.0.0.0", () => {
      logger.info({ port, hostname }, `Server ready on http://${hostname}:${port}`);
    });

    // Initiate MongoDB connection in background
    connectToDatabase()
      .then(() => {
        logger.info("Connected to MongoDB.");
      })
      .catch((err) => {
        logger.warn({ error: err.message }, "Could not connect to MongoDB");
      });

    // Graceful shutdown
    const handleShutdown = async (signal: string) => {
      logger.info({ signal }, "Received signal. Starting graceful shutdown...");

      io.close(() => {
        logger.info("Socket.IO server closed.");
      });

      httpServer.close(() => {
        logger.info("HTTP server closed.");
        process.exit(0);
      });

      setTimeout(() => {
        logger.error("Forcing shutdown after timeout.");
        process.exit(1);
      }, 10000).unref();
    };

    process.on("SIGTERM", () => handleShutdown("SIGTERM"));
    process.on("SIGINT", () => handleShutdown("SIGINT"));
  } catch (err) {
    logger.error({ error: (err as Error).message }, "Fatal server startup error");
    process.exit(1);
  }
}

main();

