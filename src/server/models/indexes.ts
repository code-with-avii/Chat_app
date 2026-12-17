import { connectToDatabase } from "@/lib/db";
import { Conversation } from "./Conversation";
import { Invite } from "./Invite";
import { Message } from "./Message";
import { PhoneVerification } from "./PhoneVerification";

/**
 * Ensures critical compound and unique indexes exist on Message, Conversation,
 * Invite, and PhoneVerification collections.
 * Safe to invoke on startup (createIndexes is idempotent and non-destructive).
 */
export async function ensureDatabaseIndexes(): Promise<void> {
  await connectToDatabase();
  await Promise.all([
    Message.createIndexes(),
    Conversation.createIndexes(),
    Invite.createIndexes(),
    PhoneVerification.createIndexes(),
  ]);
}
