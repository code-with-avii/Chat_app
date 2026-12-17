import type { Server as HttpServer } from "node:http";
import type { Server as SocketIOServer } from "socket.io";
import mongoose from "mongoose";
import { closeRedisClients } from "@/lib/redis";
import { closeAuthMongoClient } from "@/lib/auth";
import { logger } from "@/lib/logger";

export interface GracefulShutdownDeps {
  httpServer: Pick<HttpServer, "close"> & {
    closeIdleConnections?: () => void;
    closeAllConnections?: () => void;
  };
  io: Pick<SocketIOServer, "close"> & {
    disconnectSockets?: (close?: boolean) => void;
  };
  closeDatabase?: () => Promise<void>;
  closeRedis?: () => Promise<void>;
  exit?: (code: number) => void;
  timeoutMs?: number;
}

async function defaultCloseDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await closeAuthMongoClient();
}

/**
 * Creates an idempotent graceful shutdown handler for SIGTERM/SIGINT that closes
 * Socket.IO, HTTP keep-alive & active servers, MongoDB connections, and Redis clients.
 */
export function createGracefulShutdown({
  httpServer,
  io,
  closeDatabase = defaultCloseDatabase,
  closeRedis = closeRedisClients,
  exit = (code) => process.exit(code),
  timeoutMs = 10_000,
}: GracefulShutdownDeps): (signal: string) => Promise<void> {
  let shuttingDown = false;

  return async (signal: string) => {
    if (shuttingDown) {
      logger.warn({ signal }, "Shutdown already in progress; ignoring duplicate signal");
      return;
    }
    shuttingDown = true;

    logger.info({ signal }, "Received signal. Starting graceful shutdown...");

    const forceTimer = setTimeout(() => {
      logger.error("Forcing shutdown after timeout.");
      httpServer.closeAllConnections?.();
      exit(1);
    }, timeoutMs);
    forceTimer.unref?.();

    try {
      // 1. Stop accepting new Socket.IO connections & disconnect active clients
      io.disconnectSockets?.(true);
      await new Promise<void>((resolve) => {
        io.close(() => {
          logger.info("Socket.IO server closed.");
          resolve();
        });
      });

      // 2. Stop accepting new HTTP connections and close idle keep-alive sockets
      httpServer.closeIdleConnections?.();
      await new Promise<void>((resolve) => {
        httpServer.close((err) => {
          if (err) {
            logger.warn({ error: err.message }, "HTTP server close error");
          } else {
            logger.info("HTTP server closed.");
          }
          resolve();
        });
      });

      // 3. Close MongoDB and Redis connections cleanly
      await Promise.allSettled([closeDatabase(), closeRedis()]);
      logger.info("Database and Redis connections closed.");

      clearTimeout(forceTimer);
      exit(0);
    } catch (err) {
      logger.error(
        { error: (err as Error).message },
        "Error during graceful shutdown"
      );
      clearTimeout(forceTimer);
      exit(1);
    }
  };
}
