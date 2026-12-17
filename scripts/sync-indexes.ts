import mongoose from "mongoose";
import "@/lib/env";
import { getServerEnv } from "@/lib/env";
import { ensureDatabaseIndexes } from "@/server/models/indexes";
import { logger } from "@/lib/logger";

async function main() {
  getServerEnv({
    requireDatabase: true,
    requireRedisInProduction: false,
    requireAuthSecret: false,
  });

  logger.info("Synchronizing MongoDB indexes...");
  await ensureDatabaseIndexes();
  logger.info("MongoDB indexes synchronized successfully.");

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

main().catch(async (error) => {
  logger.error(
    { error: error instanceof Error ? error.message : String(error) },
    "Failed to synchronize MongoDB indexes"
  );
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => undefined);
  }
  process.exit(1);
});
