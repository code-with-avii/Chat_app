import { connectToDatabase } from "@/lib/db";
import { Conversation } from "./Conversation";
import { Message } from "./Message";

/**
 * Ensures critical compound and unique indexes exist on Message and Conversation collections.
 * Safe to invoke on startup (createIndexes is idempotent and non-destructive).
 */
export async function ensureDatabaseIndexes(): Promise<void> {
  await connectToDatabase();
  await Promise.all([Message.createIndexes(), Conversation.createIndexes()]);
}
